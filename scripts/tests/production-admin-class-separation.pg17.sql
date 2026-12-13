-- Disposable PostgreSQL 17 only. All test roles and objects roll back.
BEGIN;
DO $fixture$
BEGIN
  IF current_database() <> 'lythaus_acl_fixture'
     OR current_setting('cluster_name') <> 'lythaus-admin-acl-fixture'
     OR current_setting('server_version_num')::integer / 10000 <> 17
     OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
     OR EXISTS (SELECT FROM pg_namespace WHERE nspname IN ('identity', 'moderation'))
  THEN RAISE EXCEPTION 'Disposable local PostgreSQL 17 fixture required';
  END IF;
END
$fixture$;

CREATE ROLE lythaus_admin NOLOGIN NOINHERIT;
CREATE ROLE lythaus_production_admin NOLOGIN NOINHERIT;
CREATE ROLE fixture_isolated LOGIN;
CREATE ROLE fixture_production LOGIN;
CREATE SCHEMA identity;
CREATE SCHEMA moderation;
CREATE TABLE identity.admin_memberships (user_id uuid, active boolean);
CREATE TABLE identity.email_credentials (user_id uuid, verified_at timestamptz, password_hash text);
CREATE TABLE moderation.cases (id uuid, state text);
CREATE FUNCTION identity.bootstrap_first_administrator(uuid, bytea, uuid, text)
RETURNS boolean LANGUAGE sql AS 'SELECT true';
REVOKE ALL ON FUNCTION identity.bootstrap_first_administrator(uuid, bytea, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.bootstrap_first_administrator(uuid, bytea, uuid, text) TO lythaus_admin;
GRANT lythaus_admin TO fixture_isolated WITH INHERIT TRUE, SET FALSE, ADMIN FALSE;
GRANT lythaus_admin TO fixture_production WITH INHERIT TRUE, SET FALSE, ADMIN FALSE;
REVOKE EXECUTE ON FUNCTION identity.bootstrap_first_administrator(uuid, bytea, uuid, text) FROM fixture_production;

DO $inherited$
BEGIN
  IF NOT has_function_privilege('fixture_production',
    'identity.bootstrap_first_administrator(uuid,bytea,uuid,text)', 'EXECUTE')
  THEN RAISE EXCEPTION 'Direct revoke unexpectedly removed an inherited privilege';
  END IF;
END
$inherited$;

REVOKE lythaus_admin FROM fixture_production;
GRANT USAGE ON SCHEMA identity, moderation TO lythaus_admin, lythaus_production_admin;
GRANT SELECT ON identity.admin_memberships, moderation.cases TO lythaus_admin, lythaus_production_admin;
GRANT SELECT (user_id, verified_at) ON identity.email_credentials TO lythaus_admin, lythaus_production_admin;
GRANT lythaus_production_admin TO fixture_production WITH INHERIT TRUE, SET FALSE, ADMIN FALSE;
SET LOCAL ROLE fixture_production;
SELECT user_id, active FROM identity.admin_memberships LIMIT 0;
SELECT id, state FROM moderation.cases LIMIT 0;
SELECT user_id, verified_at FROM identity.email_credentials LIMIT 0;
DO $production$
BEGIN
  IF current_user <> 'fixture_production'
    OR (SELECT count(*) FROM pg_auth_members WHERE member = current_user::regrole) <> 1
    OR NOT EXISTS (SELECT FROM pg_auth_members WHERE member = current_user::regrole
      AND roleid = 'lythaus_production_admin'::regrole AND grantor = session_user::regrole
      AND inherit_option AND NOT set_option AND NOT admin_option)
    OR pg_has_role(current_user, 'lythaus_admin', 'MEMBER')
    OR pg_has_role(current_user, 'lythaus_production_admin', 'SET')
    OR NOT pg_has_role(current_user, 'lythaus_production_admin', 'USAGE')
    OR has_column_privilege('identity.email_credentials', 'password_hash', 'SELECT')
    OR has_any_column_privilege('identity.admin_memberships', 'INSERT')
    OR has_any_column_privilege('identity.admin_memberships', 'UPDATE')
    OR has_table_privilege('identity.admin_memberships', 'DELETE')
    OR has_function_privilege('identity.bootstrap_first_administrator(uuid,bytea,uuid,text)', 'EXECUTE')
  THEN RAISE EXCEPTION 'Production class boundary invalid';
  END IF;
  BEGIN
    PERFORM identity.bootstrap_first_administrator(NULL, NULL, NULL, NULL);
    RAISE EXCEPTION 'Production executed the bootstrap fixture';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END
$production$;
RESET ROLE;
SET LOCAL ROLE fixture_isolated;
DO $isolated$
BEGIN
  IF NOT has_function_privilege('identity.bootstrap_first_administrator(uuid,bytea,uuid,text)', 'EXECUTE')
    OR (SELECT count(*) FROM pg_auth_members WHERE member = current_user::regrole) <> 1
    OR NOT EXISTS (SELECT FROM pg_auth_members WHERE member = current_user::regrole
      AND roleid = 'lythaus_admin'::regrole AND grantor = session_user::regrole
      AND inherit_option AND NOT set_option AND NOT admin_option)
    OR pg_has_role(current_user, 'lythaus_production_admin', 'MEMBER')
    OR pg_has_role(current_user, 'lythaus_admin', 'SET')
  THEN RAISE EXCEPTION 'Isolated class boundary changed';
  END IF;
END
$isolated$;
RESET ROLE;
ROLLBACK;
