WITH held AS (
  SELECT subject_id FROM privacy.legal_holds WHERE active OR released_at IS NULL
  UNION
  SELECT subject_id FROM privacy.subject_data_locations WHERE legal_hold_state IS DISTINCT FROM 'none'
), locations AS (
  SELECT l.subject_id, l.store_type, l.last_verified_at, l.deletion_state
  FROM privacy.subject_data_locations l JOIN held USING (subject_id)
), required(schema_name, relation_name) AS (
  VALUES ('privacy','legal_holds'), ('privacy','subject_data_locations'),
         ('privacy','requests'), ('privacy','export_manifests'),
         ('marketing','waitlist_signups'), ('system','audit_events'),
         ('system','outbox_events'), ('trust','user_activity_events')
)
SELECT transaction_timestamp() AS observed_at,
  (SELECT count(*) FROM privacy.legal_holds) AS hold_records,
  (SELECT count(*) FROM privacy.legal_holds WHERE active) AS active_holds,
  (SELECT count(*) FROM privacy.legal_holds WHERE active <> (released_at IS NULL)) AS inconsistent_holds,
  (SELECT count(*) FROM held) AS subjects_in_scope,
  (SELECT count(*) FROM held h WHERE NOT EXISTS (
    SELECT FROM locations l WHERE l.subject_id = h.subject_id
  )) AS missing_maps,
  (SELECT count(*) FROM locations) AS linked_locations,
  (SELECT count(*) FROM locations WHERE store_type IS DISTINCT FROM 'planetscale') AS other_store_links,
  (SELECT count(*) FROM locations WHERE last_verified_at IS NULL) AS unchecked_links,
  (SELECT count(*) FROM locations WHERE deletion_state IS DISTINCT FROM 'present') AS nonpresent_links,
  (SELECT count(*) FROM privacy.requests r JOIN held USING (subject_id)) AS related_privacy_requests,
  (SELECT count(*) FROM privacy.export_manifests e JOIN privacy.requests r ON r.id = e.request_id
    JOIN held h ON h.subject_id = r.subject_id) AS related_export_manifests,
  (SELECT count(*) FROM marketing.waitlist_signups WHERE retention_hold) AS waitlist_holds,
  (SELECT count(*) FROM marketing.waitlist_signups WHERE
    (retention_hold AND (retention_hold_at IS NULL OR retention_hold_released_at IS NOT NULL))
    OR (NOT retention_hold AND retention_hold_at IS NOT NULL AND retention_hold_released_at IS NULL)
    OR (retention_hold_at IS NULL AND retention_hold_released_at IS NOT NULL)
    OR retention_hold_released_at < retention_hold_at) AS inconsistent_waitlist_holds,
  (SELECT count(*) FROM system.audit_events) AS audit_events,
  (SELECT count(*) FROM system.audit_events WHERE target_type = 'legal_hold'
    OR action = 'marketing.waitlist_retention_hold_changed') AS hold_audit_events,
  (SELECT count(*) FROM system.audit_events
    WHERE concat_ws(' ', action, target_type, reason_code) ~* 'incident|breach|compromise') AS incident_indicators,
  (SELECT count(*) FROM system.outbox_events WHERE aggregate_type = 'legal_hold'
    AND dispatched_at IS NULL) AS pending_hold_events,
  (SELECT count(*) FROM trust.user_activity_events WHERE retention_until > transaction_timestamp()
    AND retention_class IN ('security','moderation')) AS unexpired_security_or_moderation
WHERE current_database() = 'postgres' AND current_user = session_user AND NOT pg_is_in_recovery()
  AND current_setting('transaction_read_only') = 'on'
  AND 'vqa2g2xc9wsl' = ANY(regexp_split_to_array(current_setting('cluster_name'), '[^a-z0-9]+'))
  AND NOT EXISTS (
    SELECT FROM required r WHERE NOT EXISTS (
      SELECT FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = r.schema_name AND c.relname = r.relation_name
        AND c.relkind = 'r' AND NOT c.relrowsecurity AND NOT c.relhassubclass
    )
  );
