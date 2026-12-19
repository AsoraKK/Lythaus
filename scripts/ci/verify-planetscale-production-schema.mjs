import { createHash } from 'node:crypto';
import pg from 'pg';
import { columnsSql, relationsSql, verifyAcceptanceBoundary, verifyAdminWaitlist } from './new-core-release-catalog.mjs';
import { expectedMigrationPrefix, loadApprovedMigrations } from './planetscale-migration-manifest.mjs';
import { APPLICATION_SCHEMAS, approvedReleaseExpectation, REQUIRED_RELEASE_SCHEMA_VERSION, runtimeSchemaFingerprint } from './product-integrity-schema-contract.mjs';
import { classifyMigrationState, assertCompleteMigrationPostconditions, relationOid } from './planetscale-migration-reconciliation.mjs';
import {rebindGrantPayload,inspectRebindCapabilityCatalog} from './admin-subject-rebind-capability.mjs';

const { Client } = pg;
const branch = process.env.PSCALE_BRANCH_NAME ?? '';
const databaseUrl = process.env.PLANETSCALE_SCHEMA_READ_DATABASE_URL ?? '';
const manifestOnly = process.argv.includes('--manifest-only');
const emitContract = process.argv.includes('--emit-contract');
const committedOnly = process.argv.includes('--committed') || process.env.CI === 'true';
const requireBudgetMigration = process.env.REQUIRE_BUDGET_MIGRATION === 'true';
const requireProductIntegrityMigration = process.env.REQUIRE_PRODUCT_INTEGRITY_MIGRATION === 'true';
const releaseVersionNumber = REQUIRED_RELEASE_SCHEMA_VERSION.slice(0, 4);
const releaseLabel = `post-${releaseVersionNumber}`;
const manifest = loadApprovedMigrations({ committedOnly });
const releaseExpectation = requireProductIntegrityMigration || emitContract
  ? approvedReleaseExpectation(
    process.env.EXPECTED_DATABASE_SCHEMA_FINGERPRINT ?? '',
    process.env.EXPECTED_DATABASE_RELATION_COUNT ?? '',
  )
  : null;

if (manifestOnly) {
  console.log(`Verified ${manifest.migrations.length} committed production migrations, ${manifest.bytes} bytes.`);
  console.log(`Approved migration-set SHA-256: ${manifest.checksum}`);
  process.exit(0);
}
if (!branch) throw new Error('schema verification requires PSCALE_BRANCH_NAME');
if (!emitContract && branch !== 'main') throw new Error('production schema verification requires PSCALE_BRANCH_NAME=main');
if (emitContract && branch === 'main') throw new Error('schema contract generation is restricted to a non-production branch');
if (!databaseUrl) throw new Error('PLANETSCALE_SCHEMA_READ_DATABASE_URL is required');
const connection = new URL(databaseUrl);
if (connection.searchParams.get('sslmode') !== 'verify-full') throw new Error('production schema verification requires sslmode=verify-full');
if (connection.searchParams.get('sslrootcert') === 'system') connection.searchParams.delete('sslrootcert');

