import { transaction, type DatabaseClient, type HyperdriveBinding } from '@lythaus/db';
import { type Principal, uuidv7 } from '@lythaus/security';
import { TEXT_PUBLICATION_POLICY, type TextCheckService } from '../../../packages/authenticity/src/text-publication.ts';
import { textOnlyPost } from '../../../packages/db/src/community-appeal-closure.ts';
import { enforceContentDeclaration, type ContentDeclarationDecision } from './product-policy.ts';
import { planPostRevision } from './content-runtime-policy.ts';
import { blockedAuthorship, checkPublication, lockPublishingAuthor, recordPublication, requireTextFields } from './text-publication.ts';

type Target = 'post' | 'comment';
interface Current {
  revision: string;
  body: string;
  mode: string;
  visibility: string;
  postId: string;
  parentId: string | null;
  depth: number;
}

async function current(client: DatabaseClient, type: Target, id: string, userId: string, lock: boolean) {
  // Only contributions already released under this policy are editable here.
  // Older drafts, company offers and posts under a separate hold cannot be promoted.
  const item = type === 'post' ? 'content.posts' : 'content.comments';
  const fields = type === 'post' ? 'x.visibility, x.id AS "postId", null AS "parentId", 0 AS depth'
    : `'public' AS visibility, x.post_id AS "postId", x.parent_id AS "parentId", x.depth`;
  const postChecks = type === 'post' ? `AND x.published_at IS NOT NULL AND EXISTS (
    SELECT 1 FROM content.content_declarations d WHERE d.post_id=x.id AND NOT d.review_required
      AND NOT d.declaration_conflict AND d.declared_creation_mode=x.declared_creation_mode
      AND d.public_label IN ('Human-authored','AI-assisted') AND d.detector_signal->>'sourceEventId'=x.moderation_source_event_id::text)` : '';
  const result = await client.query<Current>(
    `SELECT x.moderation_source_event_id AS revision, x.body, x.declared_creation_mode AS mode, ${fields}
       FROM ${item} x
       JOIN moderation.cases c ON c.content_id=x.id AND c.content_type=$3 AND c.source_event_id=x.moderation_source_event_id
       JOIN system.outbox_events e ON e.id=c.source_event_id AND e.aggregate_id=x.id AND e.actor_id=x.author_id
      WHERE x.id=$1 AND x.author_id=$2 AND x.deleted_at IS NULL AND x.moderation_state='allowed'
        AND c.state='resolved' AND c.policy_version=$4 AND e.payload->'publication'->>'caseId'=c.id::text
        AND NOT (e.payload ? 'promotion')
        AND e.payload->'publication'->>'verdict' IN ('short','clear')
        AND NOT EXISTS (SELECT 1 FROM moderation.cases h WHERE h.content_id=x.id AND h.content_type=$3 AND h.state='open')
        ${postChecks} ${lock ? 'FOR UPDATE OF x' : ''}`,
    [id, userId, type, TEXT_PUBLICATION_POLICY]);
  return result.rows[0];
}

