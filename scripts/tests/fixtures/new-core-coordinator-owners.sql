DO $fixture$
BEGIN
  IF current_database() <> 'lythaus_auth_test_erasure' OR current_setting('cluster_name') <> 'disposable-erasure' THEN
    RAISE EXCEPTION 'coordinator fixture requires disposable PostgreSQL';
  END IF;
END
$fixture$;

CREATE ROLE lythaus_auth_acceptance NOLOGIN NOINHERIT;
ALTER SCHEMA identity OWNER TO lythaus_migrations;
ALTER SCHEMA system OWNER TO lythaus_migrations;
ALTER TABLE system.production_auth_acceptance_runs OWNER TO lythaus_migrations;
ALTER TABLE system.production_auth_acceptance_events OWNER TO lythaus_migrations;
ALTER TABLE system.transactional_email_outbox OWNER TO lythaus_migrations;
ALTER TABLE identity.users OWNER TO lythaus_migrations;
ALTER TABLE identity.email_verification_tokens OWNER TO lythaus_migrations;
ALTER TABLE identity.password_reset_tokens OWNER TO lythaus_migrations;
ALTER TABLE system.audit_events OWNER TO lythaus_migrations;
