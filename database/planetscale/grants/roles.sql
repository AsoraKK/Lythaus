-- Provision these login roles through PlanetScale's role-management workflow.
-- Do not commit passwords or use the default postgres role from Workers.
--
-- lythaus_runtime, lythaus_admin, lythaus_jobs and lythaus_privacy must be
-- non-owning login roles. lythaus_migrations is the only DDL-capable role.
-- PlanetScale-managed roles are not SQL-visible to the web-console postgres
-- session, so their login/ownership attributes are enforced by the role API.
-- Keep this file focused on object grants and default privileges. The CI and
-- direct administrative runners resolve these labels to the generated
-- pscale_api_* role prefixes before execution; do not paste this template
-- directly into the web console.

REVOKE ALL ON ALL TABLES IN SCHEMA identity, content, social, feed, moderation, privacy, trust, media, editorial, marketing, system FROM PUBLIC;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA identity, content, social, feed, moderation, privacy, trust, media, editorial, marketing, system FROM PUBLIC;

GRANT CONNECT ON DATABASE postgres TO lythaus_runtime, lythaus_admin, lythaus_jobs, lythaus_privacy, lythaus_migrations;

GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA identity, content, social, feed, moderation, privacy, trust, media, editorial, marketing, system TO lythaus_runtime, lythaus_admin, lythaus_jobs, lythaus_privacy;

GRANT USAGE ON SCHEMA identity, content, social, feed, moderation, trust, media, system TO lythaus_runtime;
GRANT USAGE ON SCHEMA privacy TO lythaus_runtime;
GRANT SELECT ON system.schema_migrations TO lythaus_runtime, lythaus_admin, lythaus_jobs, lythaus_privacy;
GRANT SELECT, INSERT, UPDATE ON identity.users, identity.handles, identity.email_credentials, identity.contact_emails, identity.auth_sessions, identity.refresh_token_families, identity.provider_links, identity.consent_records, identity.user_region_preferences, identity.email_verification_tokens, identity.password_reset_tokens, identity.account_events TO lythaus_runtime;
GRANT SELECT ON identity.admin_memberships, identity.user_entitlements TO lythaus_runtime;
GRANT SELECT, INSERT, UPDATE ON content.posts, content.comments, content.content_declarations, content.places, content.post_locations TO lythaus_runtime;
GRANT SELECT, INSERT, DELETE ON social.follows, social.reactions, social.blocks, social.mutes, social.bookmarks TO lythaus_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON social.profiles, social.profile_private_fields, social.custom_feeds, social.custom_feed_rules TO lythaus_runtime;
GRANT SELECT ON feed.discovery_candidates TO lythaus_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON feed.user_inbox, feed.feed_events, feed.notifications, feed.notification_preferences, feed.notification_devices TO lythaus_runtime;
GRANT SELECT, INSERT ON media.upload_sessions, media.objects, media.storage_ledger TO lythaus_runtime;
GRANT SELECT, INSERT ON moderation.content_flags, moderation.cases, moderation.appeals TO lythaus_runtime;
GRANT SELECT, INSERT ON trust.user_activity_events TO lythaus_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON trust.accountability_signals TO lythaus_runtime;
GRANT SELECT ON trust.reputation_profiles, moderation.reviewer_qualifications, moderation.appeal_assignments, moderation.appeal_outcomes TO lythaus_runtime;
GRANT UPDATE (state, recused_at) ON moderation.appeal_assignments TO lythaus_runtime;
GRANT SELECT, INSERT ON moderation.appeal_review_votes TO lythaus_runtime;
GRANT SELECT, INSERT ON privacy.requests TO lythaus_runtime;
GRANT SELECT ON privacy.export_manifests, privacy.retention_rules TO lythaus_runtime;
GRANT SELECT, INSERT ON system.outbox_events TO lythaus_runtime;
GRANT INSERT (id, action, reason_code, correlation_id, metadata) ON system.audit_events TO lythaus_runtime;
GRANT INSERT (actor_id, target_type, target_id) ON system.audit_events TO lythaus_runtime;
GRANT SELECT, INSERT, UPDATE ON system.transactional_email_outbox TO lythaus_runtime;
GRANT SELECT, INSERT, UPDATE ON system.production_auth_acceptance_runs, system.production_auth_acceptance_events TO lythaus_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON system.idempotency_keys TO lythaus_runtime;
GRANT SELECT, INSERT, UPDATE ON system.rate_limit_windows TO lythaus_runtime;
GRANT SELECT ON system.cost_budget_periods, system.cost_kill_switches TO lythaus_runtime;
GRANT SELECT, INSERT, UPDATE ON system.cost_budget_reservations, system.cost_usage_events TO lythaus_runtime;
GRANT USAGE ON SCHEMA marketing TO lythaus_runtime;
GRANT INSERT (id, email_lookup_hmac, email_ciphertext, encryption_key_version, status, source, consent_version)
  ON marketing.waitlist_signups TO lythaus_runtime;
