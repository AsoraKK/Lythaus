import type { DatabaseClient } from '@lythaus/db';
import { uuidv7 } from '@lythaus/security';
import { TEXT_PUBLICATION_POLICY } from '../../../packages/authenticity/src/text-publication.ts';
import { isUuidV7 } from '../../../packages/authenticity/src/uuid.ts';

// Submission is independent of peer-vote activation. Keep new appeals out of
// the former weighted panel, timeouts, automatic restoration and points logic.
export const TEXT_APPEAL_INTAKE = 'lythaus-text-appeal-intake-v1';
interface OwnFlag {
  caseId: string; decisionId: string; contentType: 'post' | 'comment'; recordedAt: Date;
  appealId: string | null; state: 'eligible' | 'submitted'; restoration: null;
}

export async function requireHistoricalAppeal(client: DatabaseClient, userId: string, caseId: string) {
  if (!isUuidV7(caseId)) throw new Error('appeal_not_allowed');
  // Omitting a decision must never move a new flag into the old weighted
  // review path. Do not reveal another author's case or use up an appeal.
  const historical = await client.query(
    `SELECT 1 FROM moderation.cases c
       WHERE c.id=$1 AND c.policy_version<>$2 AND c.state='resolved'
         AND ((c.content_type='account' AND c.content_id=$3)
           OR (c.content_type='post' AND EXISTS (SELECT 1 FROM content.posts WHERE id=c.content_id AND author_id=$3))
           OR (c.content_type='comment' AND EXISTS (SELECT 1 FROM content.comments WHERE id=c.content_id AND author_id=$3)))`,
    [caseId, TEXT_PUBLICATION_POLICY, userId]);
  if (!historical.rowCount) throw new Error('appeal_not_allowed');
}

export async function ownTextFlags(client: DatabaseClient, userId: string, caseId?: string) {
  const flags = await client.query<OwnFlag>(
    `SELECT c.id AS "caseId", e.payload->'publication'->>'decisionId' AS "decisionId",
            c.content_type AS "contentType", c.created_at AS "recordedAt", a.id AS "appealId",
            CASE WHEN a.id IS NULL THEN 'eligible' ELSE 'submitted' END AS state, NULL AS restoration
       FROM moderation.cases c
       JOIN system.outbox_events e ON e.id=c.source_event_id AND e.aggregate_id=c.content_id
         AND e.aggregate_type=c.content_type AND e.actor_id=$1
       LEFT JOIN moderation.appeals a ON a.case_id=c.id AND a.appellant_id=$1 AND a.policy_version=$3
      WHERE c.policy_version=$2 AND c.state='resolved' AND ($4::uuid IS NULL OR c.id=$4)
        AND e.payload->'publication'->>'caseId'=c.id::text AND e.payload->'publication'->>'policy'=$2
        AND e.payload->'publication'->>'verdict'='flag'
        AND ((c.content_type='post' AND EXISTS (SELECT 1 FROM content.posts p
              WHERE p.id=c.content_id AND p.author_id=$1 AND p.deleted_at IS NULL AND p.moderation_state='blocked'
                AND p.moderation_source_event_id=e.id AND p.published_at IS NULL))
          OR (c.content_type='comment' AND EXISTS (SELECT 1 FROM content.comments m
              WHERE m.id=c.content_id AND m.author_id=$1 AND m.deleted_at IS NULL AND m.moderation_state='blocked'
                AND m.moderation_source_event_id=e.id)))
      ORDER BY c.created_at DESC,c.id DESC LIMIT 50`, [userId, TEXT_PUBLICATION_POLICY, TEXT_APPEAL_INTAKE, caseId ?? null]);
  return { items: flags.rows };
}

export async function submitTextAppeal(
  client: DatabaseClient, userId: string, caseId: string, decisionId: unknown, statement: string,
) {
  if (!isUuidV7(caseId) || !isUuidV7(decisionId)) throw new Error('appeal_not_allowed');
  // Lock the author's exact content revision, never acquire UPDATE authority
  // over moderation decisions. Re-read the flag after any concurrent edit.
  const locked = await client.query(
    `SELECT id FROM content.posts
       WHERE author_id=$1 AND id=(SELECT content_id FROM moderation.cases WHERE id=$2 AND content_type='post')
     FOR UPDATE`, [userId, caseId]);
  if (!locked.rowCount) {
    const comment = await client.query(
      `SELECT id FROM content.comments
         WHERE author_id=$1 AND id=(SELECT content_id FROM moderation.cases WHERE id=$2 AND content_type='comment')
       FOR UPDATE`, [userId, caseId]);
    if (!comment.rowCount) throw new Error('appeal_not_allowed');
  }
  const flag = (await ownTextFlags(client, userId, caseId)).items[0];
  if (!flag || flag.decisionId !== decisionId) throw new Error('appeal_not_allowed');
  if (flag.appealId) return { appealId: flag.appealId, created: false };
  const appealId = uuidv7();
  await client.query(
    `INSERT INTO moderation.appeals (id,case_id,appellant_id,statement,risk_class,policy_version,state)
       VALUES ($1,$2,$3,$4,'standard',$5,'submitted')`,
    [appealId, caseId, userId, statement, TEXT_APPEAL_INTAKE]);
  return { appealId, created: true };
}
