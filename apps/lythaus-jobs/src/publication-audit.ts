import type { DatabaseClient } from '@lythaus/db';
import { uuidv7 } from '@lythaus/security';
import { enforceContentDeclaration } from '../../../packages/contracts/src/content-policy.ts';
import { readTextVerdict, TEXT_PUBLICATION_POLICY } from '../../../packages/authenticity/src/text-publication.ts';
import { TEXT_SCREEN_MODEL, TEXT_SCREEN_VERSION } from '../../../packages/authenticity/src/text-authorship-screen.ts';
import { OPENAI_MODERATION_MODEL } from '../../../packages/authenticity/src/research-config.ts';
import { isUuidV7 } from '../../../packages/authenticity/src/uuid.ts';

type Source = {
  id: string; author: string; body: string; mode: string; state: string; caseId: string;
  payload: { publication: { verdict?: string; policy?: string; caseId?: string; decisionId?: string }; sourceEventId: string;
    declaredCreationMode: string; bodyHash: string };
};

// Only the authenticated intake transaction can publish. The outbox consumer
// re-reads the exact revision and case. Queue data alone cannot create a decision,
// change visibility, credit a contributor, re-run inference or revive deleted text.
export async function auditPublication(
  client: DatabaseClient, eventId: string, eventType: string, hash: (text: string) => Promise<string>,
) {
  const type = eventType.startsWith('content.post.') ? 'post' : 'comment';
  const table = type === 'post' ? 'content.posts' : 'content.comments';
  const source = await client.query<Source>(
    `SELECT x.id,x.author_id AS author,x.body,x.declared_creation_mode AS mode,x.moderation_state AS state,
            c.id AS "caseId",e.payload
       FROM system.outbox_events e
       JOIN ${table} x ON x.id=e.aggregate_id AND x.author_id=e.actor_id AND x.moderation_source_event_id=e.id
       JOIN moderation.cases c ON c.content_id=x.id AND c.content_type=e.aggregate_type AND c.source_event_id=e.id
       JOIN identity.users u ON u.id=x.author_id AND u.deleted_at IS NULL AND u.status='active'
      WHERE e.id=$1 AND e.event_type=$2 AND e.aggregate_type=$3 AND x.deleted_at IS NULL
        AND c.policy_version=$4 AND c.state='resolved' AND e.payload->'publication'->>'caseId'=c.id::text
        AND NOT EXISTS (SELECT 1 FROM moderation.decisions WHERE case_id=c.id)
      FOR UPDATE OF x,c`, [eventId, eventType, type, TEXT_PUBLICATION_POLICY]);
  const row = source.rows[0];
  if (!row) return;
  const { publication, ...payload } = row.payload;
  const declaration = enforceContentDeclaration({ body: row.body, declaredCreationMode: row.mode });
  const verdict = readTextVerdict({ ...publication, bodyHash: payload.bodyHash, declaredCreationMode: payload.declaredCreationMode,
    sourceEventId: payload.sourceEventId }, declaration, await hash(row.body), eventId);
  if (declaration.body !== row.body || !['clear','flag','short'].includes(verdict) ||
      row.state !== (verdict === 'flag' ? 'blocked' : 'allowed')) throw new Error('text_publication_evidence_mismatch');
  const block = verdict === 'flag';
  const policyVersion = TEXT_PUBLICATION_POLICY;
  const model = verdict === 'short' ? 'not-executed' : TEXT_SCREEN_MODEL;
  const evidence = { policyVersion, safety: 'pass', safetyModel: OPENAI_MODERATION_MODEL,
    authorship: verdict, screen: verdict === 'short' ? null : TEXT_SCREEN_VERSION, reputationEligible: false };
  const recorded = await client.query(
    `INSERT INTO moderation.detector_runs (id,content_type,content_id,provider,model_version,signal,source_event_id)
     VALUES ($1,$2,$3,'lythaus',$4,$5::jsonb,$6) ON CONFLICT DO NOTHING RETURNING id`,
    [uuidv7(), type, row.id, model, JSON.stringify(evidence), eventId]);
  if (recorded.rowCount !== 1) return;
  const { decisionId } = publication;
  if (!isUuidV7(decisionId)) throw new Error('text_publication_decision_invalid');
  const outcome = block ? 'block' : 'allow';
  await client.query(
    `INSERT INTO moderation.decisions(id,case_id,outcome,public_label,policy_version)
     VALUES ($1,$2,$3,$4,$5)`, [decisionId, row.caseId, outcome, block ? null : declaration.publicLabel, policyVersion]);
  await client.query(
    `INSERT INTO trust.provenance_events(id,content_id,author_id,declared_creation_mode,detected_content_class,
       detector_provider,detector_model_version,policy_version,final_decision,source_event_id)
     VALUES ($1,$2,$3,$4,$5,'lythaus',$6,$7,$8,$9)`,
    [uuidv7(), row.id, row.author, row.mode, verdict, model, policyVersion, outcome, eventId]);
  if (!block && eventType.endsWith('.created')) {
    await client.query(
      `INSERT INTO system.outbox_events(id,event_type,aggregate_type,aggregate_id,actor_id,payload)
       VALUES ($1,$2,$3,$4,$5,$6::jsonb)`, [uuidv7(), `content.${type}.published`, type, row.id, row.author,
        JSON.stringify({ policyVersion, contentId: row.id, authorId: row.author, sourceEventId: eventId,
          decisionId, caseId: row.caseId, declaredCreationMode: row.mode })]);
  }
}