GRANT EXECUTE ON FUNCTION privacy.set_retention_rule(uuid, uuid, text, interval, text) TO lythaus_runtime;

GRANT USAGE ON SCHEMA identity, content, moderation, trust, editorial, system TO lythaus_admin;
GRANT SELECT, UPDATE ON identity.users TO lythaus_admin;
GRANT SELECT ON identity.handles, identity.admin_memberships, identity.user_entitlements TO lythaus_admin;
-- Auth summary joins verification state only; email and password material remain unreadable.
GRANT SELECT (user_id, verified_at) ON identity.contact_emails, identity.email_credentials TO lythaus_admin;
GRANT INSERT, UPDATE ON identity.user_entitlements TO lythaus_admin;
GRANT SELECT, INSERT, UPDATE ON identity.auth_sessions, identity.refresh_token_families, identity.account_events TO lythaus_admin;
GRANT SELECT, INSERT, UPDATE ON content.posts, content.comments, content.content_declarations, moderation.content_flags, moderation.cases, moderation.decisions, moderation.detector_runs, moderation.appeals, moderation.appeal_votes, moderation.enforcement_events, trust.provenance_events, trust.human_contribution_events, trust.reputation_events, trust.source_citations, trust.accountability_signals, editorial.memberships, editorial.membership_events, editorial.applications, editorial.portfolio_items, editorial.peer_reviews, editorial.publications TO lythaus_admin;
GRANT SELECT, INSERT, UPDATE ON moderation.reviewer_qualifications, moderation.appeal_assignments, moderation.appeal_outcomes, trust.reputation_profiles TO lythaus_admin;
GRANT SELECT ON moderation.appeal_review_votes TO lythaus_admin;
GRANT SELECT, INSERT ON moderation.appeal_adjudications, moderation.appeal_outcome_effects TO lythaus_admin;
GRANT SELECT, INSERT ON trust.user_activity_events TO lythaus_admin;
GRANT SELECT, INSERT ON system.audit_events, system.outbox_events TO lythaus_admin;
GRANT SELECT ON system.cost_budget_reservations TO lythaus_admin;
GRANT UPDATE (status, actual_cost_usd, measurement, billing_state, updated_at) ON system.cost_budget_reservations TO lythaus_admin;
GRANT SELECT, INSERT ON system.cost_usage_events TO lythaus_admin;
GRANT SELECT, INSERT, UPDATE ON system.rate_limit_windows TO lythaus_admin;
GRANT SELECT, INSERT, UPDATE ON system.production_auth_acceptance_runs, system.production_auth_acceptance_events TO lythaus_admin;
GRANT SELECT (id, user_id, created_at, expires_at, consumed_at, superseded_at) ON identity.email_verification_tokens, identity.password_reset_tokens TO lythaus_admin;
GRANT SELECT (id, user_id, purpose, challenge_id, state, provider, provider_message_id, provider_error_category,
              accepted_at, delivered_at, created_at, acceptance_run_id, correlation_id)
  ON system.transactional_email_outbox TO lythaus_admin;
GRANT USAGE ON SCHEMA marketing TO lythaus_admin;
GRANT SELECT (id, email_ciphertext, encryption_key_version, status, source, created_at, retention_hold)
  ON marketing.waitlist_signups TO lythaus_admin;
GRANT UPDATE (status, updated_at, invited_at, converted_at, unsubscribed_at, purge_after,
              retention_hold, retention_hold_at, retention_hold_released_at)
  ON marketing.waitlist_signups TO lythaus_admin;

