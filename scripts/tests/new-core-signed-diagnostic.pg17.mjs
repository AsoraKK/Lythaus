import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { mock } from 'node:test';
import * as jose from 'jose';
import pg from 'pg';
import { hmacLookup } from '../../packages/security/src/index.ts';
import { issuer, managedRole as login, uiAudience } from '../../apps/lythaus-admin-api/tests/fixtures/production-identity-pins.mjs';

// Two private test seams: a loopback socket and a local RSA key set.
// The candidate entry point, middleware boundary, verifier and SQL run unchanged.
const bin = process.env.PG_STAGE2_BIN;
assert.ok(bin && path.isAbsolute(bin));
const exec = (cmd, args, stdio = 'pipe') => execFileSync(path.join(bin, cmd), args,
  { encoding: 'utf8', stdio, timeout: 30000, windowsHide: true });
assert.match(exec('postgres', ['--version']), /PostgreSQL\) 17\./);
const reservation = net.createServer();
await new Promise((resolve, reject) => reservation.once('error', reject).listen(0, '127.0.0.1', resolve));
const port = reservation.address().port;
await new Promise(resolve => reservation.close(resolve));
const local = { host: '127.0.0.1', port, database: 'postgres' };
const subject = 'synthetic-owner';
const email = 'fixture@example.invalid';
const sourceSha = '1'.repeat(40);
const sha = s => createHash('sha256').update(s).digest('hex');
const accessKey = randomBytes(32).toString('hex');
const nativeHost = 'a'.repeat(32) + '.workers.alt';
const requests = [];
let db = 'postgres';
let originFault;
class LocalTransport extends pg.Client {
  constructor(config) {
    assert.equal(config.host, nativeHost);
    assert.equal(config.user, 'synthetic-proxy');
    const activityFixture = config.database === 'lythaus_diag_1243_fixture';
    super({ ...config, ...local, ...(originFault ? {port: originFault.port} : {}),
      database: activityFixture ? config.database : db,
      user: activityFixture ? 'fixture_1243_reader' : login });
    this.originFault = originFault;
    this.trace = [];
    requests.push(this.trace);
  }
  query(sql, ...args) {
    this.trace.push(sql);
    return super.query(this.originFault ? this.originFault.onQuery(sql) : sql, ...args);
  }
}
mock.module('pg', { namedExports: { Client: LocalTransport, DatabaseError: pg.DatabaseError } });
const keys = await jose.generateKeyPair('RS256');
const keySet = jose.createLocalJWKSet({ keys: [{ ...await jose.exportJWK(keys.publicKey), kid: 'fixture' }] });
mock.module('jose', { namedExports: { ...jose, createRemoteJWKSet(url) {
  assert.equal(url.href, issuer + '/cdn-cgi/access/certs');
  return keySet;
} } });
const now = Math.floor(Date.now() / 1000);
const policy = { origin: 'https://admin.lythaus.co', sourceSha, accessIssuer: issuer, accessAudience: uiAudience,
  notBefore: now - 1, expiresAt: now + 299, databaseTarget: { branchId: 'xwkb9quljkzd', databaseName: 'postgres',
    originFingerprint: '30458dae9a257fc30c567ae95f44975fc766233fb11fc15d2542399bbdcd3558',
    roleFingerprint: sha('lythaus-admin-diagnostic-role:v1:' + login) } };
mock.module('../../apps/lythaus-admin-api/src/solo-recovery/diagnostic-policy.generated.ts',
  { namedExports: { COMPILED_SUBJECT_DIAGNOSTIC_POLICY: policy } });
const { default: worker } = await import('../../apps/lythaus-admin-api/src/production-identity-diagnostic.ts');
const { SUBJECT_DIAGNOSTIC_LOCK_SQL, SUBJECT_DIAGNOSTIC_SESSION_SQL, SUBJECT_DIAGNOSTIC_SQL, SIGNED_MEMBERSHIP_SQL } =
  await import('../../apps/lythaus-admin-api/src/solo-recovery/subject-diagnostic.ts');
const native = Object.create({ connect() {}, scheme: 'postgresql', host: nativeHost, port: 5432,
  user: 'synthetic-proxy', password: 'synthetic', database: 'postgres' });