async function schemaContract(client, registryRows) {
  const rebindCapability=await inspectRebindCapabilityCatalog(client,JSON.parse(process.env.PSCALE_ROLE_IDENTIFIERS??'{}'),
    rebindGrantPayload({committedOnly}));
  const schemaParams = APPLICATION_SCHEMAS.map((_, index) => `$${index + 1}`).join(', ');
  // Keep a single pg.Client strictly sequential. Concurrent client.query()
  // calls are deprecated by node-postgres and will be rejected in pg@9.
  const relations = await client.query(relationsSql, [APPLICATION_SCHEMAS]);
  const columns = await client.query(columnsSql + ' ORDER BY table_schema,table_name,ordinal_position', [APPLICATION_SCHEMAS]);
  const constraints = await client.query(`SELECT namespace.nspname AS table_schema, relation.relname AS table_name,
      constraint_row.conname, constraint_row.contype, constraint_row.convalidated,
      pg_get_constraintdef(constraint_row.oid, true) AS definition
    FROM pg_constraint constraint_row
    JOIN pg_class relation ON relation.oid = constraint_row.conrelid
    JOIN pg_namespace namespace ON namespace.oid = relation.relnamespace
    WHERE namespace.nspname IN (${schemaParams})
    ORDER BY namespace.nspname, relation.relname, constraint_row.conname`, APPLICATION_SCHEMAS);
  const indexes = await client.query(`SELECT schemaname, tablename, indexname, indexdef
    FROM pg_indexes
    WHERE schemaname IN (${schemaParams})
    ORDER BY schemaname, tablename, indexname`, APPLICATION_SCHEMAS);
  const functions = await client.query(`SELECT namespace.nspname AS function_schema, procedure.proname,
      pg_get_function_identity_arguments(procedure.oid) AS arguments,
      pg_get_function_result(procedure.oid) AS result_type,
      procedure.prosecdef,
      COALESCE(array_to_string(procedure.proconfig, ','), '') AS configuration
    FROM pg_proc procedure
    JOIN pg_namespace namespace ON namespace.oid = procedure.pronamespace
    WHERE namespace.nspname IN (${schemaParams})
    ORDER BY namespace.nspname, procedure.proname, arguments`, APPLICATION_SCHEMAS);
  const extensions = await client.query('SELECT extname, extversion FROM pg_extension ORDER BY extname');
  const catalogSections = [
    ['relations', relations.rows],
    ['columns', columns.rows],
    ['constraints', constraints.rows],
    ['indexes', indexes.rows],
    ['functions', functions.rows],
    ['extensions', extensions.rows],
    ['migrations', registryRows],
  ];
  if(rebindCapability.state==='CATALOG_VERIFIED')catalogSections.push(['adminRecoveryCapability',[rebindCapability]]);
  const catalogPayload = catalogSections
    .map(([name, rows]) => `--${name}--\n${rows.map((row) => JSON.stringify(row)).join('\n')}`)
    .join('\n');
  return {
    fingerprint: runtimeSchemaFingerprint(relations.rows, registryRows),
    relationCount: relations.rowCount??relations.rows.length,
    rebindCapability,
    relations: relations.rows,
    catalogFingerprint: createHash('sha256').update(catalogPayload).digest('hex'),
  };
}

async function verifyCoordinatorViewIdentity(client, expected) {
  const result = await client.query(`SELECT count(*)::int AS view_count,
      encode(sha256(convert_to('[' || string_agg(row_to_json(v)::text, ',' ORDER BY relname COLLATE "C") || ']', 'UTF8')), 'hex') AS view_digest
    FROM (SELECT relname, pg_get_userbyid(relowner) AS owner, reloptions, pg_get_viewdef(oid, false) AS definition
      FROM pg_catalog.pg_class
      WHERE relnamespace = 'system'::regnamespace AND relkind = 'v' AND starts_with(relname::text, 'acceptance_')) v`);
  if (result.rowCount !== 1 || result.rows[0]?.view_count !== 6 || result.rows[0].view_digest !== expected) {
    throw new Error('coordinator_views_changed');
  }
}

function relationKey(row) {
  return `${row.table_type}:${row.table_schema}.${row.table_name}`;
}

function fingerprintMismatch(contract, expectation) {
  const expected = new Set(expectation.canonical.relations.map(relationKey));
  const observed = new Set(contract.relations.map(relationKey));
  const missing = [...expected].filter((key) => !observed.has(key)).sort();
  const extra = [...observed].filter((key) => !expected.has(key)).sort();
  return new Error(
    `production ${releaseLabel} schema fingerprint mismatch: observed=${contract.fingerprint}; expected=${expectation.fingerprint}; `
    + `relations=${contract.relationCount}/${expectation.relationCount}; missing=${JSON.stringify(missing)}; extra=${JSON.stringify(extra)}`,
  );
}

