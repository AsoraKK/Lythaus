import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildSchemaFingerprint,
  classifyDatabaseIdentityError,
  classifyRole,
  databaseExpectationsFromEnv,
  isDatabaseIdentityReady,
} from '../../packages/db/src/identity.ts';
import { approvedPost0016Expectation, canonicalPost0016SchemaContract, canonicalReleaseSchemaContract, approvedReleaseExpectation, REQUIRED_RELEASE_SCHEMA_VERSION } from '../ci/product-integrity-schema-contract.mjs';

test('New-Core adds the reviewed views to the intact complete migration prefix', async () => {
  const canonical = canonicalReleaseSchemaContract();
  assert.equal(REQUIRED_RELEASE_SCHEMA_VERSION, '0021_media_quarantine_cleanup.sql');
  assert.equal(canonical.migrations.at(-1).version, REQUIRED_RELEASE_SCHEMA_VERSION);
  assert.equal(canonical.relationCount, canonical.relations.length);
  assert.equal(await buildSchemaFingerprint(canonical.relations, canonical.migrations), canonical.fingerprint);
  const destination = approvedReleaseExpectation();
  assert.equal(canonical.relationCount, 103);
  assert.equal(destination.relationCount, 109);
  assert.deepEqual(destination.canonical.migrations, canonical.migrations);
  assert.deepEqual(destination.canonical.relations.filter(row => !row.table_name.startsWith('acceptance_')), canonical.relations);
  assert.equal(await buildSchemaFingerprint(destination.canonical.relations, canonical.migrations), destination.fingerprint);
  assert.equal(destination.fingerprint, '4f715ee14f3335a1da14993fc1facdff0f63216e7900e0c37ecdee09a91f3607');
  assert.equal(approvedReleaseExpectation(destination.fingerprint, '109').fingerprint, destination.fingerprint);
  assert.throws(() => approvedReleaseExpectation(canonical.fingerprint, '103'), /approved migration contract/);
  assert.throws(() => approvedReleaseExpectation(canonical.fingerprint, '109'), /approved migration contract/);
  assert.throws(() => approvedReleaseExpectation(destination.fingerprint, '103'), /approved migration contract/);
  assert.throws(() => approvedReleaseExpectation('0'.repeat(64)), /approved migration contract/);
  assert.throws(() => approvedReleaseExpectation('', '97'), /approved migration contract/);
});

test('database identity classification rejects privileged or non-login roles', () => {
  assert.equal(classifyRole({ rolsuper: false, rolcanlogin: true, rolbypassrls: false }), 'login_non_superuser');
  assert.equal(classifyRole({ rolsuper: true, rolcanlogin: true, rolbypassrls: false }), 'superuser');
  assert.equal(classifyRole({ rolsuper: false, rolcanlogin: false, rolbypassrls: false }), 'no_login');
  assert.equal(classifyRole({ rolsuper: false, rolcanlogin: true, rolbypassrls: true }), 'bypass_rls');
});

test('database identity fingerprint is deterministic and includes migrations', async () => {
  const fingerprint = await buildSchemaFingerprint(
    [
      { table_type: 'VIEW', table_schema: 'media', table_name: 'storage_ledgers' },
      { table_type: 'BASE TABLE', table_schema: 'identity', table_name: 'users' },
    ],
    [{ version: '0008_legacy_relink_status.sql', checksum: 'checksum' }],
  );
  const repeat = await buildSchemaFingerprint(
    [
      { table_type: 'BASE TABLE', table_schema: 'identity', table_name: 'users' },
      { table_type: 'VIEW', table_schema: 'media', table_name: 'storage_ledgers' },
    ],
    [{ version: '0008_legacy_relink_status.sql', checksum: 'checksum' }],
  );
  assert.equal(fingerprint, repeat);
  assert.notEqual(fingerprint, await buildSchemaFingerprint(
    [
      { table_type: 'BASE TABLE', table_schema: 'identity', table_name: 'users' },
      { table_type: 'VIEW', table_schema: 'media', table_name: 'storage_ledgers' },
    ],
    [],
  ));
});

test('canonical post-0016 identity matches the Worker runtime fingerprint algorithm', async () => {
  const canonical = canonicalPost0016SchemaContract();
  assert.equal(canonical.relationCount, 97);
  assert.match(canonical.fingerprint, /^[0-9a-f]{64}$/);
  assert.equal(await buildSchemaFingerprint(canonical.relations, canonical.migrations), canonical.fingerprint);
  assert.deepEqual(approvedPost0016Expectation('', ''), {
    fingerprint: canonical.fingerprint,
    relationCount: canonical.relationCount,
    canonical,
  });
  assert.throws(
    () => approvedPost0016Expectation('86ff272e09dbd195f18d262c354449ececdb907663615786c90a0d630b8f8625', '97'),
    /does not match the canonical migration contract/,
  );
});

test('database identity readiness requires every structural gate', () => {
  const expected = databaseExpectationsFromEnv({
    EXPECTED_DATABASE_TARGET: 'main',
    EXPECTED_DATABASE_SCHEMA_FINGERPRINT: 'fingerprint',
    EXPECTED_DATABASE_RELATION_COUNT: '82',
    EXPECTED_DATABASE_SCHEMA_VERSION: '0009_cost_budget_enforcement.sql',
    EXPECTED_DATABASE_ROLE_CLASS: 'login_non_superuser',
    EXPECTED_DATABASE_BUDGET_LEDGER_APPLIED: 'true',
  });
  assert.equal(isDatabaseIdentityReady({
    databaseEnvironment: 'main',
    branchFingerprint: 'unknown',
    schemaFingerprint: 'fingerprint',
    relationCount: 82,
    identityContactEmails: true,
    budgetLedgerApplied: true,
    schemaVersion: '0009_cost_budget_enforcement.sql',
    roleClass: 'login_non_superuser',
    transactionSucceeded: true,
  }, expected), true);
  assert.equal(isDatabaseIdentityReady({
    databaseEnvironment: 'unknown',
    branchFingerprint: 'unknown',
    schemaFingerprint: 'fingerprint',
    relationCount: 82,
    identityContactEmails: true,
    budgetLedgerApplied: true,
    schemaVersion: '0009_cost_budget_enforcement.sql',
    roleClass: 'login_non_superuser',
    transactionSucceeded: true,
  }, expected), false);
});

test('database identity errors expose only an allowlisted diagnostic code', () => {
  assert.equal(classifyDatabaseIdentityError({ code: '42501' }), 'insufficient_privilege');
  assert.equal(classifyDatabaseIdentityError({ code: '42P01' }), 'undefined_table');
  assert.equal(classifyDatabaseIdentityError({ code: '08006' }), 'connection_failure');
  assert.equal(classifyDatabaseIdentityError(new Error('secret database detail')), 'database_identity_query_failed');
});

test('database identity relation inventory is not privilege-filtered', async () => {
  const source = await (await import('node:fs/promises')).readFile('packages/db/src/identity.ts', 'utf8');
  assert.match(source, /FROM pg_catalog\.pg_class c/);
  assert.match(source, /JOIN pg_catalog\.pg_namespace n/);
  assert.match(source, /c\.relkind IN \('r', 'p', 'v'\)/);
  assert.match(source, /n\.nspname IN \('identity', 'content', 'social', 'feed', 'moderation', 'privacy'/);
  assert.doesNotMatch(source, /FROM information_schema\.tables/);
});
