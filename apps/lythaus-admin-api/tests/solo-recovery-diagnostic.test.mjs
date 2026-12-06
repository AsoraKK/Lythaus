import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test, { mock } from 'node:test';
import * as jose from 'jose';
import { issuer, managedRole, uiAudience } from './fixtures/production-identity-pins.mjs';

let databaseFixture;
const transactionTrace = [];
class FixturePostgresClient {
  constructor(options) { assert.deepEqual(options, { host: 'a'.repeat(32) + '.workers.alt', port: 5432, user: 'fixture', password: 'synthetic', database: 'postgres', ssl: false, connectionTimeoutMillis: 3000, query_timeout: 5000 }); }
  on() {}
  removeListener() {}
  async connect() {}
  async end() {}
  async query(statement, values) {
    transactionTrace.push({ client: this, statement, values });
    if (statement === 'BEGIN READ ONLY') return { command: 'BEGIN' };
    if (statement === 'COMMIT') return { command: 'COMMIT' };
    if (statement === 'ROLLBACK') return { command: 'ROLLBACK' };
    if (statement === "SET LOCAL transaction_timeout = '8s'") return { command: 'SET' };
    if (statement === SUBJECT_DIAGNOSTIC_LOCK_SQL) return { rowCount: 1, rows: [{ acquired: true }] };
    if (statement === 'SET TRANSACTION READ ONLY') return { command: 'SET', rowCount: null, rows: [] };
    if (statement.startsWith('SELECT current_database()')) {
      return { rowCount: 1, rows: [databaseFixture.session] };
    }
    if (statement === SUBJECT_DIAGNOSTIC_SQL) {
      const rows = Array.isArray(databaseFixture.row) ? databaseFixture.row : databaseFixture.row ? [databaseFixture.row] : [];
      return { rowCount: rows.length, rows };
    }
    throw new Error('unexpected_sql');
  }
}
mock.module('pg', { cache: true, namedExports: { Client: FixturePostgresClient } });

const keys = await jose.generateKeyPair('RS256');
const wrong = await jose.generateKeyPair('RS256');
const jwks = jose.createLocalJWKSet({ keys: [{ ...await jose.exportJWK(keys.publicKey), kid: 'fixture' }] });
mock.module('jose', { cache: true, namedExports: { ...jose, createRemoteJWKSet: url => {
  assert.equal(url.href, issuer + '/cdn-cgi/access/certs');
  return jwks;
} } });
mock.method(globalThis, 'fetch', async () => { throw new Error('external_network_forbidden'); });

const { handleSubjectDiagnostic, SUBJECT_DIAGNOSTIC_PATH, SUBJECT_DIAGNOSTIC_SQL, SUBJECT_DIAGNOSTIC_SESSION_SQL, SUBJECT_DIAGNOSTIC_LOCK_SQL } = await import('../src/solo-recovery/subject-diagnostic.ts');
const { SUBJECT_DIAGNOSTIC_MAX_WINDOW_SECONDS, validateSubjectDiagnosticPolicy } = await import('../src/solo-recovery/diagnostic-policy.ts');
const { hmacLookup } = await import('../../../packages/security/src/index.ts');

