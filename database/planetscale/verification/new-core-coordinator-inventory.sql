-- Catalog only. This initial inspection grants no authority to create or reuse a role.
WITH sources(ns, rel) AS (VALUES
  ('system','production_auth_acceptance_runs'), ('system','production_auth_acceptance_events'),
  ('system','transactional_email_outbox'), ('system','audit_events'), ('identity','users'),
  ('identity','email_verification_tokens'), ('identity','password_reset_tokens')
), owned AS (
  SELECT c.oid, c.relname, c.relowner, c.relacl
  FROM sources s JOIN pg_namespace n ON n.nspname=s.ns
    JOIN pg_class c ON c.relnamespace=n.oid AND c.relname=s.rel
  WHERE c.relkind='r' AND NOT c.relrowsecurity AND NOT c.relforcerowsecurity
    AND n.nspowner=current_user::regrole AND c.relowner=current_user::regrole
    AND has_schema_privilege(current_user,n.oid,'USAGE')
    AND has_table_privilege(current_user,c.oid,'SELECT')
), recipients AS (
  SELECT a.grantee FROM owned t CROSS JOIN LATERAL aclexplode(t.relacl) a
  UNION ALL
  SELECT a.grantee FROM owned t JOIN pg_attribute col ON col.attrelid=t.oid
    CROSS JOIN LATERAL aclexplode(col.attacl) a WHERE col.attnum>0 AND NOT col.attisdropped
)
SELECT
  (SELECT count(*)::int FROM owned) AS owned_sources,
  (SELECT count(*)::int FROM owned WHERE relname IN ('production_auth_acceptance_runs','production_auth_acceptance_events')
    AND has_table_privilege(current_user,oid,'SELECT WITH GRANT OPTION')
    AND has_table_privilege(current_user,oid,'INSERT WITH GRANT OPTION')
    AND (relname='production_auth_acceptance_events'
      OR has_table_privilege(current_user,oid,'UPDATE WITH GRANT OPTION'))) AS grantable_ledgers,
  EXISTS (SELECT FROM owned WHERE relname='audit_events'
    AND has_table_privilege(current_user,oid,'INSERT')) AS audit_insert,
  has_schema_privilege(current_user,'system','USAGE WITH GRANT OPTION')
    AND has_schema_privilege(current_user,'system','CREATE') AS view_authority,
  NOT EXISTS (SELECT FROM recipients WHERE grantee=0) AS no_public_source_grants,
  NOT EXISTS (SELECT FROM pg_default_acl d CROSS JOIN LATERAL aclexplode(d.defaclacl) a
    WHERE d.defaclrole=current_user::regrole AND d.defaclobjtype='r'
      AND d.defaclnamespace IN (0,'system'::regnamespace) AND a.grantee<>d.defaclrole) AS private_view_defaults,
  NOT EXISTS (SELECT FROM pg_roles WHERE rolname='lythaus_auth_acceptance') AS group_absent,
  NOT EXISTS (SELECT FROM pg_class WHERE relnamespace='system'::regnamespace
    AND starts_with(relname::text,'acceptance_'))
    AND NOT EXISTS (SELECT FROM pg_type WHERE typnamespace='system'::regnamespace
    AND starts_with(typname::text,'acceptance_')) AS names_free,
  current_setting('max_connections')::int - current_setting('reserved_connections')::int
    - current_setting('superuser_reserved_connections')::int AS ordinary_slots;