GRANT USAGE ON SCHEMA identity, content, moderation, feed, social, trust, media, system TO lythaus_jobs;
GRANT USAGE ON SCHEMA marketing TO lythaus_jobs;
GRANT SELECT ON identity.users, identity.email_credentials, identity.contact_emails, identity.admin_memberships TO lythaus_jobs;
GRANT SELECT, INSERT, UPDATE ON content.posts, content.comments, content.content_declarations, moderation.cases, moderation.decisions, moderation.detector_runs, moderation.appeals, moderation.enforcement_events, feed.author_outbox, feed.discovery_candidates, feed.user_inbox, feed.feed_events, feed.topic_memberships, feed.regional_memberships, feed.notifications, media.upload_sessions, media.objects, media.storage_ledger, media.variants, media.moderation_results, media.deletion_events, system.outbox_events, system.consumer_inbox TO lythaus_jobs;
GRANT SELECT, UPDATE ON system.transactional_email_outbox TO lythaus_jobs;
GRANT SELECT (id, user_id, expires_at, consumed_at, superseded_at)
  ON identity.email_verification_tokens, identity.password_reset_tokens TO lythaus_jobs;
GRANT DELETE ON feed.author_outbox, feed.discovery_candidates, feed.user_inbox, feed.feed_events, feed.notifications, media.storage_ledger, system.consumer_inbox TO lythaus_jobs;
GRANT SELECT, DELETE ON feed.notification_preferences, feed.notification_devices TO lythaus_jobs;
GRANT SELECT, DELETE ON trust.accountability_signals TO lythaus_jobs;
GRANT SELECT, INSERT, UPDATE, DELETE ON trust.reputation_balances TO lythaus_jobs;
GRANT SELECT (actor_id, response), UPDATE (actor_id), DELETE ON system.idempotency_keys TO lythaus_jobs;
GRANT SELECT ON social.profiles TO lythaus_jobs;
GRANT SELECT, DELETE ON system.rate_limit_windows TO lythaus_jobs;
GRANT DELETE ON system.outbox_events TO lythaus_jobs;
GRANT SELECT, INSERT ON trust.provenance_events, trust.human_contribution_events TO lythaus_jobs;
GRANT SELECT, INSERT, UPDATE ON trust.reputation_events, trust.reputation_profiles, trust.user_activity_events, moderation.reviewer_qualifications, moderation.appeal_assignments, moderation.appeal_outcomes TO lythaus_jobs;
GRANT SELECT ON moderation.appeal_review_votes, moderation.appeal_adjudications, moderation.appeal_outcomes, moderation.appeal_outcome_effects TO lythaus_jobs;
GRANT SELECT ON trust.reputation_events TO lythaus_jobs;
GRANT SELECT, DELETE ON social.follows, social.reactions, social.blocks, social.mutes, social.bookmarks TO lythaus_jobs;
GRANT SELECT, INSERT ON system.audit_events TO lythaus_jobs;
GRANT SELECT ON system.cost_budget_periods, system.cost_kill_switches TO lythaus_jobs;
GRANT SELECT, INSERT, UPDATE ON system.cost_budget_reservations, system.cost_usage_events TO lythaus_jobs;

