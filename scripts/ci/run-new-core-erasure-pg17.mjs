import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import pg from 'pg';
import { loadApprovedMigrations } from './planetscale-migration-manifest.mjs';
import { deletesMatchReviewedGroup } from './new-core-service-hyperdrive-permissions.mjs';

// Sorted "kind object privilege" entries from protected run 47844505529, job 146716686316.
const reviewed = {
  lythaus_runtime: [228, 'ed8dafb2d8d1e852605f9f87880c11753f4213db4eb987c021786c1bf016fa46'],
  lythaus_jobs: [190, '49123eda970a8283d0e244739eeba07348456e3d65e4ba0216f03e59d21cc01d'],
  lythaus_privacy: [140, '3606c6f34e5c9552f7517b7b08f2440b487290a2909be2c67272d4fcf806d632'],
};
const unmatched = {
  lythaus_runtime: ['feed.feed_events', 'feed.notification_devices', 'feed.notification_preferences',
    'feed.notifications', 'feed.user_inbox', 'social.profiles', 'system.idempotency_keys'],
  lythaus_jobs: ['system.outbox_events'],
  lythaus_privacy: [],
};
const database = 'lythaus_auth_test_erasure';
const marker = 'disposable-erasure';
const fourPoolOnly = process.argv.includes('--four-pool');
const coordinatorOnly = process.argv.includes('--serving-coordinator');
const coordinatorV3 = process.argv.includes('--coordinator-v3');
const servingRuntimeGets = process.argv.includes('--serving-runtime-gets');
const physicalOnly = process.argv.includes('--physical-service-only');
const read = path => readFileSync(path, 'utf8');
const readSql = file => read('database/planetscale/' + file);
const pins = JSON.parse(readSql('verification/new-core-production-service-memberships.json'));
const observation = readSql('verification/new-core-service-login-permissions.sql');
const groupNames = Object.keys(reviewed);
const secret = () => randomBytes(32).toString('hex');

async function freePort() {
  const server = createServer();
  await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok));
  const { port } = server.address();
  await new Promise(ok => server.close(ok));
  return port;
}

