-- Run inside BEGIN READ ONLY after independent verification of the PlanetScale
-- database, branch, TLS peer and protected observer. Zero rows cannot qualify
-- a target. These catalog observations help review candidate pins and grants.
WITH target AS (
  SELECT oid FROM pg_catalog.pg_database
  WHERE datname = current_database() AND datname = 'postgres'
    AND current_setting('transaction_read_only') = 'on'
    AND current_setting('server_version_num')::integer / 10000 = 17
    AND NOT pg_catalog.pg_is_in_recovery()
    AND 'xwkb9quljkzd' = ANY(pg_catalog.regexp_split_to_array(current_setting('cluster_name'), '[^a-z0-9]+'))
), classes(name) AS (
  VALUES ('lythaus_admin'), ('lythaus_production_admin'), ('lythaus_privacy'), ('lythaus_runtime'), ('lythaus_jobs')
), objects AS (
  -- Resolve by catalog OID. A candidate must be able to prove denial on
  -- another class's relations without USAGE on the other class's schema.
  SELECT max(c.oid) FILTER (WHERE n.nspname='identity' AND c.relname='admin_memberships') AS memberships,
    max(c.oid) FILTER (WHERE n.nspname='identity' AND c.relname='auth_sessions') AS sessions,
    max(c.oid) FILTER (WHERE n.nspname='identity' AND c.relname='email_credentials') AS credentials,
    max(c.oid) FILTER (WHERE n.nspname='privacy' AND c.relname='legal_holds') AS holds,
    max(c.oid) FILTER (WHERE n.nspname='system' AND c.relname='outbox_events') AS outbox,
    max(c.oid) FILTER (WHERE n.nspname='system' AND c.relname='audit_events') AS audit,
    max(c.oid) FILTER (WHERE n.nspname='moderation' AND c.relname='cases') AS cases
  FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
), bootstrap AS (
  SELECT p.oid FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname='identity' AND p.proname='bootstrap_first_administrator'
    AND p.proargtypes=ARRAY['uuid'::regtype,'bytea'::regtype,'uuid'::regtype,'text'::regtype]::oidvector
), candidates AS (
  SELECT membership.*, member.rolname, member.rolcanlogin, member.rolsuper,
    member.rolcreatedb, member.rolcreaterole, member.rolreplication, member.rolbypassrls
  FROM pg_catalog.pg_auth_members membership
  JOIN pg_catalog.pg_roles member ON member.oid = membership.member
  WHERE member.rolname <> 'postgres'
)
SELECT classes.name AS role_class, class.oid IS NOT NULL AS class_present,
  NOT (class.rolcanlogin OR class.rolsuper OR class.rolcreatedb OR class.rolcreaterole
    OR class.rolreplication OR class.rolbypassrls OR class.rolinherit) AS class_restricted,
  (SELECT count(*) FROM pg_catalog.pg_auth_members WHERE member = class.oid) AS class_parent_edges,
  (SELECT count(*) FROM pg_catalog.pg_shdepend WHERE refclassid = 'pg_catalog.pg_authid'::regclass
    AND refobjid = class.oid AND deptype = 'o') AS class_owned_objects,
  count(candidate.member) OVER (PARTITION BY classes.name) AS candidate_count,
  encode(sha256(convert_to(candidate.rolname::text, 'UTF8')), 'hex') AS candidate_login_sha256,
  candidate.rolname ~ '^pscale_api_[a-z0-9]{12}$' AND candidate.rolcanlogin
    AND NOT (candidate.rolsuper OR candidate.rolcreatedb OR candidate.rolcreaterole
      OR candidate.rolreplication OR candidate.rolbypassrls) AS candidate_restricted,
  candidate.inherit_option AND NOT candidate.set_option AND NOT candidate.admin_option
    AND candidate.grantor = 'postgres'::regrole AS inherit_only_edge,
  (SELECT count(*) FROM pg_catalog.pg_auth_members WHERE member = candidate.member) AS candidate_parent_edges,
  (SELECT count(*) FROM pg_catalog.pg_auth_members WHERE roleid = candidate.member) AS candidate_member_edges,
  (SELECT count(*) FROM pg_catalog.pg_roles role WHERE role.oid <> candidate.member
    AND pg_has_role(candidate.member, role.oid, 'SET')) AS candidate_assumable_roles,
  (SELECT count(*) FROM pg_catalog.pg_shdepend WHERE refclassid = 'pg_catalog.pg_authid'::regclass
    AND refobjid = candidate.member AND deptype = 'o') AS candidate_owned_objects,
  (SELECT count(*) FROM pg_catalog.pg_shdepend WHERE refclassid = 'pg_catalog.pg_authid'::regclass
    AND refobjid = candidate.member AND deptype = 'a') AS candidate_direct_acl_dependencies,
  (SELECT count(*) FROM pg_catalog.pg_default_acl WHERE defaclrole = candidate.member) AS candidate_default_acls,
  (SELECT count(*) FROM pg_catalog.pg_db_role_setting WHERE setrole IN (candidate.member, class.oid)) AS role_settings,
  (SELECT count(*) FROM pg_catalog.pg_user_mappings WHERE umuser IN (candidate.member, class.oid)) AS user_mappings,
  CASE classes.name
    WHEN 'lythaus_admin' THEN has_column_privilege(candidate.member, objects.memberships, 'active', 'SELECT')
      AND has_column_privilege(candidate.member, objects.cases, 'state', 'SELECT')
    WHEN 'lythaus_production_admin' THEN has_column_privilege(candidate.member, objects.memberships, 'active', 'SELECT')
      AND has_column_privilege(candidate.member, objects.cases, 'state', 'SELECT')
    WHEN 'lythaus_privacy' THEN has_column_privilege(candidate.member, objects.holds, 'active', 'SELECT')
    WHEN 'lythaus_runtime' THEN has_column_privilege(candidate.member, objects.sessions, 'expires_at', 'SELECT')
    WHEN 'lythaus_jobs' THEN has_column_privilege(candidate.member, objects.outbox, 'dispatched_at', 'SELECT')
  END AS representative_read,
  has_table_privilege(candidate.member, objects.holds, 'SELECT') AS legal_hold_table_read,
  has_column_privilege(candidate.member, objects.credentials, 'password_hash', 'SELECT') AS credential_hash_read,
  has_table_privilege(candidate.member, objects.memberships, 'DELETE') AS membership_delete,
  has_any_column_privilege(candidate.member, objects.memberships, 'INSERT')
    OR has_any_column_privilege(candidate.member, objects.memberships, 'UPDATE') AS membership_insert_or_update,
  has_table_privilege(candidate.member, objects.audit, 'DELETE') AS audit_delete,
  has_any_column_privilege(candidate.member, objects.audit, 'UPDATE') AS audit_update,
  has_function_privilege(candidate.member, bootstrap.oid, 'EXECUTE') AS bootstrap_execute
FROM target CROSS JOIN classes CROSS JOIN objects CROSS JOIN bootstrap
LEFT JOIN pg_catalog.pg_roles class ON class.rolname = classes.name
LEFT JOIN candidates candidate ON candidate.roleid = class.oid
ORDER BY classes.name, candidate_login_sha256;