async function verifyWaitlistCatalog(client) {
  const result = await client.query(`SELECT
    ${relationOid('marketing.waitlist_signups')} IS NOT NULL AS waitlist_table,
    ${relationOid('marketing.waitlist_signups_created_cursor_idx')} IS NOT NULL AS cursor_index,
    ${relationOid('marketing.waitlist_signups_due_purge_idx')} IS NOT NULL AS purge_index,
    ${relationOid('system.rate_limit_windows')} IS NOT NULL AS rate_limit_windows,
    ${relationOid('feed.notification_devices')} IS NOT NULL AS notification_devices,
    ${relationOid('trust.user_activity_events')} IS NOT NULL AS activity_events,
    ${relationOid('system.transactional_email_outbox')} IS NOT NULL AS transactional_email_outbox,
    ${relationOid('system.transactional_email_outbox_claim_idx')} IS NOT NULL AS transactional_email_outbox_claim_index,
    ${relationOid('system.production_auth_acceptance_runs')} IS NOT NULL AS production_auth_acceptance_runs,
    ${relationOid('system.production_auth_acceptance_events')} IS NOT NULL AS production_auth_acceptance_events,
    ${relationOid('system.production_auth_acceptance_runs_expiry_idx')} IS NOT NULL AS production_auth_acceptance_expiry_index,
    ${relationOid('moderation.appeal_review_votes')} IS NOT NULL AS appeal_review_votes,
    EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = ${relationOid('marketing.waitlist_signups')} AND conname = 'waitlist_signups_email_lookup_hmac_unique' AND contype = 'u') AS unique_hmac,
    NOT EXISTS (
      SELECT 1 FROM (${columnsSql}) AS visible_columns
      WHERE table_schema = 'marketing' AND table_name = 'waitlist_signups'
        AND column_name IN ('email', 'plain_email', 'raw_ip', 'ip_address', 'user_agent', 'turnstile_token')
    ) AS prohibited_columns_absent,
    EXISTS (
      SELECT 1 FROM (${columnsSql}) AS visible_columns
       WHERE table_schema = 'identity' AND table_name = 'users'
         AND column_name = 'is_production_acceptance' AND udt_name = 'bool'
    ) AS production_acceptance_identity_class,
    NOT EXISTS (
      SELECT 1 FROM (${columnsSql}) AS visible_columns
       WHERE table_schema = 'system' AND table_name = 'production_auth_acceptance_runs'
         AND column_name IN ('email', 'password', 'token', 'refresh_token')
    ) AS acceptance_run_plaintext_absent,
    EXISTS (
      SELECT 1 FROM (${columnsSql}) AS visible_columns
       WHERE table_schema = 'system' AND table_name = 'transactional_email_outbox'
         AND column_name = 'acceptance_run_id' AND udt_name = 'uuid'
    ) AS acceptance_outbox_run_binding`, [APPLICATION_SCHEMAS]);
  if (result.rows.length !== 1 || result.rows[0]?.waitlist_table !== true || Object.values(result.rows[0]).some((value) => value !== true)) throw new Error(`production ${releaseLabel} catalog contract is incomplete`);
}

