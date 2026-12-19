export const casesSql = `SELECT c.id, c.content_type, c.content_id, c.state, c.policy_version, c.created_at,
            CASE WHEN c.state = 'resolved' AND c.resolved_at IS NOT NULL
                       AND c.source_event_id IS NOT NULL AND latest_decision.id IS NOT NULL
              THEN jsonb_build_object(
                'resolvedAt', to_char(c.resolved_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
                'sourceEventId', c.source_event_id::text,
                'decisionId', latest_decision.id::text
              )
              ELSE NULL
            END AS revision, review_cycle.id::text AS "reviewCycleId",
            count(f.id)::integer AS flag_count
     FROM moderation.cases c
     LEFT JOIN moderation.content_flags f ON f.content_type = c.content_type AND f.content_id = c.content_id
     LEFT JOIN LATERAL (
       SELECT decision.id FROM moderation.decisions decision
        WHERE decision.case_id = c.id
        ORDER BY decision.created_at DESC, decision.id DESC
        LIMIT 1
     ) latest_decision ON true
     LEFT JOIN LATERAL (
       SELECT audit.id FROM system.audit_events audit
        WHERE audit.target_type = 'moderation_case' AND audit.target_id = c.id
          AND audit.action = 'moderation.case.reopened'
        ORDER BY audit.created_at DESC, audit.id DESC LIMIT 1
     ) review_cycle ON true
     GROUP BY c.id, c.content_type, c.content_id, c.state, c.policy_version, c.created_at,
              c.resolved_at, c.source_event_id, latest_decision.id, review_cycle.id
     ORDER BY (c.state = 'open') DESC, c.created_at ASC LIMIT 200`;