GRANT USAGE ON SCHEMA privacy, media, identity, social, editorial, moderation, trust, marketing, system TO lythaus_privacy;
GRANT SELECT, INSERT, UPDATE ON privacy.requests, privacy.request_events, privacy.legal_holds, privacy.retention_rules, privacy.subject_data_locations, privacy.deletion_tombstones, privacy.export_manifests, media.objects, media.storage_ledger, media.ownership, media.deletion_events, identity.users, identity.account_events, identity.auth_sessions, identity.refresh_token_families TO lythaus_privacy;
GRANT SELECT ON identity.consent_records TO lythaus_privacy;
GRANT DELETE ON privacy.retention_rules, privacy.export_manifests TO lythaus_privacy;
GRANT DELETE ON identity.auth_sessions, identity.refresh_token_families, identity.account_events TO lythaus_privacy;
GRANT SELECT (user_id), DELETE ON identity.provider_links, identity.email_credentials, identity.handles, identity.email_verification_tokens, identity.password_reset_tokens, identity.user_region_preferences, identity.admin_memberships TO lythaus_privacy;
GRANT SELECT (user_id, email_ciphertext, encryption_key_version), DELETE ON identity.contact_emails TO lythaus_privacy;
GRANT SELECT, DELETE ON identity.user_entitlements, trust.reward_redemptions TO lythaus_privacy;
GRANT SELECT, DELETE ON social.profiles, social.profile_private_fields, social.custom_feeds TO lythaus_privacy;
GRANT SELECT ON social.custom_feed_rules TO lythaus_privacy;
GRANT SELECT (user_id), DELETE ON editorial.applications, editorial.memberships TO lythaus_privacy;
GRANT SELECT, INSERT, DELETE ON trust.user_activity_events TO lythaus_privacy;
GRANT SELECT, DELETE ON trust.reputation_profiles TO lythaus_privacy;
GRANT SELECT ON moderation.reviewer_qualifications, moderation.appeal_assignments, moderation.appeal_review_votes, moderation.appeal_adjudications, moderation.appeal_outcomes, moderation.appeal_outcome_effects TO lythaus_privacy;
GRANT SELECT ON moderation.content_flags TO lythaus_privacy;
GRANT SELECT, INSERT, DELETE ON system.audit_events TO lythaus_privacy;
GRANT SELECT, INSERT, DELETE ON system.outbox_events TO lythaus_privacy;
GRANT SELECT, DELETE ON system.transactional_email_outbox TO lythaus_privacy;
GRANT SELECT, DELETE ON system.consumer_inbox, system.idempotency_keys TO lythaus_privacy;
GRANT SELECT (id, purge_after, retention_hold), DELETE ON marketing.waitlist_signups TO lythaus_privacy;
GRANT EXECUTE ON FUNCTION privacy.reconcile_subject_data_locations(uuid) TO lythaus_privacy;

GRANT USAGE, CREATE ON SCHEMA identity, content, social, feed, moderation, privacy, trust, media, editorial, marketing, system TO lythaus_migrations;
-- The migration role may create only the foreign keys used by the waitlist
-- invitation proposal. Column-level REFERENCES grants do not expose row data
-- and are intentionally limited to each referenced primary-key column.
GRANT REFERENCES (id) ON TABLE marketing.waitlist_signups,
  identity.users,
  identity.email_verification_tokens,
  system.transactional_email_outbox
  TO lythaus_migrations;
GRANT TRIGGER ON TABLE marketing.waitlist_signups,
  identity.users,
  system.transactional_email_outbox
  TO lythaus_migrations;
DO $waitlist_invite_function_owner$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'lythaus_waitlist_invite_function_owner'
             AND NOT rolcanlogin AND NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole
             AND NOT rolreplication AND NOT rolbypassrls) THEN
    -- CREATE is a staged migration prerequisite only; the proposal revokes it
    -- after ownership transfer. Persistent role reapplication must not restore it.
    EXECUTE 'GRANT USAGE ON SCHEMA marketing TO lythaus_waitlist_invite_function_owner';
    EXECUTE 'GRANT USAGE ON SCHEMA identity, system TO lythaus_waitlist_invite_function_owner';
    EXECUTE 'GRANT SELECT (id, status), UPDATE (id) ON identity.users TO lythaus_waitlist_invite_function_owner';
    EXECUTE 'GRANT SELECT (user_id, active, role) ON identity.admin_memberships TO lythaus_waitlist_invite_function_owner';
    EXECUTE 'GRANT SELECT (user_id, email_lookup_hmac), UPDATE (user_id) ON identity.email_credentials TO lythaus_waitlist_invite_function_owner';
    EXECUTE 'GRANT SELECT (id, user_id, expires_at, consumed_at, superseded_at), UPDATE (id, superseded_at) ON identity.email_verification_tokens TO lythaus_waitlist_invite_function_owner';
    EXECUTE 'GRANT SELECT (id, email_lookup_hmac, status, retention_hold, invited_at, converted_at, unsubscribed_at, purge_after), UPDATE (id, status, invited_at, converted_at, unsubscribed_at, purge_after, updated_at) ON marketing.waitlist_signups TO lythaus_waitlist_invite_function_owner';
    EXECUTE 'GRANT SELECT (id, state, provider_error_category, accepted_at, terminal_at), UPDATE (id, state, terminal_at, updated_at, delivery_envelope_ciphertext, delivery_envelope_encryption_key_version) ON system.transactional_email_outbox TO lythaus_waitlist_invite_function_owner';
    -- Also clear any one-time staged grant on every normal roles.sql pass.
    EXECUTE 'REVOKE CREATE ON SCHEMA marketing FROM lythaus_waitlist_invite_function_owner';
  END IF;