const checksum = value => createHash('sha256').update(value).digest('hex');
function original(overrides = {}) {
  return { role: 'administrator', active: true, principal_status: 'locked', principal_deleted: false,
    binding_checksum: checksum(Buffer.from(hmacLookup('synthetic-subject-a', 'synthetic-key-only'), 'base64')),
    revoked: false, bootstrap_principal: true, ...overrides };
}
function fixture({ row = original(), session = {}, expectedBinding = 'DB_ADMIN_NEW_CORE_DIAGNOSTIC', takeLock = () => true } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const sourceCommit = 'a'.repeat(40);
  const origin = 'https://admin.lythaus.co';
  const role = managedRole;
  const policy = {
    origin,
    sourceSha: sourceCommit,
    accessIssuer: issuer,
    accessAudience: uiAudience,
    notBefore: now - 30,
    expiresAt: now + 270,
    databaseTarget: {
      branchId: 'xwkb9quljkzd', databaseName: 'postgres', originFingerprint: '30458dae9a257fc30c567ae95f44975fc766233fb11fc15d2542399bbdcd3558',
      roleFingerprint: checksum('lythaus-admin-diagnostic-role:v1:' + role),
    },
  };
  const env = {
    WORKER_VERSION: { id: '01900000-0000-7000-8000-000000000011', tag: sourceCommit },
    DB_ADMIN_NEW_CORE_DIAGNOSTIC: Object.create({ scheme: 'postgresql', host: 'a'.repeat(32) + '.workers.alt', port: 5432, database: 'postgres', user: 'fixture', password: 'synthetic', connect() {}, get connectionString() { throw new Error('unexpected_native_getter'); } }),
    ACCESS_SUBJECT_HMAC_KEY: 'synthetic-key-only',
    ADMIN_SUBJECT_DIAGNOSTIC_HUMAN_PIN: checksum(`lythaus:diagnostic-human:v1:${sourceCommit}:operator@example.invalid`),
    ACCESS_JWKS_URL: policy.accessIssuer + '/cdn-cgi/access/certs',
    ACCESS_TEAM_DOMAIN: new URL(issuer).host,
    ACCESS_AUDIENCES: uiAudience + ',fixture-api',
    EXPECTED_HOSTNAMES: 'admin.lythaus.co',
  };
  const subject = 'synthetic-subject-a';
  const email = 'operator@example.invalid';
  const sql = [];
  const dbSession = { database_name: 'postgres', current_user: role, session_user: role, transaction_read_only: 'on', branch_primary: true, ...session };
  const run = async (binding, work) => {
    assert.equal(binding, env[expectedBinding]);
    const client = { async query(statement, values) {
      sql.push({ statement, values });
      if (statement === SUBJECT_DIAGNOSTIC_LOCK_SQL) return { rowCount: 1, rows: [{ acquired: await takeLock() }] };
      if (statement === 'SET TRANSACTION READ ONLY') return { command: 'SET', rowCount: null, rows: [] };
      if (statement.startsWith('SELECT current_database()')) return { rowCount: 1, rows: [dbSession] };
      if (statement === SUBJECT_DIAGNOSTIC_SQL) return { rowCount: Array.isArray(row) ? row.length : row ? 1 : 0, rows: Array.isArray(row) ? row : row ? [row] : [] };
      throw new Error('unexpected_sql');
    } };
    return work(client);
  };
  const sign = (patch = {}, key = keys.privateKey) => new jose.SignJWT({
    iss: policy.accessIssuer, aud: [uiAudience], sub: subject, email, type: 'app', iat: now, nbf: now - 5, exp: now + 120, ...patch,
  }).setProtectedHeader({ alg: 'RS256', kid: 'fixture' }).sign(key);
  const request = async (patch = {}, { path = SUBJECT_DIAGNOSTIC_PATH, host = 'admin.lythaus.co', key = keys.privateKey, headers = {} } = {}) => new Request(
    origin.replace('admin.lythaus.co', host) + path,
    { method: 'GET', headers: { 'cf-access-jwt-assertion': await sign(patch, key), ...headers } },
  );
  return { policy, env, sql, run, request, sign, subject, email, get key() { return env.ACCESS_SUBJECT_HMAC_KEY; } };
}

test('compiled diagnostic policy is disabled by default', async () => {
  const f = fixture();
  Object.defineProperty(f.env, 'DB_ADMIN_NEW_CORE_DIAGNOSTIC', { get() { throw new Error('disabled_route_must_not_read_database_binding'); } });
  const response = await handleSubjectDiagnostic(await f.request(), f.env, { run: f.run });
  assert.equal(response.status, 404);
  assert.deepEqual(f.sql, []);
});