// Each pass starts its own new server. This runner accepts no external database URL.
async function disposableServer(password, work) {
  const bin = process.env.ERASURE_PG_BIN;
  if (!bin) {
    const id = execFileSync('docker', ['run', '--detach', '--rm', '--pull=never',
      '--publish', '127.0.0.1::5432', '--env', 'POSTGRES_PASSWORD', 'postgres:17',
      '-c', 'cluster_name=' + marker, '-c', 'log_min_error_statement=panic'],
    { env: { ...process.env, POSTGRES_PASSWORD: password }, encoding: 'utf8' }).trim();
    assert.match(id, /^[a-f0-9]{64}$/);
    try {
      const endpoint = execFileSync('docker', ['port', id, '5432/tcp'], { encoding: 'utf8' }).trim();
      const [, port] = /^127\.0\.0\.1:(\d+)$/.exec(endpoint) ?? [];
      assert.ok(port, 'expected a loopback-only disposable container');
      await work(Number(port), id);
    } finally {
      execFileSync('docker', ['stop', id], { stdio: 'ignore' });
    }
    return;
  }
  const tool = (name, args) => execFileSync(join(bin, name), args, { windowsHide: true, stdio: 'ignore' });
  const directory = mkdtempSync(join(tmpdir(), 'lythaus-erasure-pg17-'));
  const data = join(directory, 'data');
  const passwordFile = join(directory, 'init-password');
  try {
    writeFileSync(passwordFile, password + '\n', { mode: 0o600, flag: 'wx' });
    try {
      tool('initdb', ['-D', data, '-U', 'postgres', '--pwfile=' + passwordFile,
        '--encoding=UTF8', '--locale=C', '--auth=scram-sha-256', '--no-sync']);
    } finally { unlinkSync(passwordFile); }
    const port = await freePort();
    tool('pg_ctl', ['-D', data, '-l', join(directory, 'server.log'), '-o',
      '-h 127.0.0.1 -p ' + port + ' -c cluster_name=' + marker + ' -c log_min_error_statement=panic', '-w', 'start']);
    await work(port);
  } finally {
    if (existsSync(join(data, 'postmaster.pid'))) tool('pg_ctl', ['-D', data, '-m', 'fast', '-w', 'stop']);
    assert.equal(dirname(directory), resolve(tmpdir()));
    assert.match(basename(directory), /^lythaus-erasure-pg17-[A-Za-z0-9]+$/);
    rmSync(directory, { recursive: true });
  }
}
async function connect(config) {
  const client = new pg.Client({ ...config, connectionTimeoutMillis: 2000, ssl: false });
  await client.connect();
  return client;
}
async function grantEntries(config, group, login) {
  const client = await connect({ ...config, ...login });
  try {
    await client.query('BEGIN READ ONLY; SET LOCAL search_path=pg_catalog');
    const { rows: [session] } = await client.query(
      "SELECT current_user = $1 AND session_user = $1 AND pg_has_role(current_user,$2,'USAGE') AND NOT pg_has_role(current_user,$2,'SET') AS ok",
      [login.user, group]);
    assert.equal(session.ok, true);
    const result = await client.query(observation, [group]);
    const grants = result.rows.filter(row => row.category === 'reviewed grant');
    assert.ok(deletesMatchReviewedGroup(result.rows),group + ' effective deletes must equal its fingerprinted table grants');
    assert.ok(grants.every(row => row.actual === true), group + ' must have each recorded privilege');
    assert.ok(result.rows.filter(row => row.category === 'protected data').every(row => row.actual === row.expected));
    return grants.map(row => [row.kind, row.object, row.privilege].join(' ')).sort();
  } finally { await client.end(); }
}
async function rehearsal(port, password, reduced, containerId) {
  const config = { host: '127.0.0.1', port, user: 'postgres', password, database: 'postgres' };
  let root;
  for (let attempt = 0; ; attempt++) {
    try { root = await connect(config); break; } catch (error) {
      if (attempt === 40) throw error;
      await delay(250);
    }
  }
  const logins = {};
  try {
    const { rows: [cluster] } = await root.query("SELECT current_setting('cluster_name') AS name, current_setting('server_version_num')::int/10000 AS major, NOT EXISTS (SELECT FROM pg_roles WHERE rolname='lythaus_runtime') AS fresh");
    assert.deepEqual(cluster, { name: marker, major: 17, fresh: true });
    await root.query('CREATE DATABASE ' + database);
    await root.end();
    config.database = database;
    root = await connect(config);
    for (const group of [...groupNames, 'lythaus_admin', 'lythaus_migrations']) {
      await root.query('CREATE ROLE ' + group + ' NOLOGIN NOINHERIT');
    }
    for (const {group, roleId} of pins) {
      assert.ok(groupNames.includes(group));
      assert.match(roleId, /^[a-z0-9]{12}$/);
      const login = { user: 'pscale_api_' + roleId, password: secret() };
      logins[group] = login;
      await root.query("CREATE ROLE " + login.user + " LOGIN NOINHERIT PASSWORD '" + login.password + "'");
      await root.query('GRANT ' + group + ' TO ' + login.user + ' WITH INHERIT TRUE, SET FALSE, ADMIN FALSE');
    }
    for (const migration of loadApprovedMigrations({committedOnly:true}).migrations) {
      await root.query(migration.contents.toString('utf8'));
    }
    await root.query(readSql('grants/roles.sql'));
    const before = {};
    for (const group of groupNames) {
      await root.query('REVOKE CONNECT ON DATABASE postgres FROM ' + group);
      before[group] = await grantEntries(config, group, logins[group]);
      const digest = createHash('sha256').update(before[group].join('\n')).digest('hex');
      assert.deepEqual([before[group].length, digest], reviewed[group]);
    }
    console.log('Matched all 558 service grants recorded in protected run 47844505529');
    const coordinatorPassword = secret();
    const adminPassword = secret();
    const env = { ...process.env, PLANETSCALE_PG17_TEST_DATABASE_URL: 'postgresql://postgres:' + password + '@127.0.0.1:' + port + '/' + database,
      ERASURE_COORDINATOR_TEST_URL: 'postgresql://fixture_recovery:' + coordinatorPassword + '@127.0.0.1:' + port + '/' + database,
      ERASURE_ADMIN_TEST_URL: 'postgresql://fixture_admin:' + adminPassword + '@127.0.0.1:' + port + '/' + database,
      ERASURE_FIXTURE_LOGINS: JSON.stringify(logins), ERASURE_PG_CONTAINER: containerId ?? '' };
    const test = (...args) => execFileSync(process.execPath,
      ['--experimental-strip-types', '--experimental-test-module-mocks', '--test', ...args],
      { env, stdio: 'inherit', windowsHide: true });
    if (servingRuntimeGets) {
      const dir = process.env.SERVING_PUBLIC_WORKTREE;
      assert.ok(dir, 'expected the serving Public checkout');
      assert.equal(execFileSync('git',['-C',dir,'rev-parse','HEAD'],{encoding:'utf8'}).trim(),'2961ad91f9ad62ff3276f87195b0a7a821b559e1');
      execFileSync('git',['-C',dir,'diff','--quiet','HEAD','--','apps/lythaus-public-api/src','apps/lythaus-public-api/wrangler.jsonc','packages','package-lock.json']);
      env.RUNTIME_GET_SOURCE=dir;
      test('scripts/tests/new-core-existing-read-routes.pg17.mjs');
      return;
    }
    if (physicalOnly) {
      test('scripts/tests/new-core-native-service-paths.pg17.mjs','scripts/tests/new-core-physical-service.pg17.mjs');
      return;
    }
    if (coordinatorOnly) {
      test('scripts/tests/new-core-serving-coordinator.pg17.mjs');
      return;
    }
    if (coordinatorV3) {
      const dir = process.env.COORDINATOR_V3_FIXTURE;
      assert.ok(dir, 'expected patched coordinator fixture checkout');
      const git = (...args) => execFileSync('git',['-C',dir,...args],{encoding:'utf8'}).trim();
      assert.equal(git('rev-parse','HEAD'),'2961ad91f9ad62ff3276f87195b0a7a821b559e1');
      const module = 'apps/lythaus-auth-acceptance-coordinator/src/index.ts';
      const harness = 'apps/lythaus-public-api/tests/auth-journey.postgres.mjs';
      assert.equal(git('hash-object','--path',module,module),'881a43c59bfe07ddf1b7fbd97fd2ed0fd1c0d6ac');
      assert.equal(git('hash-object','--path',harness,harness),'8b058e8728ee2aad42d413ad23a500ac12ff3057');
      git('diff','--quiet','HEAD','--','apps','packages','package-lock.json',':(exclude)'+module,':(exclude)'+harness);
      await root.query(read('scripts/tests/fixtures/new-core-coordinator-owners.sql'));
      const migrationPassword=secret();
      await root.query("ALTER ROLE lythaus_migrations LOGIN PASSWORD '"+migrationPassword+"'");
      const migration=await connect({...config,user:'lythaus_migrations',password:migrationPassword});
      try {
        await migration.query(read('scripts/tests/fixtures/new-core-coordinator-observations.sql'));
      } finally { await migration.end(); }
      const {rows:[views]}=await root.query(`WITH scoped AS (
        SELECT * FROM pg_class WHERE relnamespace='system'::regnamespace AND relkind='v'
          AND relname IN ('acceptance_mail_observations','acceptance_verifications','acceptance_mail_discrepancies',
                          'acceptance_resets','acceptance_accounts','acceptance_audit')
      ), rights AS (
        SELECT c.relowner,a.grantee FROM scoped c CROSS JOIN LATERAL aclexplode(c.relacl) a UNION ALL
        SELECT c.relowner,a.grantee FROM scoped c JOIN pg_attribute col ON col.attrelid=c.oid
          CROSS JOIN LATERAL aclexplode(col.attacl) a
      ) SELECT count(*)::int AS installed,
        bool_and(relowner='lythaus_migrations'::regrole AND coalesce('security_barrier=true'=ANY(reloptions), false)) AS owned_barriers,
        NOT EXISTS (SELECT FROM rights WHERE grantee NOT IN (relowner,'lythaus_auth_acceptance'::regrole)) AS scoped_acl
      FROM scoped`);
      assert.deepEqual(views,{installed:6,owned_barriers:true,scoped_acl:true});
      const user = 'fixture_v3_coordinator';
      await root.query("CREATE ROLE "+user+" LOGIN NOINHERIT PASSWORD '"+coordinatorPassword+"'");
      await root.query('GRANT lythaus_auth_acceptance TO '+user+' WITH INHERIT TRUE, SET FALSE, ADMIN FALSE');
      const {checkCoordinatorFixture}=await import('../tests/fixtures/new-core-coordinator-boundary.mjs');
      const observer=await connect({...config,user,password:coordinatorPassword});
      try {
        const verify=()=>checkCoordinatorFixture(observer,observation);
        await verify();
        for (const [change,undo,reason] of [
          ['GRANT lythaus_admin TO '+user,'REVOKE lythaus_admin FROM '+user,/coordinator login boundary/],
          ['GRANT SELECT(id) ON system.audit_events TO lythaus_auth_acceptance',
            'REVOKE SELECT(id) ON system.audit_events FROM lythaus_auth_acceptance',/coordinator_grants_changed/],
          ['ALTER VIEW system.acceptance_accounts SET (security_barrier=false)',
            'ALTER VIEW system.acceptance_accounts SET (security_barrier=true)',/coordinator_views_changed/],
          ['GRANT SELECT ON system.transactional_email_outbox TO PUBLIC',
            'REVOKE SELECT ON system.transactional_email_outbox FROM PUBLIC',/coordinator raw data exposure/],
        ]) {
          await root.query(change);
          try { await assert.rejects(verify,reason); } finally { await root.query(undo); }
        }
        await verify();
        console.log('Verified dedicated coordinator, 76 grants, six views and four rejected drift cases');
      } finally { await observer.end(); }
      env.ERASURE_FIXTURE_LOGINS=JSON.stringify({...logins,lythaus_auth_acceptance:{user,password:coordinatorPassword}});
      env.CUTOVER_CONTROL_ROOT = process.cwd();
      test('--test-name-pattern=real coordinator',resolve(dir,harness));
      test('scripts/tests/new-core-coordinator-bundle.pg17.mjs');
      return;
    }
    if (!reduced) {
      test('scripts/tests/new-core-native-service-paths.pg17.mjs');
      test('--test-timeout=90000', 'scripts/tests/no-import-source-work.pg17.mjs');
      test('--test-name-pattern=four-pool', 'scripts/tests/new-core-erasure-workflows.pg17.mjs');
    }
    if (!fourPoolOnly) test('scripts/tests/new-core-erasure-lock-dependency.pg17.mjs');
    await root.query(readSql('proposals/new-core-privacy-deleted-status.sql.proposal'));
    await root.query(readSql('proposals/new-core-jobs-reputation-lock.sql.proposal'));
    if (!reduced) test('--test-name-pattern=completed retained export disposition', 'scripts/tests/new-core-erasure-workflows.pg17.mjs');
    if (fourPoolOnly) {
      test('scripts/tests/new-core-existing-read-routes.pg17.mjs');
      return;
    }
    await root.query('CREATE ROLE lythaus_erasure_recovery NOLOGIN NOINHERIT');
    await root.query("CREATE ROLE fixture_recovery LOGIN NOINHERIT PASSWORD '" + coordinatorPassword + "'");
    await root.query('GRANT lythaus_erasure_recovery TO fixture_recovery WITH INHERIT TRUE, SET FALSE, ADMIN FALSE');
    await root.query("CREATE ROLE fixture_admin LOGIN NOINHERIT PASSWORD '" + adminPassword + "'");
    await root.query('GRANT lythaus_admin TO fixture_admin WITH INHERIT TRUE, SET FALSE, ADMIN FALSE');
    await root.query(readSql('proposals/new-core-private-recovery.sql.proposal'));
    const {rows: grants} = await root.query(`SELECT acl.grantee::regrole::text AS recipient, acl.privilege_type AS permission, acl.is_grantable AS grantable
      FROM pg_proc p CROSS JOIN LATERAL aclexplode(p.proacl) acl
      WHERE p.oid='trust.lock_reputation_subject(uuid)'::regprocedure AND acl.grantee <> p.proowner`);
    assert.deepEqual(grants, [{recipient:'lythaus_jobs', permission:'EXECUTE', grantable:false}]);
    const candidate = {};
    for (const group of groupNames) {
      const removed = reduced ? unmatched[group] : [];
      for (const relation of removed) await root.query('REVOKE DELETE ON ' + relation + ' FROM ' + group);
      const expected = before[group].filter(grant => !removed.some(table => grant === 'table ' + table + ' DELETE'));
      assert.equal(expected.length, before[group].length - removed.length);
      if (group === 'lythaus_jobs') expected.push('routine trust.lock_reputation_subject(uuid) EXECUTE');
      if (group === 'lythaus_privacy') expected.push('routine privacy.erasure_hold_recovery_status(uuid) EXECUTE');
      candidate[group] = expected.sort();
      assert.deepEqual(await grantEntries(config, group, logins[group]), candidate[group]);
    }
    test('--test-name-pattern=legacy mailbox setup preserves', 'apps/lythaus-public-api/tests/auth-journey.postgres.mjs');
    test('--test-skip-pattern=four-pool|completed retained export disposition', 'scripts/tests/new-core-erasure-workflows.pg17.mjs');
    test('scripts/tests/new-core-existing-read-routes.pg17.mjs');
    test('--test-timeout=90000', 'scripts/tests/new-core-private-erasure-recovery.pg17.mjs');
    test('--test-timeout=90000', 'scripts/tests/private-recovery-coordinator.pg17.mjs');
    test('scripts/tests/private-recovery-admin-holds.pg17.mjs');
    test('--test-timeout=90000', 'packages/media/tests/protected-ingress.pg17.mjs');
    if (!reduced) {
      test('--test-timeout=120000', 'scripts/tests/private-recovery-restore.pg17.mjs');
      test('--test-name-pattern=native full export and delete', 'apps/lythaus-public-api/tests/profile-workflows.postgres.mjs');
    }
    for (const group of groupNames) {
      assert.deepEqual(await grantEntries(config, group, logins[group]), candidate[group]);
    }
  } finally { await root?.end(); }
}
const singlePass = fourPoolOnly || coordinatorOnly || coordinatorV3 || physicalOnly || servingRuntimeGets;
if (!singlePass) {
  execFileSync(process.execPath, ['--experimental-strip-types', '--test',
    'scripts/tests/plan-new-core-service-connectors.test.mjs', 'scripts/tests/no-import-switch-control.test.mjs',
    'scripts/tests/production-first-cutover-safety.test.mjs'], {stdio:'inherit', windowsHide:true});
}
for (const reduced of singlePass ? [false] : [false, true]) {
  const password = secret();
  await disposableServer(password, (port, containerId) => rehearsal(port, password, reduced, containerId));
  console.log('Disposed of PostgreSQL 17 fixture with ' + (reduced ? 'eight unmatched DELETE rights removed' : 'reviewed DELETE rights'));
}