END;
$waitlist_invite_function_owner$;
GRANT SELECT, INSERT, UPDATE ON moderation.authenticity_beta, moderation.authenticity_beta_steps TO lythaus_runtime, lythaus_jobs, lythaus_admin, lythaus_privacy;
GRANT SELECT, INSERT, DELETE ON moderation.authenticity_beta_feedback TO lythaus_runtime, lythaus_jobs, lythaus_admin, lythaus_privacy;
-- Private alpha keeps text/image cases and component attempts separate from the
-- historical image-only beta tables. Runtime never deletes rows; privacy purge
-- owns deletion after the approved retention decision.
GRANT SELECT, INSERT, UPDATE ON moderation.authenticity_alpha, moderation.authenticity_alpha_steps TO lythaus_runtime, lythaus_jobs, lythaus_admin;
GRANT SELECT, INSERT, DELETE ON moderation.authenticity_alpha_feedback TO lythaus_runtime, lythaus_jobs, lythaus_admin;
GRANT SELECT, DELETE ON moderation.authenticity_alpha, moderation.authenticity_alpha_steps, moderation.authenticity_alpha_feedback TO lythaus_privacy;
GRANT EXECUTE ON FUNCTION privacy.record_alpha_location(uuid,uuid) TO lythaus_runtime;
GRANT EXECUTE ON FUNCTION privacy.remove_alpha_location(uuid,uuid) TO lythaus_runtime, lythaus_jobs, lythaus_privacy;
GRANT EXECUTE ON FUNCTION privacy.alpha_subject_has_hold(uuid) TO lythaus_runtime, lythaus_jobs, lythaus_privacy;
GRANT UPDATE (status, observed_bytes, finalised_at) ON media.upload_sessions TO lythaus_runtime;
GRANT UPDATE (state, deleted_at) ON media.objects TO lythaus_runtime;
GRANT UPDATE (state, resolved_at) ON moderation.cases TO lythaus_runtime;
GRANT UPDATE (bytes_reserved, bytes_approved, object_count, last_reconciled_at) ON media.storage_ledger TO lythaus_runtime;
GRANT SELECT, INSERT ON media.ownership TO lythaus_runtime;
GRANT SELECT (content_type, content_id, provider), UPDATE (signal) ON moderation.detector_runs TO lythaus_runtime;
GRANT INSERT, UPDATE ON system.cost_budget_periods TO lythaus_runtime, lythaus_jobs;
GRANT USAGE ON SCHEMA privacy TO lythaus_jobs;
GRANT EXECUTE ON FUNCTION privacy.beta_subject_has_hold(uuid), privacy.record_beta_location(uuid,uuid), privacy.remove_beta_location(uuid,uuid) TO lythaus_runtime, lythaus_jobs;

GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA identity, content, social, feed, moderation, privacy, trust, media, editorial, marketing, system TO lythaus_migrations;

-- These apply to the role executing the migration bundle. PlanetScale-managed
-- role owners cannot be named in ALTER DEFAULT PRIVILEGES from another role.
ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
ALTER DEFAULT PRIVILEGES REVOKE ALL ON TABLES FROM PUBLIC;
ALTER DEFAULT PRIVILEGES REVOKE ALL ON SEQUENCES FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA identity, content, social, feed, moderation, privacy, trust, media, editorial, marketing, system GRANT USAGE, SELECT ON SEQUENCES TO lythaus_runtime, lythaus_admin, lythaus_jobs, lythaus_privacy;
-- Runtime may execute the narrowly scoped retention function, so preserve
-- schema USAGE while still preventing object creation in the restricted
-- privacy schema.
REVOKE CREATE ON SCHEMA privacy, marketing FROM lythaus_runtime, lythaus_admin, lythaus_jobs;
REVOKE CREATE ON DATABASE postgres FROM lythaus_runtime, lythaus_admin, lythaus_jobs, lythaus_privacy;