test('policy accepts at most five minutes', () => {
  const f = fixture();
  const bounded = validateSubjectDiagnosticPolicy({
    ...f.policy,
    expiresAt: f.policy.notBefore + SUBJECT_DIAGNOSTIC_MAX_WINDOW_SECONDS,
  });
  assert.equal(bounded.expiresAt - bounded.notBefore, 300);
  assert.throws(() => validateSubjectDiagnosticPolicy({
    ...f.policy,
    expiresAt: f.policy.notBefore + SUBJECT_DIAGNOSTIC_MAX_WINDOW_SECONDS + 1,
  }), /subject_diagnostic_policy_invalid/);
});

test('two overlapping requests only admit one membership lookup', async () => {
  const locked = Promise.withResolvers();
  const release = Promise.withResolvers();
  let busy = false;
  const f = fixture({ takeLock: async () => {
    if (busy) return false;
    busy = true;
    locked.resolve();
    await release.promise;
    return true;
  } });
  const policy = f.policy;
  const request = await f.request();
  const first = handleSubjectDiagnostic(request, f.env, { policy, run: f.run });
  await locked.promise;
  try {
    const second = await handleSubjectDiagnostic(request, f.env, { policy, run: f.run });
    assert.equal(second.status, 404);
  } finally { release.resolve(); }
  assert.equal((await first).status, 200);
  assert.ok(f.sql.every(entry => /^(?:SET TRANSACTION READ ONLY|SELECT)\b/.test(entry.statement)));
  assert.equal(f.sql.filter(entry => entry.statement === SUBJECT_DIAGNOSTIC_SQL).length, 1);
});

test('strict signed identity gets only a no-store read-only subject comparison', async () => {
  const f = fixture();
  const logSpies = ['debug', 'info', 'log', 'warn', 'error']
    .map(method => mock.method(console, method, () => undefined));
  const request = await f.request();
  const assertion = request.headers.get('cf-access-jwt-assertion');
  assert.ok(assertion);
  const response = await handleSubjectDiagnostic(request, f.env, { policy: f.policy, run: f.run });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('cache-control') ?? '', /no-store/);
  assert.equal(response.headers.get('access-control-allow-origin'), null);
  const body = await response.json();
  const { correlationId, ...evidence } = body;
  assert.match(correlationId, /^[0-9a-f-]{36}$/);
  assert.deepEqual(evidence, {
    status: 'verified', workerVersionId: f.env.WORKER_VERSION.id,
    sourceCommit: f.env.WORKER_VERSION.tag, databaseTargetMatchesPinnedMain: true,
    databaseTransactionReadOnly: true, subjectBindingMatches: true, activeMembershipMatches: true,
    intendedHumanVerified: true, membershipCount: 1, subjectBindingMatchCount: 1, originalBootstrapPrincipal: true,
    membershipIsAdministrator: true, membershipActive: true, membershipRevoked: false, principalLocked: true, principalDeleted: false,
  });
  assert.deepEqual(f.sql.map(entry => entry.statement), [
    'SET TRANSACTION READ ONLY',
    SUBJECT_DIAGNOSTIC_SESSION_SQL,
    SUBJECT_DIAGNOSTIC_LOCK_SQL,
    SUBJECT_DIAGNOSTIC_SQL,
  ]);
  assert.ok(f.sql.every(entry => /^(?:SET TRANSACTION READ ONLY|SELECT)\b/.test(entry.statement)));
  assert.deepEqual(f.sql.map(entry => entry.values), [undefined, [f.policy.databaseTarget.branchId], undefined, undefined]);
  const returned = JSON.stringify(body);
  assert.equal(returned.includes(assertion), false);
  assert.equal(returned.includes(f.email), false);
  assert.equal(returned.includes(f.subject), false);
  assert.equal(returned.includes(f.key), false);
  assert.equal(returned.includes(hmacLookup(f.subject, f.key)), false);
  assert.equal(returned.includes(original().binding_checksum), false);
  assert.equal(returned.includes(f.env.ADMIN_SUBJECT_DIAGNOSTIC_HUMAN_PIN), false);
  assert.ok(logSpies.every(spy => spy.mock.callCount() === 0));
});

