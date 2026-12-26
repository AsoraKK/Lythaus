import type { DatabaseClient } from '@lythaus/db';

// Read only. These are prompts for reviewers, never findings or visibility rules.
// Inspect a bounded sample of recent reports for repeated cohorts, including
// campaigns against a journalist. No reporter or author IDs leave this query.
export async function readReportContext(client: Pick<DatabaseClient, 'query'>, actorRole: string, id: string) {
  if (!['owner', 'administrator', 'moderator'].includes(actorRole)) throw new Error('admin_role_required');
  const result = await client.query<{
    repeated_lead: boolean; repeated_cohort: boolean; high_volume: boolean;
    disputed_headline: boolean; generated_media: boolean;
  }>(
    `WITH target AS MATERIALIZED (
       SELECT c.id, c.content_id, c.created_at, p.author_id, p.created_at AS posted,
              lower(btrim(split_part(left(p.body, 240), E'\\n', 1))) AS lead
         FROM moderation.cases c JOIN content.posts p ON c.content_id = p.id
        WHERE c.id = $1 AND c.content_type = 'post' AND c.state IN ('resolved','open')
          AND p.moderation_source_event_id = c.source_event_id AND p.deleted_at IS NULL
     ), recent AS MATERIALIZED (
       SELECT f.reporter_id, f.reason_code, f.created_at
         FROM target t JOIN moderation.content_flags f ON f.content_id = t.content_id AND f.content_type = 'post'
        WHERE f.created_at >= GREATEST(t.created_at, now() - interval '24 hours')
        ORDER BY f.created_at DESC, f.id DESC LIMIT 501
     ), reporters AS (
       SELECT DISTINCT reporter_id FROM recent
     )
     SELECT EXISTS (
              SELECT 1 FROM content.posts other WHERE other.author_id = t.author_id AND other.id <> t.content_id
                AND other.deleted_at IS NULL AND other.moderation_state = 'allowed' AND other.visibility = 'public'
                AND other.created_at BETWEEN t.posted - interval '24 hours' AND t.posted + interval '24 hours'
                AND length(t.lead) >= 16 AND lower(btrim(split_part(left(other.body, 240), E'\\n', 1))) = t.lead
            ) AS repeated_lead,
            EXISTS (
              SELECT 1 FROM moderation.content_flags f JOIN reporters r ON r.reporter_id = f.reporter_id
               WHERE f.content_type = 'post' AND f.content_id <> t.content_id AND f.created_at >= now() - interval '24 hours'
               GROUP BY f.content_id HAVING count(DISTINCT r.reporter_id) >= 3
            ) AS repeated_cohort,
            (SELECT count(*) FROM recent) > 500 AS high_volume,
            EXISTS (SELECT 1 FROM recent WHERE reason_code = 'misleading_headline') AS disputed_headline,
            EXISTS (SELECT 1 FROM recent WHERE reason_code = 'synthetic_media') AS generated_media
       FROM target t`, [id]);
  const row = result.rows[0];
  if (!row) throw new Error('moderation_case_superseded');
  return {
    purpose: 'review_only',
    limitedSample: row.high_volume,
    checks: [
      ...(row.disputed_headline ? ['compare_claim_with_evidence'] : []),
      ...(row.repeated_lead ? ['compare_repeated_opening'] : []),
      ...(row.repeated_cohort ? ['check_reporting_overlap'] : []),
      ...(row.generated_media ? ['seek_confidential_provenance'] : []),
    ],
  };
}