-- Runtime roles must not own database objects or receive CREATE/CREATEROLE/CREATEDB.
-- Verify with database/planetscale/verification/role-negative-tests.sql.

-- First-administrator bootstrap is deliberately a one-shot database capability.
-- The normal admin role keeps no INSERT privilege on identity.users or
-- identity.admin_memberships; it can only execute this fixed SECURITY DEFINER
-- function. The durable feature-flag latch, existing-membership check, and audit
-- evidence make subsequent execution inert even if the HTTP bootstrap surface
-- remains deployed.
INSERT INTO system.feature_flags (flag_key, enabled, policy_version)
VALUES ('identity.first_admin_bootstrap_consumed', false, 'bootstrap-v1')
ON CONFLICT (flag_key) DO NOTHING;

CREATE OR REPLACE FUNCTION identity.bootstrap_first_administrator(
  p_user_id uuid,
  p_access_subject_hmac bytea,
  p_audit_id uuid,
  p_correlation_id text
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, identity, system
AS $$
DECLARE
  bootstrap_consumed boolean;
BEGIN
  IF p_user_id IS NULL OR p_audit_id IS NULL THEN
    RAISE EXCEPTION 'invalid first-admin bootstrap identifiers' USING ERRCODE = '22023';
  END IF;
  IF p_access_subject_hmac IS NULL OR octet_length(p_access_subject_hmac) <> 32 THEN
    RAISE EXCEPTION 'invalid first-admin bootstrap subject digest' USING ERRCODE = '22023';
  END IF;
  IF p_correlation_id IS NULL OR length(p_correlation_id) < 1 OR length(p_correlation_id) > 200 THEN
    RAISE EXCEPTION 'invalid first-admin bootstrap correlation id' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('lythaus:first-admin-bootstrap:v1'));

  SELECT enabled INTO bootstrap_consumed
    FROM system.feature_flags
   WHERE flag_key = 'identity.first_admin_bootstrap_consumed'
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'first-admin bootstrap latch unavailable' USING ERRCODE = 'P0001';
  END IF;

  IF bootstrap_consumed THEN
    RETURN false;
  END IF;

  -- Either of these durable facts also closes the bootstrap. This prevents a
  -- stale false latch from creating a second administrator.
  IF EXISTS (SELECT 1 FROM identity.admin_memberships)
     OR EXISTS (SELECT 1 FROM system.audit_events WHERE action = 'identity.first_admin_bootstrapped') THEN
    UPDATE system.feature_flags
       SET enabled = true, policy_version = 'bootstrap-v1', updated_at = now()
     WHERE flag_key = 'identity.first_admin_bootstrap_consumed';
    RETURN false;
  END IF;

  -- This is a control-plane actor only: locked, credentialless, handleless and
  -- profileless. It exists solely to satisfy admin/audit foreign-key identity.
  INSERT INTO identity.users (id, status, display_name)
  VALUES (p_user_id, 'locked', 'Lythaus control-plane administrator');

  INSERT INTO identity.admin_memberships (user_id, access_subject_hmac, role, active)
  VALUES (p_user_id, p_access_subject_hmac, 'administrator', true);

  UPDATE system.feature_flags
     SET enabled = true, policy_version = 'bootstrap-v1', updated_at = now()
   WHERE flag_key = 'identity.first_admin_bootstrap_consumed';

  INSERT INTO system.audit_events
    (id, actor_id, action, target_type, target_id, reason_code, correlation_id, metadata)
  VALUES
    (p_audit_id, p_user_id, 'identity.first_admin_bootstrapped', 'admin_membership', p_user_id,
     'FIRST_ADMIN_BOOTSTRAP', p_correlation_id,
     jsonb_build_object('createdCount', 1, 'role', 'administrator', 'principalType', 'control_plane'));

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION identity.bootstrap_first_administrator(uuid, bytea, uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION identity.bootstrap_first_administrator(uuid, bytea, uuid, text) FROM lythaus_runtime, lythaus_jobs, lythaus_privacy;
GRANT EXECUTE ON FUNCTION identity.bootstrap_first_administrator(uuid, bytea, uuid, text) TO lythaus_admin;