test('default database runner uses one explicit read-only transaction with no writes', async () => {
  const f = fixture();
  databaseFixture = {
    row: original(),
    session: { database_name: 'postgres', current_user: managedRole, session_user: managedRole, transaction_read_only: 'on', branch_primary: true },
  };
  transactionTrace.length = 0;
  const response = await handleSubjectDiagnostic(await f.request(), f.env, { policy: f.policy });
  assert.equal(response.status, 200);
  assert.deepEqual(transactionTrace.map(item => item.statement), [
    'BEGIN READ ONLY', "SET LOCAL transaction_timeout = '8s'", 'SET TRANSACTION READ ONLY',
    SUBJECT_DIAGNOSTIC_SESSION_SQL,
    SUBJECT_DIAGNOSTIC_LOCK_SQL,
    SUBJECT_DIAGNOSTIC_SQL, 'COMMIT',
  ]);
  assert.equal(new Set(transactionTrace.map(item => item.client)).size, 1);
  assert.equal(transactionTrace.filter(item => item.statement === 'COMMIT').length, 1);
});

for (const [name, patch, key] of [
  ['missing subject', { sub: undefined }],
  ['empty subject', { sub: '' }],
  ['missing email', { email: undefined }],
  ['expired assertion', { exp: 1 }],
  ['assertion issued before the window', { iat: 1 }],
  ['assertion without issuance time', { iat: undefined }],
  ['future nbf', { nbf: 9999999999 }],
  ['wrong issuer', { iss: 'https://wrong.example.invalid' }],
  ['different signed human', { email: 'another@example.invalid' }],
  ['wrong audience', { aud: ['fixture-api'] }],
  ['multiple audiences', { aud: ['fixture-api', uiAudience] }],
  ['service token', { type: 'service', common_name: 'synthetic-service' }],
  ['wrong signature', {}, wrong.privateKey],
]) {
  test(`rejects ${name} before database access`, async () => {
    const f = fixture();
    const response = await handleSubjectDiagnostic(await f.request(patch, { key: key ?? keys.privateKey }), f.env,
      { policy: f.policy, run: f.run });
    assert.equal(response.status, 404);
    assert.deepEqual(f.sql, []);
  });
}

test('missing runtime HMAC key is rejected before database access', async () => {
  const f = fixture();
  f.env.ACCESS_SUBJECT_HMAC_KEY = undefined;
  const response = await handleSubjectDiagnostic(await f.request(), f.env, { policy: f.policy, run: f.run });
  assert.equal(response.status, 404);
  assert.deepEqual(f.sql, []);
});

test('changed subject reports the original membership state without sending identity to SQL', async () => {
  const f = fixture();
  const response = await handleSubjectDiagnostic(await f.request({ sub: 'changed-subject' }), f.env, { policy: f.policy, run: f.run });
  assert.equal(response.status, 403);
  const body = await response.json();
  assert.equal(body.status, 'unmatched');
  assert.equal(body.subjectBindingMatches, false);
  assert.equal(body.activeMembershipMatches, false);
  assert.equal(body.membershipCount, 1);
  assert.equal(body.subjectBindingMatchCount, 0);
  assert.equal(body.originalBootstrapPrincipal, true);
  assert.equal(body.principalLocked, true);
  assert.equal(JSON.stringify(body).includes(f.subject), false);
  assert.equal(JSON.stringify(body).includes(f.key), false);
});

test('inactive match is reported without changing the membership', async () => {
  const f = fixture({ row: original({ active: false, revoked: true }) });
  const response = await handleSubjectDiagnostic(await f.request(), f.env, { policy: f.policy, run: f.run });
  const body = await response.json();
  assert.equal(body.subjectBindingMatches, true);
  assert.equal(body.activeMembershipMatches, false);
  assert.equal(body.membershipRevoked, true);
  assert.ok(f.sql.every(entry => /^(?:SET TRANSACTION READ ONLY|SELECT)\b/.test(entry.statement)));
});

