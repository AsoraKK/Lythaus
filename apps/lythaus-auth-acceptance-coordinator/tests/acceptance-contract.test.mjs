import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const coordinator = fs.readFileSync('apps/lythaus-auth-acceptance-coordinator/src/index.ts', 'utf8');
const publicApi = fs.readFileSync('apps/lythaus-public-api/src/index.ts', 'utf8');
const migration = fs.readFileSync('database/planetscale/migrations/0015_production_auth_acceptance_coordinator.sql', 'utf8');
const controlPanel = fs.readFileSync('apps/control-panel/src/pages/ProductionAuthAcceptance.jsx', 'utf8');

test('stable coordinator binds the certified release and candidate source separately', () => {
  assert.doesNotMatch(coordinator, /env\.WORKER_VERSION\.tag !== releaseSha/);
  assert.match(coordinator, /body\.candidateSourceSha/);
  assert.match(coordinator, /releaseSha, candidateSourceSha/);
  assert.match(coordinator, /candidateSourceShaFromContext/);
  assert.match(coordinator, /sourceReleaseSha/);
  assert.match(coordinator, /candidateDependencies\.coordinator\.status === 'NEW_CANDIDATE'/);
  assert.match(coordinator, /candidateDependencies\.coordinator\.versionId !== env\.WORKER_VERSION\.id/);
  assert.match(coordinator, /strictRollbackSnapshot/);
  assert.match(coordinator, /rollbackSnapshot: await rollbackSnapshot\(env, run\) \?\? null/);
  assert.match(coordinator, /acceptance_rollback_snapshot_required/);
  assert.match(coordinator, /loadRun\(env, id, false\)/);
  assert.match(coordinator, /Cloudflare-Workers-Version-Overrides/);
  assert.match(coordinator, /candidate_version_response_mismatch/);
  assert.match(coordinator, /status: 'PROVIDER_CHECK_REQUIRED'/);
  assert.doesNotMatch(coordinator, /CLOUDFLARE_(?:EMAIL_LIFECYCLE_READ|API)_TOKEN/);
  const observer = fs.readFileSync('scripts/ci/observe-auth-email-lifecycle.mjs', 'utf8');
  assert.match(observer, /env\.CLOUDFLARE_ACCOUNT_ID !== ACCOUNT/);
  assert.match(observer, /const ACCOUNT = 'e5b7ae46e04698f507b7e4b3d4ef1af0'/);
  assert.match(migration, /release_sha text NOT NULL CHECK \(release_sha ~ '\^\[0-9a-f\]\{40\}\$'\)/);
  assert.match(migration, /expires_at timestamptz NOT NULL/);
  assert.match(migration, /production_auth_acceptance_active_candidate_uidx/);
  assert.match(publicApi, /candidateSourceSha/);
  assert.match(publicApi, /acceptanceContextIdentity/);
  assert.match(publicApi, /release_sha = \$3/);
});

test('acceptance run validation accepts the uuidv7 identifiers it generates', () => {
  assert.match(coordinator, /uuidv7\(\)/);
  assert.match(coordinator, /\[1-8\]\[0-9a-f\]\{3\}/);
  assert.doesNotMatch(coordinator, /\[1-5\]\[0-9a-f\]\{3\}/);
});