async function verifyWaitlistPrivileges(client) {
  const roleIdentifiers = JSON.parse(process.env.PSCALE_ROLE_IDENTIFIERS ?? '{}');
  const runtime = roleIdentifiers.lythaus_runtime;
  const admin = roleIdentifiers.lythaus_admin;
  const privacy = roleIdentifiers.lythaus_privacy;
  const jobs = roleIdentifiers.lythaus_jobs;
  if (![runtime, admin, privacy, jobs].every((value) => /^pscale_api_[a-z0-9]+$/.test(value ?? ''))) {
    throw new Error(`${releaseLabel} privilege verification requires canonical PlanetScale role identifiers`);
  }
  const result = await client.query(`SELECT
    has_schema_privilege($1, 'system', 'USAGE') AS runtime_system_usage,
    has_table_privilege($1, 'system.rate_limit_windows', 'SELECT') AS runtime_rate_select,
    has_table_privilege($1, 'system.rate_limit_windows', 'INSERT') AS runtime_rate_insert,
    has_table_privilege($1, 'system.rate_limit_windows', 'UPDATE') AS runtime_rate_update,
    has_table_privilege($1, 'identity.admin_memberships', 'SELECT') AS runtime_admin_memberships_select,
    has_table_privilege($1, 'identity.admin_memberships', 'INSERT') AS runtime_admin_memberships_insert,
    has_table_privilege($1, 'identity.user_entitlements', 'SELECT') AS runtime_user_entitlements_select,
    has_table_privilege($1, 'identity.user_entitlements', 'INSERT') AS runtime_user_entitlements_insert,
    has_table_privilege($1, ${relationOid('privacy.requests')}, 'SELECT') AS runtime_privacy_requests_select,
    has_table_privilege($1, ${relationOid('privacy.requests')}, 'INSERT') AS runtime_privacy_requests_insert,
    has_table_privilege($1, ${relationOid('trust.user_activity_events')}, 'SELECT') AS runtime_activity_select,
    has_table_privilege($1, ${relationOid('trust.user_activity_events')}, 'INSERT') AS runtime_activity_insert,
    has_schema_privilege($1, 'marketing', 'USAGE') AS runtime_marketing_usage,
    has_column_privilege($1, ${relationOid('marketing.waitlist_signups')}, 'email_lookup_hmac', 'INSERT') AS runtime_insert_hmac,
    has_table_privilege($1, ${relationOid('marketing.waitlist_signups')}, 'SELECT') AS runtime_select,
    has_table_privilege($1, 'system.transactional_email_outbox', 'SELECT') AS runtime_email_outbox_select,
    has_table_privilege($1, 'system.transactional_email_outbox', 'INSERT') AS runtime_email_outbox_insert,
    has_table_privilege($1, 'system.transactional_email_outbox', 'UPDATE') AS runtime_email_outbox_update,
    has_table_privilege($1, 'system.production_auth_acceptance_runs', 'SELECT') AS runtime_acceptance_runs_select,
    has_table_privilege($1, 'system.production_auth_acceptance_runs', 'INSERT') AS runtime_acceptance_runs_insert,
    has_table_privilege($1, 'system.production_auth_acceptance_runs', 'UPDATE') AS runtime_acceptance_runs_update,
    has_table_privilege($1, 'system.production_auth_acceptance_events', 'SELECT') AS runtime_acceptance_events_select,
    has_table_privilege($1, 'system.production_auth_acceptance_events', 'INSERT') AS runtime_acceptance_events_insert,
    has_table_privilege($1, 'system.production_auth_acceptance_events', 'UPDATE') AS runtime_acceptance_events_update,
    has_column_privilege($2, ${relationOid('marketing.waitlist_signups')}, 'email_ciphertext', 'SELECT') AS admin_select_ciphertext,
    has_column_privilege($2, ${relationOid('marketing.waitlist_signups')}, 'email_lookup_hmac', 'SELECT') AS admin_select_hmac,
    has_column_privilege($2, ${relationOid('marketing.waitlist_signups')}, 'status', 'UPDATE') AS admin_update_status,
    has_column_privilege($2, ${relationOid('marketing.waitlist_signups')}, 'email_ciphertext', 'UPDATE') AS admin_update_ciphertext,
    has_column_privilege($2, 'identity.email_verification_tokens', 'token_hash', 'SELECT') AS admin_verification_token_hash_select,
    has_column_privilege($2, 'identity.password_reset_tokens', 'token_hash', 'SELECT') AS admin_reset_token_hash_select,
    has_column_privilege($2, 'system.transactional_email_outbox', 'acceptance_context_ciphertext', 'SELECT') AS admin_acceptance_context_select,
    has_table_privilege($3, ${relationOid('marketing.waitlist_signups')}, 'DELETE') AS privacy_delete,
    has_column_privilege($3, ${relationOid('marketing.waitlist_signups')}, 'purge_after', 'SELECT') AS privacy_select_purge,
    has_column_privilege($3, ${relationOid('marketing.waitlist_signups')}, 'email_ciphertext', 'SELECT') AS privacy_select_ciphertext,
    has_table_privilege($3, 'system.transactional_email_outbox', 'SELECT') AS privacy_email_outbox_select,
    has_column_privilege($1, 'system.audit_events', 'reason_code', 'INSERT') AS runtime_recovery_audit_insert,
    (SELECT bool_and(has_column_privilege($4, t, c, 'SELECT'))
       FROM unnest(ARRAY['identity.email_verification_tokens','identity.password_reset_tokens']) t
       CROSS JOIN unnest(ARRAY['id','user_id','expires_at','consumed_at','superseded_at']) c) AS jobs_challenge_metadata_select,
    has_column_privilege($4, 'identity.email_verification_tokens', 'token_hash', 'SELECT') AS jobs_verification_hash_select,
    has_column_privilege($4, 'identity.password_reset_tokens', 'token_hash', 'SELECT') AS jobs_reset_hash_select`,
  [runtime, admin, privacy, jobs]);
  phase = 'coordinator_boundary';
  await verifyAcceptanceBoundary(client, roleIdentifiers);
  phase = 'admin_waitlist';
  await verifyAdminWaitlist(client, admin);
  phase = 'service_privileges';
  const row = result.rows[0];
  if (result.rows.length !== 1 || !row?.runtime_system_usage || !row.runtime_rate_select || !row.runtime_rate_insert || !row.runtime_rate_update
    || !row.runtime_admin_memberships_select || row.runtime_admin_memberships_insert !== false
    || !row.runtime_user_entitlements_select || row.runtime_user_entitlements_insert !== false
    || !row.runtime_privacy_requests_select || !row.runtime_privacy_requests_insert
    || !row.runtime_activity_select || !row.runtime_activity_insert
    || !row.runtime_marketing_usage || !row.runtime_insert_hmac || row.runtime_select !== false
    || !row.runtime_email_outbox_select || !row.runtime_email_outbox_insert || !row.runtime_email_outbox_update
    || !row.runtime_acceptance_runs_select || !row.runtime_acceptance_runs_insert || !row.runtime_acceptance_runs_update
    || !row.runtime_acceptance_events_select || !row.runtime_acceptance_events_insert || !row.runtime_acceptance_events_update
    || !row.admin_select_ciphertext || row.admin_select_hmac !== false
    || !row.admin_update_status || row.admin_update_ciphertext !== false
    || row.admin_verification_token_hash_select !== false || row.admin_reset_token_hash_select !== false || row.admin_acceptance_context_select !== false
    || !row.privacy_delete || !row.privacy_select_purge || row.privacy_select_ciphertext !== false || !row.privacy_email_outbox_select
    || !row.runtime_recovery_audit_insert || !row.jobs_challenge_metadata_select
    || row.jobs_verification_hash_select !== false || row.jobs_reset_hash_select !== false) {
    throw new Error('production waitlist/runtime least-privilege contract failed');
  }
}