test('database session must confirm pinned database, role and read-only mode', async () => {
  for (const session of [
    { database_name: 'other' },
    { current_user: 'unrelated_role', session_user: 'unrelated_role' },
    { current_user: 'fixture_admin', session_user: 'fixture_admin', transaction_read_only: 'off' },
  ]) {
    const f = fixture({ session });
    const response = await handleSubjectDiagnostic(await f.request(), f.env, { policy: f.policy, run: f.run });
    assert.equal(response.status, 404);
    assert.ok(f.sql.every(entry => /^(?:SET TRANSACTION READ ONLY|SELECT)\b/.test(entry.statement)));
  }
});

test('duplicate subject matches and unexpected SQL fail closed', async () => {
  const f = fixture({ row: [
    { role: 'administrator', active: true, principal_status: 'locked', principal_deleted: false },
    { role: 'administrator', active: true, principal_status: 'locked', principal_deleted: false },
  ] });
  const response = await handleSubjectDiagnostic(await f.request(), f.env, { policy: f.policy, run: f.run });
  assert.equal(response.status, 404);
  assert.ok(f.sql.every(entry => /^(?:SET TRANSACTION READ ONLY|SELECT)\b/.test(entry.statement)));
});

test('signed new-core comparison reads only its dedicated native binding and pinned SQL session', async () => {
  const role = managedRole;
  const name = 'DB_ADMIN_NEW_CORE_DIAGNOSTIC';
  for (const [change, status] of [
    ['valid', 200], ['missing', 404], ['legacy', 404], ['host', 404], ['origin-digest', 404],
    ['branch', 404], ['session-role', 404], ['subject', 403], ['audience', 404],
  ]) {
    const f = fixture({ expectedBinding: name, session: { current_user: role,
      session_user: change === 'session-role' ? 'another' : role, branch_primary: change !== 'branch' } });
    f.policy.origin = 'https://admin.lythaus.co';
    f.policy.databaseTarget = { branchId: 'xwkb9quljkzd', databaseName: 'postgres',
      originFingerprint: change === 'origin-digest' ? '0'.repeat(64) : '30458dae9a257fc30c567ae95f44975fc766233fb11fc15d2542399bbdcd3558',
      roleFingerprint: checksum('lythaus-admin-diagnostic-role:v1:' + role) };
    f.env.EXPECTED_HOSTNAMES = 'admin.lythaus.co';
    let ordinaryReads = 0;
    Object.defineProperty(f.env, 'DB_ADMIN_FRESH', { get() { ordinaryReads++; throw new Error('unexpected ordinary binding'); } });
    if (change === 'missing') delete f.env[name];
    else if (change === 'legacy') f.env[name] = { connectionString: 'postgresql://proxy@hyperdrive.local/postgres?sslmode=disable' };
    else if (change !== 'missing') f.env[name] = Object.create({
      scheme: 'postgresql', host: change === 'host' ? 'wrong.invalid' : 'a'.repeat(32) + '.workers.alt',
      port: 5432, database: 'postgres', user: 'fixture', password: 'synthetic', connect() {},
      get connectionString() { throw new Error('native binding getter'); },
    });
    const claims = change === 'subject' ? { sub: 'another-subject' } : change === 'audience' ? { aud: ['fixture-api'] } : {};
    const response = await handleSubjectDiagnostic(await f.request(claims, { host: 'admin.lythaus.co' }), f.env,
      { policy: f.policy, run: f.run });
    assert.equal(response.status, status, change);
    assert.equal(ordinaryReads, 0, change);
    if (status === 200 || status === 403) {
      const body = await response.json();
      assert.equal(body.activeMembershipMatches, change === 'valid');
      assert.deepEqual(f.sql[1].values, ['xwkb9quljkzd']);
    } else assert.ok(f.sql.every(query => query.statement !== SUBJECT_DIAGNOSTIC_SQL), change);
  }
});

