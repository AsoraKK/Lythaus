import { buildActivityEvent, type ActivityEventInput } from '@lythaus/contracts';
import type { DatabaseClient } from '@lythaus/db';

function retentionUntil(createdAt: string, retentionDays: number): string {
  const createdTime = Date.parse(createdAt);
  if (!Number.isFinite(createdTime)) throw new Error('activity_created_at_invalid');
  return new Date(createdTime + retentionDays * 86_400_000).toISOString();
}

export async function recordUserActivityId(client: DatabaseClient, input: ActivityEventInput): Promise<{ id: string }> {
  const event = buildActivityEvent(input);
  if (event.source !== 'admin_api') throw new Error('admin_activity_source_required');
  const result = await client.query<{ id: string }>(
    `WITH inserted AS (
       INSERT INTO trust.user_activity_events
         (id, user_id, actor_user_id, event_type, category, source, source_event_id, correlation_id,
          title, explanation, result, reason_code, policy_version, object_type, object_id,
          reputation_effect, appealable, metadata, retention_class, retention_until, created_at)
       VALUES
         ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15,
          $16, $17, $18::jsonb, $19, $20, $21)
       ON CONFLICT (user_id, source_event_id, event_type) DO NOTHING
       RETURNING id
     )
     SELECT id FROM inserted
     UNION ALL
     SELECT id FROM trust.user_activity_events
      WHERE user_id = $2 AND source_event_id = $7 AND event_type = $4
     LIMIT 1`,
    [
      event.id,
      event.userId,
      event.actorUserId ?? null,
      event.eventType,
      event.category,
      event.source,
      event.sourceEventId,
      event.correlationId,
      event.title,
      event.explanation,
      event.result,
      event.reasonCode ?? null,
      event.policyVersion,
      event.objectType ?? null,
      event.objectId ?? null,
      event.reputationEffect,
      event.appealable,
      JSON.stringify(event.metadata),
      event.retentionClass,
      retentionUntil(event.createdAt, event.retentionDays),
      event.createdAt,
    ],
  );
  if (!result.rows[0]) throw new Error('activity_event_not_recorded');
  return Object.freeze(result.rows[0]);
}