const unexpected = [];
const env = new Proxy({ DB_ADMIN_NEW_CORE_DIAGNOSTIC: native, ACCESS_SUBJECT_HMAC_KEY: accessKey,
  ADMIN_SUBJECT_DIAGNOSTIC_HUMAN_PIN: sha(`lythaus:diagnostic-human:v1:${sourceSha}:${email}`),
  WORKER_VERSION: { id: '01900000-0000-7000-8000-000000000011', tag: sourceSha },
  EXPECTED_HOSTNAMES: 'admin.lythaus.co', ACCESS_TEAM_DOMAIN: new URL(issuer).hostname,
  ACCESS_JWKS_URL: issuer + '/cdn-cgi/access/certs', ACCESS_AUDIENCES: uiAudience + ',fixture-machine' },
{ get(target, key) {
  if (!Object.hasOwn(target, key)) { unexpected.push(key); throw Error('unexpected_binding'); }
  return target[key];
} });
async function request(sub, pathname = '/api/admin/recovery/subject-diagnostic', signal) {
  const headers = {};
  if (sub) headers['cf-access-jwt-assertion'] = await new jose.SignJWT({ sub, email, type: 'app' })
    .setProtectedHeader({ alg: 'RS256', kid: 'fixture' }).setIssuer(issuer).setAudience(uiAudience)
    .setIssuedAt().setExpirationTime(now + 295).sign(keys.privateKey);
  return worker.fetch(new Request(policy.origin + pathname, { headers, signal }), env);
}
const tmp = mkdtempSync(path.join(os.tmpdir(), 'lythaus-identity-pg17-'));
const data = path.join(tmp, 'data');
const root = new pg.Client({ ...local, user: 'fixture_owner' });
let running = false;
try {
  exec('initdb', ['-D', data, '-U', 'fixture_owner', '-A', 'trust', '--no-locale', '--encoding=UTF8']);
  exec('pg_ctl', ['-D', data, '-l', path.join(tmp, 'server.log'), '-w', '-o',
    '-h 127.0.0.1 -p ' + port + ' -c cluster_name=xwkb9quljkzd -c max_connections=25 -c superuser_reserved_connections=3 -c reserved_connections=0 -c log_min_messages=panic -c log_min_error_statement=panic', 'start'], 'ignore');
  running = true;
  await root.connect();
  await root.query(`CREATE ROLE ${login} LOGIN;
    CREATE SCHEMA identity; CREATE SCHEMA system;
    CREATE TABLE identity.users(id integer PRIMARY KEY, status text, deleted_at timestamptz);
    CREATE TABLE identity.admin_memberships(user_id integer, role text, active boolean, revoked_at timestamptz, access_subject_hmac bytea);
    CREATE TABLE system.audit_events(actor_id integer, action text, target_type text, target_id integer);
    GRANT USAGE ON SCHEMA identity, system TO ${login};
    GRANT SELECT ON identity.users, identity.admin_memberships, system.audit_events TO ${login};
    INSERT INTO identity.users VALUES(1,'locked',NULL);
    INSERT INTO system.audit_events VALUES(1,'identity.first_admin_bootstrapped','admin_membership',1)`);
  await root.query("INSERT INTO identity.admin_memberships VALUES(1,'administrator',true,NULL,$1)",
    [Buffer.from(hmacLookup(subject, accessKey), 'base64')]);
  const trace = [SIGNED_MEMBERSHIP_SQL];
  let bindingReads = 0;
  Object.defineProperty(env, 'DB_ADMIN_NEW_CORE_DIAGNOSTIC', {
    configurable: true,
    get() { return ++bindingReads === 1 ? native : { connectionString: 'invalid:second-target' }; },
  });
  const first = await request(subject);
  assert.equal(first.status, 200);
  const result = await first.json();
  assert.equal(result.status, 'verified');
  assert.ok(result.originalBootstrapPrincipal && result.activeMembershipMatches && result.databaseTransactionReadOnly);
  assert.deepEqual(requests.splice(0), [trace]);
  assert.equal(bindingReads, 1);
  Object.defineProperty(env, 'DB_ADMIN_NEW_CORE_DIAGNOSTIC', { configurable: true, value: native });
  assert.equal((await request()).status, 404);
  assert.equal((await request(subject, '/api/admin/moderation/cases')).status, 404);
  assert.equal(requests.length, 0);
  assert.equal((await request('signed-nonmember')).status, 403);
  assert.deepEqual(requests.splice(0), [trace]);
  await root.query('BEGIN');
  try {
    assert.equal((await root.query(SUBJECT_DIAGNOSTIC_LOCK_SQL)).rows[0].acquired, true);
    assert.equal((await request(subject)).status, 404);
    assert.deepEqual(requests.splice(0), [trace]);
    const reader = new pg.Client({...local,user:login});
    await reader.connect();
    try {
      await reader.query('BEGIN READ ONLY');
      const statement = SIGNED_MEMBERSHIP_SQL.slice(SIGNED_MEMBERSHIP_SQL.indexOf('WITH observed'));
      const {rows} = await reader.query('EXPLAIN (ANALYZE, FORMAT JSON) ' + statement);
      const scans = [];
      function visit(plan) {
        if (plan['Relation Name'] === 'admin_memberships') scans.push(plan['Actual Loops']);
        for (const child of plan.Plans ?? []) visit(child);
      }
      visit(rows[0]['QUERY PLAN'][0].Plan);
      assert.ok(scans.length > 0 && scans.every(count => count === 0), 'denied admission scanned membership');
    } finally { await reader.end(); }
  } finally { await root.query('ROLLBACK'); }
  db = 'template1';
  assert.equal((await request(subject)).status, 404);
  assert.deepEqual(requests.splice(0), [trace]);
  db = 'postgres';
  // Even an available ordinary binding must not be substituted for the missing diagnostic binding.
  Object.defineProperty(env, 'DB_ADMIN_FRESH', { get() { unexpected.push('DB_ADMIN_FRESH'); return native; } });
  delete env.DB_ADMIN_NEW_CORE_DIAGNOSTIC;
  assert.equal((await request(subject)).status, 404);
  assert.deepEqual(unexpected, ['DB_ADMIN_NEW_CORE_DIAGNOSTIC']);
  assert.equal(requests.length, 0);
  console.log('PASS signed owner, missing assertion, signed nonmember, wrong database, binding isolation, concurrent exclusion and exact single-session read-only SQL');
  if (process.argv.includes('--bounded-window')) {
    const { rehearseBoundedWindow } = await import('./fixtures/admin-window/bounded-postgres.mjs');
    await rehearseBoundedWindow({ Client: pg.Client, local, login, root, sessionSql: SUBJECT_DIAGNOSTIC_SESSION_SQL,
      lockSql: SUBJECT_DIAGNOSTIC_LOCK_SQL, memberSql: SUBJECT_DIAGNOSTIC_SQL });
    await root.query('CREATE ROLE fixture_1243_reader LOGIN');
    await root.query('CREATE DATABASE lythaus_diag_1243_fixture');
    const { default: activity } = await import('./fixtures/admin-window/pool-target.mjs');
    const activityEnv = { RUN_ID:'fixture-1243-1-1', START:now - 1, END:now + 299,
      WORKER_VERSION:{ id:'fixture' }, FIXTURE_POOL:native };
    const health = new Request('https://fixture.internal/health');
    assert.equal((await activity.fetch(health, activityEnv)).status, 503);
    assert.equal(requests.length, 0);
    activityEnv.FIXTURE_POOL = Object.assign(Object.create(native), {database:'lythaus_diag_1243_fixture'});
    assert.equal((await activity.fetch(health, activityEnv)).status, 200);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].length, 1);
    assert.match(requests[0][0], /^SET TRANSACTION READ ONLY;/);
    console.log('PASS private hosted pool activity fixture through disposable PostgreSQL role, database and transaction');
    const { rehearseOriginDeadlines } = await import('./fixtures/admin-window/origin-deadlines.mjs');
    await rehearseOriginDeadlines({ root, local, activity, binding: activityEnv.FIXTURE_POOL,
      setFault(fault) { originFault = fault; },
    });
    Object.defineProperty(env, 'DB_ADMIN_NEW_CORE_DIAGNOSTIC', { configurable:true, value:native });
    await rehearseOriginDeadlines({ root, local, role:login, signedRequest:signal => request(subject, undefined, signal),
      setFault(fault) { originFault = fault; },
    });
  }
} finally {
  await root.end().catch(() => {});
  if (running) exec('pg_ctl', ['-D', data, '-m', 'fast', '-w', 'stop']);
  const resolved = realpathSync(tmp);
  assert.equal(path.dirname(resolved), realpathSync(os.tmpdir()));
  assert.ok(path.basename(resolved).startsWith('lythaus-identity-pg17-'));
  rmSync(resolved, { recursive: true, force: true });
}