test('key drift and a deleted membership stay distinct from a successful match', async () => {
  const f = fixture();
  f.env.ACCESS_SUBJECT_HMAC_KEY = 'another-synthetic-key';
  const changed = await (await handleSubjectDiagnostic(await f.request(), f.env, { policy: f.policy, run: f.run })).json();
  assert.equal(changed.subjectBindingMatchCount, 0);
  assert.equal(changed.membershipCount, 1);
  const empty = fixture({ row: null });
  const missing = await (await handleSubjectDiagnostic(await empty.request(), empty.env, { policy: empty.policy, run: empty.run })).json();
  assert.equal(missing.subjectBindingMatchCount, 0);
  assert.equal(missing.membershipCount, 0);
});

test('wrong policy target or window never touches either database binding', async () => {
  for (const change of ['branch', 'origin', 'expired', 'source', 'human', 'issuer', 'audience']) {
    const f = fixture();
    if (change === 'branch') f.policy.databaseTarget.branchId = 'otherbranch';
    if (change === 'origin') f.policy.origin = 'https://other.example.invalid';
    if (change === 'expired') f.policy.expiresAt = f.policy.notBefore + 1;
    if (change === 'source') f.env.WORKER_VERSION.tag = 'b'.repeat(40);
    if (change === 'human') f.env.ADMIN_SUBJECT_DIAGNOSTIC_HUMAN_PIN = '0'.repeat(64);
    if (change === 'issuer') {
      f.env.ACCESS_TEAM_DOMAIN = 'other.cloudflareaccess.com';
      f.policy.accessIssuer = 'https://' + f.env.ACCESS_TEAM_DOMAIN;
      f.env.ACCESS_JWKS_URL = f.policy.accessIssuer + '/cdn-cgi/access/certs';
    }
    if (change === 'audience') {
      f.policy.accessAudience = 'alternative-ui';
      f.env.ACCESS_AUDIENCES = 'alternative-ui';
    }
    let reads = 0;
    for (const name of ['DB_ADMIN_FRESH', 'DB_ADMIN_NEW_CORE_DIAGNOSTIC']) {
      Object.defineProperty(f.env, name, { get() { reads++; throw new Error('unexpected_binding'); } });
    }
    const result = await handleSubjectDiagnostic(await f.request(), f.env, { policy: f.policy, run: f.run });
    assert.equal(result.status, 404, change);
    assert.equal(reads, 0, change);
  }
});

test('a matching policy fingerprint cannot substitute another managed login', async () => {
  const other = 'pscale_api_123456abcdef';
  const f = fixture({ session: { current_user: other, session_user: other } });
  f.policy.databaseTarget.roleFingerprint = checksum('lythaus-admin-diagnostic-role:v1:' + other);
  const response = await handleSubjectDiagnostic(await f.request(), f.env, { policy: f.policy, run: f.run });
  assert.equal(response.status, 404);
  assert.ok(f.sql.every(query => query.statement !== SUBJECT_DIAGNOSTIC_SQL));
});

test('the default native runner rolls back an unverified primary before it can read membership', async () => {
  const f = fixture();
  databaseFixture = { row: original(), session: { database_name: 'postgres', current_user: managedRole,
    session_user: managedRole, transaction_read_only: 'on', branch_primary: false } };
  transactionTrace.length = 0;
  const result = await handleSubjectDiagnostic(await f.request(), f.env, { policy: f.policy });
  assert.equal(result.status, 404);
  assert.deepEqual(transactionTrace.map(item => item.statement),
    ['BEGIN READ ONLY', "SET LOCAL transaction_timeout = '8s'", 'SET TRANSACTION READ ONLY', SUBJECT_DIAGNOSTIC_SESSION_SQL, 'ROLLBACK']);
});

test('missing assertion and insufficient remaining time stop before SQL', async () => {
  const f = fixture();
  const request = await f.request();
  request.headers.delete('cf-access-jwt-assertion');
  assert.equal((await handleSubjectDiagnostic(request, f.env, { policy: f.policy, run: f.run })).status, 404);
  const late = { ...f.policy, expiresAt: Math.floor(Date.now() / 1000) + 10 };
  assert.equal((await handleSubjectDiagnostic(await f.request(), f.env, { policy: late, run: f.run })).status, 404);
  assert.equal(f.sql.length, 0);
});