test('acceptance evidence is server derived and human interaction remains required', () => {
  const pendingResponses = coordinator.split("status: 'HUMAN_ACCEPTANCE_REQUIRED'").slice(1);
  assert.equal(pendingResponses.length, 5);
  assert.ok(pendingResponses.every((response) => response.slice(0, 320).includes('candidateDependencies: dependencies')));
  assert.match(coordinator, /source: 'runtime_observation'/);
  assert.match(coordinator, /outboxSummary: \{ source: 'read_only_database_query'/);
  assert.match(coordinator, /emailLifecycle: outbox\.rows\.map/);
  assert.doesNotMatch(coordinator.slice(coordinator.indexOf('async function runSummary'), coordinator.indexOf('async function startRegistration')), /provider_message_id/);
  assert.match(coordinator, /provider_message_digest/);
  assert.doesNotMatch(coordinator, /SELECT id, purpose, challenge_id, created_at, provider, provider_message_id/);
  assert.match(coordinator, /const run = await loadRun\(env, runId, false\)/);
  assert.match(coordinator, /UPDATE system\.production_auth_acceptance_runs SET status = 'expired'/);
  const observer = coordinator.slice(coordinator.indexOf('async function observer'), coordinator.indexOf('function failure'));
  assert.doesNotMatch(observer, /\b(?:INSERT|UPDATE|DELETE|ALTER|CREATE|DROP)\b/);
});

test('coordinator uses scoped views and fails closed on inconsistent delivery evidence', () => {
  assert.doesNotMatch(coordinator, /\b(?:identity\.(?:users|email_verification_tokens|password_reset_tokens)|system\.(?:audit_events|transactional_email_outbox)|provider_message_id)\b/i);
  assert.match(coordinator, /INSERT INTO system\.acceptance_audit/);
  assert.match(coordinator, /SELECT created_at, metadata FROM system\.acceptance_audit/);
  const observer = coordinator.slice(coordinator.indexOf('async function observer'), coordinator.indexOf('function failure'));
  for (const view of ['accounts', 'verifications', 'resets', 'mail_observations']) {
    assert.ok(observer.includes('FROM system.acceptance_' + view));
  }
  assert.match(observer, /SELECT run_id FROM system\.acceptance_mail_discrepancies WHERE run_id=\$1 LIMIT 1', \[run\.id\]\);\s*if \(inconsistentMail\.rows\.length\) throw new Error\('acceptance_observer_state_invalid'\)/);
  assert.match(observer, /provider_message_digest,\s*outbox_digest,/);
  assert.match(observer, /count\(provider_message_digest\)::text AS provider_message_id_count, count\(DISTINCT provider_message_digest\)::text AS distinct_provider_message_id_count/);
});

test('live acceptance pins dependencies and records expired link, cooldown and account isolation proof', () => {
  assert.match(coordinator, /body\.candidateDependencies === undefined/);
  assert.match(coordinator, /acceptance_context_dependencies_required/);
  assert.match(coordinator, /auth\.acceptance\.expired_verification_rejected/);
  assert.match(coordinator, /auth\.acceptance\.resend_cooldown_observed/);
  assert.match(coordinator, /auth\.acceptance\.account_switch_verified/);
  assert.match(coordinator, /primarySessionRetainedAfterSecondaryLogout: true/);
  assert.match(coordinator, /password: newPassword/);
  assert.match(coordinator, /formatVersion: 'lythaus-real-email-acceptance-v3'/);
  assert.match(coordinator, /source: 'cloudflare_email_sending_lifecycle'/);
  assert.match(coordinator, /source: 'protected_human_mailbox_link_completion'/);
  assert.match(coordinator, /expired_verification_required/);
  assert.match(coordinator, /resend_cooldown_required/);
  assert.match(coordinator, /account_switch_required/);
});

test('read-only subject diagnostic expiry is encrypted with and bounded to the exact Admin candidate', () => {
  assert.match(coordinator, /subjectDiagnosticExpiresAt\?: string/);
  assert.match(coordinator, /candidateDependencies\.admin\.status !== 'NEW_CANDIDATE'/);
  assert.match(coordinator, /diagnosticRemainingMs > 3 \* 60 \* 60 \* 1000/);
  assert.match(coordinator, /diagnosticRemainingMs < 100 \* 60 \* 1000/);
  assert.match(coordinator, /candidateDependencies: await candidateDependencies\(env, run\) \?\? null/);
  assert.match(coordinator, /subjectDiagnosticExpiresAt/);
});

test('service readiness authorization survives the Access edge without weakening human Access validation', () => {
  assert.match(coordinator, /request\.headers\.get\('x-lythaus-readiness-token'\)/);
  assert.match(coordinator, /request\.headers\.get\('authorization'\)\?\.match\(\/\^Bearer/);
  assert.match(coordinator, /if \(readinessAuthorized\(request, env\)\) return;/);
  assert.match(coordinator, /await accessSubject\(request, env\)/);
});

test('refresh revocation proof is encrypted, bounded, and cleared after use', () => {
  assert.match(migration, /pre_reset_refresh_ciphertext text/);
  assert.match(migration, /pre_reset_refresh_encryption_key_version text/);
  assert.match(coordinator, /requireAcceptanceRejection\(\{ status: revokedRefresh.response.status/);
  assert.match(coordinator, /401, \['refresh_token_invalid', 'refresh_token_reuse'\]/);
  assert.match(coordinator, /pre_reset_refresh_ciphertext = NULL/);
  assert.match(coordinator, /password_reset_sessions_revoked/);
  assert.match(coordinator, /SET status = 'completed'/);
  assert.match(coordinator, /completed_at = now\(\)/);
  assert.doesNotMatch(controlPanel, /localStorage|sessionStorage/);
});

test('human mutations cannot use the observer service token and mailbox lookup never needs token hashes', () => {
  for (const operation of ['startRegistration', 'prepareResend', 'requestReset', 'initialSessionProof', 'sessionProof']) {
    assert.match(coordinator.slice(coordinator.indexOf(`async function ${operation}`), coordinator.indexOf(`async function ${operation}`)+220), /await accessSubject\(request, env\)/);
  }
  assert.doesNotMatch(coordinator, /WHERE token_hash/);
  assert.match(coordinator, /acceptanceContextToken\(await runContext/);
  assert.match(coordinator, /acceptanceContextDigest\(acceptanceContextToken\(context\)\)/);
  assert.match(coordinator, /completed.body.legacyRecovered !== true/);
  assert.match(publicApi, /'relink_required', true/);
  const challengeObserver = publicApi.slice(publicApi.indexOf('async function observeAcceptanceChallenge'), publicApi.indexOf('async function verifyEmail'));
  assert.match(challengeObserver, /await acceptanceContext\(request, env\)/);
  assert.match(challengeObserver, /if \(!acceptance\) throw new Error\('authentication_required'\)/);
  assert.match(challengeObserver, /o.acceptance_run_id=r.id/);
  assert.match(challengeObserver, /WHERE r.id=\$1 AND t.token_hash=decode\(\$2,'base64'\)/);
  assert.doesNotMatch(challengeObserver, /return.*token_hash|return.*email_ciphertext/);
});

test('candidate registration binds only a production-acceptance identity to its run', () => {
  assert.match(publicApi, /is_production_acceptance\) VALUES \(\$1, \$2\)/);
  assert.match(publicApi, /acceptance_run_identity_binding_failed/);
  assert.match(publicApi, /SET primary_user_id = \$2, status = 'in_progress'/);
  assert.match(controlPanel, /initial-session/);
  assert.match(controlPanel, /session-proof/);
  assert.match(controlPanel, /turnstileResetNonce/);
  assert.match(controlPanel, /\['register', 'resend', 'reset'\]\.includes\(path\)/);
  assert.match(controlPanel, /Email lifecycle/);
});

test('verification acceptance submits the private run-bound email to the candidate API', () => {
  assert.ok(coordinator.includes("const body = purpose === 'verification'"));
  assert.ok(coordinator.includes("email: await runEmail(env, run, observed.body.flow === 'initial' ? 'primary' : 'resend')"));
  assert.ok(coordinator.includes("const email = await runEmail(env, run, 'resend');"));
  assert.ok(coordinator.includes("{ token, email, password: randomToken(32) }"));
});