const client = new Client({ connectionString: connection.toString(), ssl: { rejectUnauthorized: true } });
let phase = 'connect';
try {
  await client.connect();
  phase = 'migration_ledger';
  await client.query('BEGIN READ ONLY');
  const registry = await client.query('SELECT version, checksum FROM system.schema_migrations ORDER BY version');
  const through = requireProductIntegrityMigration || emitContract ? REQUIRED_RELEASE_SCHEMA_VERSION : requireBudgetMigration ? '0009_cost_budget_enforcement.sql' : '0008_legacy_relink_status.sql';
  const expected = expectedMigrationPrefix(through);
  if (registry.rows.length !== expected.length) throw new Error(`production migration registry contains ${registry.rows.length} entries; expected ${expected.length}`);
  expected.forEach((migration, index) => {
    const row = registry.rows[index];
    if (row?.version !== migration.name || row?.checksum !== migration.appliedSha256) throw new Error(`production migration registry mismatch: ${migration.name}`);
  });
  if (requireProductIntegrityMigration || emitContract) {
    phase = 'postconditions';
    const releaseMigrations = expected.filter(({name}) => name >= '0017_').map(({name}) => name);
    for (const state of await classifyMigrationState(client, releaseMigrations)) assertCompleteMigrationPostconditions(state);
    phase = 'catalog';
    await verifyWaitlistCatalog(client);
    phase = 'service_privileges';
    await verifyWaitlistPrivileges(client);
    phase = 'schema_identity';
    const contract = await schemaContract(client, registry.rows);
    if (emitContract) {
      console.log(JSON.stringify({ branch, ...contract, relations: undefined }));
    } else {
      if (contract.fingerprint !== releaseExpectation.fingerprint) throw fingerprintMismatch(contract, releaseExpectation);
      if (contract.relationCount !== releaseExpectation.relationCount) {
        throw new Error(`production ${releaseLabel} relation count is ${contract.relationCount}; expected ${releaseExpectation.relationCount}`);
      }
      phase = 'view_identity';
      await verifyCoordinatorViewIdentity(client, releaseExpectation.canonical.coordinatorViewsSha256);
      console.log(`Observed ${releaseLabel} schema fingerprint: ${contract.fingerprint}`);
      console.log(`Observed ${releaseLabel} relation count: ${contract.relationCount}`);
      console.log(`Observed ${releaseLabel} catalog SHA-256: ${contract.catalogFingerprint}`);
    }
  }
  phase = 'rollback';
  await client.query('ROLLBACK');
  console.log(`Verified read-only PlanetScale migration registry on ${branch}.`);
  console.log(`Approved migration-set SHA-256: ${manifest.checksum}`);
} catch (error) {
  if (phase !== 'connect') await client.query('ROLLBACK').catch(() => undefined);
  const state = error?.code ?? error?.cause?.code;
  const code = typeof state === 'string' && /^[0-9A-Z]{5}$/.test(state) ? state : 'CHECK_FAILED';
  console.error('CONTRACT_STOP ' + phase + ' ' + code);
  process.exitCode = 1;
} finally {
  await client.end();
}
