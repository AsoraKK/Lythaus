BEGIN;
DO $fixture$
BEGIN
  IF NOT ((current_database()='lythaus_auth_test_erasure' AND current_setting('cluster_name')='disposable-erasure')
     OR (current_database()='postgres' AND current_setting('cluster_name')='fixture-service-xwkb9quljkzd'
       AND EXISTS (SELECT FROM pg_roles WHERE rolname='fixture_root' AND rolsuper)))
     OR session_user <> 'lythaus_migrations' OR current_user <> session_user
     OR (SELECT rolsuper OR rolcreaterole FROM pg_roles WHERE rolname=current_user) THEN
    RAISE EXCEPTION 'coordinator fixture requires disposable PostgreSQL';
  END IF;
END
$fixture$;

GRANT USAGE ON SCHEMA system TO lythaus_auth_acceptance;
GRANT SELECT (id,release_sha,candidate_worker,candidate_version,candidate_uploaded_at,candidate_staged_at,
              created_at,expires_at,status,context_lookup_hmac,context_ciphertext,context_encryption_key_version,
              primary_email_ciphertext,primary_email_encryption_key_version,resend_email_ciphertext,resend_email_encryption_key_version,
              primary_user_id,resend_fixture_user_id,initial_verification_challenge_id,resend_previous_challenge_id,
              resend_verification_challenge_id,password_reset_challenge_id,turnstile_verified_at,turnstile_hostname,turnstile_action,
              pre_reset_refresh_ciphertext,pre_reset_refresh_encryption_key_version,pre_reset_refresh_captured_at),
      INSERT (id,release_sha,candidate_worker,candidate_version,candidate_uploaded_at,candidate_staged_at,
              expires_at,context_lookup_hmac,context_ciphertext,context_encryption_key_version,primary_email_ciphertext,
              primary_email_encryption_key_version,primary_email_lookup_hmac,resend_email_ciphertext,resend_email_encryption_key_version,resend_email_lookup_hmac),
      UPDATE (status,initial_verification_challenge_id,resend_verification_challenge_id,password_reset_challenge_id,
              completed_at,pre_reset_refresh_ciphertext,pre_reset_refresh_encryption_key_version,pre_reset_refresh_captured_at)
ON system.production_auth_acceptance_runs TO lythaus_auth_acceptance;
GRANT SELECT (run_id,event_type,occurred_at), INSERT (id,run_id,event_type)
ON system.production_auth_acceptance_events TO lythaus_auth_acceptance;

CREATE VIEW system.acceptance_mail_observations WITH (security_barrier=true) AS
SELECT o.acceptance_run_id, o.correlation_id, o.user_id, o.challenge_id, o.purpose, o.created_at, o.state,
       o.accepted_at, o.delivered_at, o.provider, o.provider_error_category,
       encode(sha256(convert_to(o.id::text,'UTF8')),'hex') AS outbox_digest,
       encode(sha256(convert_to(o.provider_message_id,'UTF8')),'hex') AS provider_message_digest
FROM system.transactional_email_outbox o
JOIN system.production_auth_acceptance_runs r ON r.id=o.acceptance_run_id AND r.id::text=o.correlation_id
JOIN identity.users u ON u.id=o.user_id AND u.is_production_acceptance
WHERE u.id IN (r.primary_user_id,r.resend_fixture_user_id)
  AND o.purpose IN ('verification','password_reset');

CREATE VIEW system.acceptance_verifications WITH (security_barrier=true) AS
SELECT t.id,t.created_at,t.expires_at,t.consumed_at,t.superseded_at
FROM identity.email_verification_tokens t
WHERE EXISTS (SELECT FROM system.acceptance_mail_observations o
              WHERE o.user_id=t.user_id AND o.challenge_id=t.id AND o.purpose='verification');

CREATE VIEW system.acceptance_mail_discrepancies WITH (security_barrier=true) AS
SELECT DISTINCT r.id AS run_id
FROM system.production_auth_acceptance_runs r
JOIN system.transactional_email_outbox o ON o.acceptance_run_id=r.id OR o.correlation_id=r.id::text
LEFT JOIN identity.users u ON u.id=o.user_id
WHERE o.acceptance_run_id IS DISTINCT FROM r.id OR o.correlation_id IS DISTINCT FROM r.id::text
   OR u.is_production_acceptance IS DISTINCT FROM true
   OR (u.id IS DISTINCT FROM r.primary_user_id AND u.id IS DISTINCT FROM r.resend_fixture_user_id)
   OR o.purpose NOT IN ('verification','password_reset');

CREATE VIEW system.acceptance_resets WITH (security_barrier=true) AS
SELECT t.id,t.created_at,t.consumed_at,t.superseded_at
FROM identity.password_reset_tokens t
WHERE EXISTS (SELECT FROM system.acceptance_mail_observations o
              WHERE o.user_id=t.user_id AND o.challenge_id=t.id AND o.purpose='password_reset');

CREATE VIEW system.acceptance_accounts WITH (security_barrier=true) AS
SELECT u.id,u.created_at,u.is_production_acceptance FROM identity.users u
WHERE u.is_production_acceptance AND EXISTS (SELECT FROM system.production_auth_acceptance_runs r WHERE r.primary_user_id=u.id);

CREATE VIEW system.acceptance_audit WITH (security_barrier=true) AS
SELECT a.id,a.action,a.target_type,a.target_id,a.reason_code,a.correlation_id,a.metadata,a.created_at
FROM system.audit_events a
WHERE a.target_type='user' AND a.reason_code='AUTH_ACCEPTANCE' AND a.actor_id IS NULL
  AND EXISTS (
    SELECT FROM system.production_auth_acceptance_runs r JOIN identity.users u ON u.id=a.target_id AND u.is_production_acceptance
    WHERE r.id::text=a.correlation_id AND (
      (a.action='auth.acceptance.account_switch_verified' AND a.target_id=r.primary_user_id)
      OR (a.action IN ('auth.acceptance.expired_verification_rejected','auth.acceptance.resend_cooldown_observed') AND a.target_id=r.resend_fixture_user_id)
    )
  )
WITH CASCADED CHECK OPTION;

GRANT SELECT ON system.acceptance_mail_observations,system.acceptance_verifications,system.acceptance_resets,
                system.acceptance_accounts,system.acceptance_mail_discrepancies TO lythaus_auth_acceptance;
GRANT SELECT (action,target_id,correlation_id,created_at,metadata),
      INSERT (id,action,target_type,target_id,reason_code,correlation_id,metadata)
ON system.acceptance_audit TO lythaus_auth_acceptance;
COMMIT;