export async function revisePublishedText(
  database: HyperdriveBinding, user: Principal, service: TextCheckService, type: Target, id: string,
  input: { body?: string; declaredCreationMode?: unknown; visibility?: string },
  hooks: {
    validate: (declaration: ContentDeclarationDecision) => void;
    hash: (body: string) => Promise<string>;
    charge: () => Promise<void>;
    visible: (client: DatabaseClient, postId: string) => Promise<void>;
    activity: (client: DatabaseClient, revision: string, declaration: ContentDeclarationDecision, visibility: string) => Promise<void>;
  },
) {
  requireTextFields(input, type === 'post' ? 'visibility' : undefined);
  const before = await transaction(database, client => current(client, type, id, user.userId, false));
  if (!before) throw new Error(type === 'post' ? 'post_not_found' : 'comment_not_found');
  const { visibility } = planPostRevision({
    visibility: input.visibility ?? before.visibility, bodyProvided: input.body !== undefined,
    declaredCreationMode: input.declaredCreationMode,
  });
  if (type === 'comment' && input.body === undefined) throw new Error('invalid_comment');
  const declaration = enforceContentDeclaration({
    body: input.body === undefined ? before.body : input.body,
    declaredCreationMode: input.declaredCreationMode === undefined ? before.mode : input.declaredCreationMode,
  }, input.declaredCreationMode === undefined ? 'stored' : 'text_submission');
  const { body, declaredCreationMode } = declaration;
  hooks.validate(declaration);
  const answer = { id, body, declaredCreationMode, moderationState: 'allowed', ...(type === 'post' ? { visibility } : {}) };
  if (body === before.body && declaredCreationMode === before.mode && visibility === before.visibility) return { value: answer };
  const sourceEventId = uuidv7();
  const bodyHash = await hooks.hash(body);
  await hooks.charge();
  const result = await checkPublication(service, declaration, sourceEventId, bodyHash);
  if (!result) throw new Error('publication_checks_unavailable');
  if ('refusal' in result) return result;
  return transaction(database, async client => {
    await lockPublishingAuthor(client, user);
    const latest = await current(client, type, id, user.userId, true);
    if (!latest || latest.revision !== before.revision || latest.body !== before.body || latest.mode !== before.mode
        || latest.visibility !== before.visibility || latest.postId !== before.postId || latest.parentId !== before.parentId
        || (type === 'post' && !await textOnlyPost(client, id))) {
      return { refusal: { code: 'publication_revision_changed', message: 'The original changed. Reopen it before editing.' } };
    }
    if (type === 'comment') await hooks.visible(client, latest.postId);
    const flagged = result.state === 'blocked';
    // A flagged alternative needs an appealable snapshot, never a replacement
    // of the live original. It has its own ID, revision and private case.
    const contentId = flagged ? uuidv7() : id;
    const params = [contentId, body, declaredCreationMode, sourceEventId, user.userId];
    if (type === 'post' && flagged) {
      await client.query(`INSERT INTO content.posts (id,body,declared_creation_mode,moderation_source_event_id,author_id,visibility,moderation_state)
        VALUES ($1,$2,$3,$4,$5,'private','blocked')`, params);
    } else if (type === 'comment' && flagged) {
      await client.query(`INSERT INTO content.comments (id,body,declared_creation_mode,moderation_source_event_id,author_id,post_id,parent_id,depth,moderation_state)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'blocked')`, [...params, latest.postId, latest.parentId, latest.depth]);
    } else {
      const update = type === 'post' ? 'content.posts' : 'content.comments';
      const changed = await client.query(`UPDATE ${update} SET body=$2,declared_creation_mode=$3,moderation_source_event_id=$4,
          updated_at=now() ${type === 'post' ? ',visibility=$6' : ''} WHERE id=$1 AND author_id=$5`,
        type === 'post' ? [...params, visibility] : params);
      if (changed.rowCount !== 1) throw new Error('publication_revision_changed');
    }
    await recordPublication(client, type, contentId, sourceEventId, declaration, result);
    const payload = {
      postId: type === 'post' ? contentId : latest.postId, ...(type === 'comment' ? { commentId: contentId, parentId: latest.parentId } : {}),
      sourceEventId, bodyHash, declaredCreationMode, publication: result.proof, ...(flagged ? { editOf: id } : {}),
    };
    await client.query(
      `INSERT INTO system.outbox_events (id,event_type,aggregate_type,aggregate_id,actor_id,payload)
       VALUES ($1,$2,$3,$4,$5,$6::jsonb)`,
      [sourceEventId, `content.${type}.updated`, type, contentId, user.userId, JSON.stringify(payload)]);
    if (flagged) return { refusal: blockedAuthorship(result.proof.caseId) };
    await hooks.activity(client, sourceEventId, declaration, visibility);
    return { value: answer };
  });
}
