DO $fixture$
BEGIN
  IF current_database()='lythaus_auth_test_erasure' AND current_setting('cluster_name')='disposable-erasure'
     AND current_user='postgres' AND session_user=current_user THEN
    CREATE ROLE lythaus_auth_acceptance NOLOGIN NOINHERIT;
  ELSIF NOT (current_database()='postgres' AND current_setting('cluster_name')='fixture-service-xwkb9quljkzd'
    AND current_user='fixture_root' AND session_user=current_user
    AND EXISTS (SELECT FROM pg_roles WHERE rolname='lythaus_auth_acceptance' AND NOT rolcanlogin AND NOT rolinherit)) THEN
    RAISE EXCEPTION 'coordinator fixture requires disposable PostgreSQL';
  END IF;
END
$fixture$;

ALTER SCHEMA identity OWNER TO lythaus_migrations;
ALTER SCHEMA system OWNER TO lythaus_migrations;
ALTER TABLE system.production_auth_acceptance_runs OWNER TO lythaus_migrations;
ALTER TABLE system.production_auth_acceptance_events OWNER TO lythaus_migrations;
ALTER TABLE system.transactional_email_outbox OWNER TO lythaus_migrations;
ALTER TABLE identity.users OWNER TO lythaus_migrations;
ALTER TABLE identity.email_verification_tokens OWNER TO lythaus_migrations;
ALTER TABLE identity.password_reset_tokens OWNER TO lythaus_migrations;
ALTER TABLE system.audit_events OWNER TO lythaus_migrations;
