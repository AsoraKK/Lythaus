import type { DatabaseClient } from '@lythaus/db';

// Private decisions and restoration statuses. The caller cannot request another
// member's inbox. Review packets and other voters' choices are never joined.
export async function memberCases(client: Pick<DatabaseClient, 'query'>, userId: string) {
  const result = await client.query(
    `WITH mine AS (
       SELECT c.id AS "caseId", d.id AS "decisionId", c.content_type AS "contentType",
              d.created_at AS "recordedAt", 'eligible'::text AS state, NULL::uuid AS "appealId",
              NULL::text AS restoration
         FROM moderation.cases c
         JOIN LATERAL (SELECT id, outcome, created_at, decided_by FROM moderation.decisions
                        WHERE case_id = c.id ORDER BY created_at DESC, id DESC LIMIT 1) d ON true
         LEFT JOIN content.posts p ON c.content_type = 'post' AND c.content_id = p.id
         LEFT JOIN content.comments m ON c.content_type = 'comment' AND c.content_id = m.id
        WHERE ((p.author_id = $1 AND p.deleted_at IS NULL AND p.moderation_source_event_id = c.source_event_id)
           OR (m.author_id = $1 AND m.deleted_at IS NULL AND m.moderation_source_event_id = c.source_event_id))
          AND c.state IN ('resolved', 'open')
          AND (d.outcome = 'block' OR (d.outcome = 'queue' AND d.decided_by IS NOT NULL))
          AND NOT EXISTS (SELECT 1 FROM moderation.community_appeal_sessions WHERE challenged_decision_id = d.id)
          AND NOT EXISTS (SELECT 1 FROM moderation.appeals old WHERE old.case_id = c.id AND old.state = 'open')
       UNION ALL
       SELECT a.case_id, s.challenged_decision_id, s.content_type, a.created_at, s.state, s.appeal_id, o.restoration
         FROM moderation.appeals a
         JOIN moderation.community_appeal_sessions s ON s.appeal_id = a.id
         LEFT JOIN moderation.community_appeal_outcomes o ON o.appeal_id = s.appeal_id
        WHERE a.appellant_id = $1
     )
     SELECT * FROM mine ORDER BY "recordedAt" DESC, "decisionId" DESC LIMIT 50`,
    [userId]);
  return { items: result.rows };
}
