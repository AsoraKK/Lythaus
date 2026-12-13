import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { buildPhysicalServiceWorker } from '../ci/build-new-core-physical-service-worker.mjs';
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { loadApprovedMigrations } from '../ci/planetscale-migration-manifest.mjs';
import { inspectSession } from '../ci/new-core-service-login-check.mjs';
import { inspectConnectorSession, inspectInstalledViewSession } from '../ci/new-core-service-session.mjs';
import { runtimeCatalog, connectorEntries } from '../ci/new-core-service-session-runtime.mjs';
import { coordinatorServicePin } from '../ci/new-core-service-session-coordinator.mjs';
import { commitRuntimeReads, commitRuntimeRedemption } from '../ci/new-core-runtime-get-apply.mjs';
import { readRuntimeRedemption } from '../ci/new-core-runtime-redemption-privileges.mjs';
import { canReadZeroRows, readRuntimeGetPermissions } from '../ci/new-core-runtime-get-readback.mjs';

const url = new URL(process.env.SYNTHETIC_PG_URL);
assert.equal(url.protocol,'postgresql:');
assert.equal(url.hostname,'127.0.0.1');
assert.equal(url.username,'fixture_root');
assert.equal(url.pathname,'/postgres');
assert.ok(url.port && !url.search && !url.hash);
const connect = async (user,password) => {
  const client = new pg.Client({host:'127.0.0.1',port:Number(url.port),database:'postgres',
    user,password,connectionTimeoutMillis:5000,statement_timeout:15000});
  await client.connect();
  return client;
};
const root = await connect(url.username,decodeURIComponent(url.password));
const user = '01900000-0000-7000-8000-000000000001';
const audit = '01900000-0000-7000-8000-000000000002';
const outbox = '01900000-0000-7000-8000-000000000003';
const read = path => readFileSync(new URL('../../database/planetscale/'+path,import.meta.url),'utf8');
const contract = read('verification/new-core-managed-production-contract.sql');
const plans = JSON.parse(read('verification/new-core-production-service-memberships.json'));
const require = createRequire(import.meta.url);
const { Miniflare, convertV4MiniflareOptions } = createRequire(require.resolve('wrangler/package.json'))('miniflare');
const bindingNames = {lythaus_runtime:'DB_APP_FRESH',lythaus_jobs:'DB_JOBS_FRESH',lythaus_privacy:'DB_PRIVACY_FRESH',
  lythaus_auth_acceptance:'DB_ADMIN_FRESH'};

async function verifyPackagedProbe(bundle,pin,fixturePin,password,checkCount,denial) {
  const connection = new URL(url);
  connection.username = 'pscale_api_' + pin.roleId;
  connection.password = password;
  const secret = randomBytes(32).toString('hex');
  let script = bundle;
  for (const key of ['classAclSha256','forecastGraphSha256']) {
    assert.match(fixturePin[key],/^[0-9a-f]{64}$/);
    assert.equal(script.split(pin[key]).length,2);
    script = script.replace(pin[key],fixturePin[key]);
  }
  const mf = new Miniflare(convertV4MiniflareOptions({host:'127.0.0.1',modules:true,script,
    compatibilityDate:'2026-07-27',compatibilityFlags:['nodejs_compat'],
    hyperdrives:{[bindingNames[pin.group]]:connection.href},
    bindings:{PHYSICAL_ROLE:pin.group==='lythaus_auth_acceptance'?'coordinator':pin.group.slice('lythaus_'.length),
      PHYSICAL_PROBE_SECRET:secret},
    outboundService:()=>new Response(null,{status:403})}));
  try {
    const response = await mf.dispatchFetch('https://private.invalid/',{method:'POST',headers:{authorization:'Bearer '+secret}});
    const result = await response.json();
    if (!denial) {
      assert.deepEqual(result,{role:pin.group,authenticatedReadOnly:true,protectedBoundary:true,checks:checkCount});
      assert.equal(response.status,200);
    } else {
      assert.deepEqual(result,{status:'PHYSICAL_SERVICE_CHECK_FAILED',reason:denial});
      assert.equal(response.status,503);
    }
    assert.equal(response.headers.get('cache-control'),'no-store');
  } finally { await mf.dispose(); }
}

async function denied(client,sql) {
  await client.query('SAVEPOINT rejected_operation');
  await assert.rejects(client.query(sql),{code:'42501'});
  await client.query('ROLLBACK TO SAVEPOINT rejected_operation');
  await client.query('RELEASE SAVEPOINT rejected_operation');
}
async function affected(client,sql,parameters) {
  assert.equal((await client.query(sql,parameters)).rowCount,1);
}
try {
  const {rows:[target]} = await root.query(`SELECT current_setting('cluster_name') AS cluster, current_user AS fixture_owner,
    current_setting('server_version_num')::int/10000 AS major, current_database()='postgres'
    AND NOT EXISTS(SELECT FROM pg_roles WHERE rolname='postgres' OR rolname LIKE 'lythaus_%')
    AND to_regnamespace('identity') IS NULL AS empty`);
  assert.equal(target.cluster,'fixture-service-xwkb9quljkzd');
  assert.equal(target.empty,true);
  assert.equal(target.fixture_owner,'fixture_root');
  assert.equal(target.major,17);
  await root.query('CREATE ROLE postgres CREATEROLE; ALTER DATABASE postgres OWNER TO postgres; SET ROLE postgres');
  await root.query('CREATE ROLE lythaus_admin NOLOGIN NOINHERIT; CREATE ROLE lythaus_migrations NOLOGIN NOINHERIT');
  const credentials = new Map();
  for (const p of plans) {
    const password = randomBytes(32).toString('hex');
    await root.query('CREATE ROLE '+p.group+' NOLOGIN NOINHERIT');
    await root.query("CREATE ROLE pscale_api_"+p.roleId+" LOGIN NOINHERIT PASSWORD '"+password+"'");
    await root.query('GRANT '+p.group+' TO pscale_api_'+p.roleId+' WITH INHERIT TRUE, SET FALSE, ADMIN FALSE GRANTED BY postgres');
    credentials.set(p.group,password);
  }
  await root.query('RESET ROLE');
  for (const migration of loadApprovedMigrations().migrations) await root.query(migration.contents.toString('utf8'));
  await root.query(read('grants/roles.sql'));
  await root.query('INSERT INTO identity.users(id) VALUES($1)',[user]);
  await root.query("INSERT INTO identity.admin_memberships(user_id,access_subject_hmac,role) VALUES($1,decode(repeat('11',32),'hex'),'administrator')",[user]);
  await root.query("INSERT INTO system.audit_events(id,action,correlation_id) VALUES($1,'fixture','fixture')",[audit]);
  await root.query('SET search_path=pg_catalog');
  const installed = await buildPhysicalServiceWorker();
  // Retain the original pre-installation scenarios in this fixture only. The
  // actual worker has no request option to select the older grant contract.
  const inventory=/^var projectedServices = \{.*\};$/gm;
  const selector='role === "coordinator" ? inspectConnectorSession : inspectInstalledViewSession';
  assert.equal(installed.match(inventory)?.length,1);
  assert.equal(installed.split(selector).length,2);
  const bundle=installed.replace(inventory,'var projectedServices = {};').replace(selector,'inspectConnectorSession');
  for (const p of plans) {
    const login = 'pscale_api_'+p.roleId;
    const {rows:[fingerprints]} = await root.query(contract,[login,p.group,'xwkb9quljkzd']);
    const fixturePin = {...p,classAclSha256:fingerprints.grant_sha256,forecastGraphSha256:fingerprints.graph_sha256};
    const client = await connect(login,credentials.get(p.group));
    try {
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SET LOCAL search_path=pg_catalog');
      const {checks,monthlyJobs} = await inspectSession(client,fixturePin);
      const probe = denial => verifyPackagedProbe(bundle,p,fixturePin,credentials.get(p.group),checks.length,denial);
      await probe(p.group==='lythaus_runtime' ? 'session_or_fingerprint' : undefined);
      const protectedChecks = checks.filter(c => c.category==='protected data');
      assert.equal(protectedChecks.length,8);
      assert.ok(protectedChecks.every(c=>c.actual===c.expected));
      assert.ok(checks.filter(c=>c.category==='reviewed grant').every(c=>c.actual===true));
      assert.ok(checks.filter(c=>['application read','protected read','credential boundary','hold boundary'].includes(c.category))
        .every(c=>c.actual===c.expected));
      const deletes=checks.filter(c=>c.category==='deletion inventory' && c.privilege==='DELETE' && c.actual);
      if (p.group!=='lythaus_privacy') assert.ok(deletes.some(c=>c.expected===false));
      assert.ok(checks.filter(c=>c.category==='deletion inventory' && c.privilege==='TRUNCATE').every(c=>!c.actual));
      if (p.group==='lythaus_jobs') {
        assert.equal(monthlyJobs.schemaInstalled,false);
        assert.deepEqual(checks.filter(c=>c.category==='monthly jobs').map(c=>c.expected),[true,true,true]);
        assert.deepEqual(checks.filter(c=>c.category==='monthly jobs').map(c=>c.actual),[false,false,false]);
        await root.query('GRANT SELECT (enabled) ON system.feature_flags TO lythaus_jobs');
        try {
          const {rows:[extra]} = await root.query(contract,[login,p.group,'xwkb9quljkzd']);
          await verifyPackagedProbe(bundle,p,{...fixturePin,classAclSha256:extra.grant_sha256},
            credentials.get(p.group),checks.length,'physical_service_permissions_unqualified');
        } finally { await root.query('REVOKE SELECT (enabled) ON system.feature_flags FROM lythaus_jobs'); }
        for (const name of ['monthly_reputation_sources','monthly_reputation_assessments']) {
          await root.query('CREATE TABLE trust.'+name+'(id uuid)');
          try {
            const {rows:[changed]} = await root.query(contract,[login,p.group,'xwkb9quljkzd']);
            if (changed.grant_sha256 !== fixturePin.classAclSha256) await probe('session_or_fingerprint');
            await verifyPackagedProbe(bundle,p,{...fixturePin,classAclSha256:changed.grant_sha256},
              credentials.get(p.group),checks.length,'monthly_schema_changed');
          } finally { await root.query('DROP TABLE trust.'+name); }
        }
      }
      await assert.rejects(inspectSession(client,{...fixturePin,forecastGraphSha256:'0'.repeat(64)}),/session_or_fingerprint/);
      await client.query('ROLLBACK');
      await client.query('BEGIN');
      await denied(client,'SET ROLE '+p.group);
      await denied(client,'DELETE FROM identity.users');
      await denied(client,'DELETE FROM privacy.legal_holds');
      await denied(client,"INSERT INTO identity.admin_memberships(user_id,access_subject_hmac,role) VALUES (NULL,NULL,'administrator')");
      await denied(client,'UPDATE identity.admin_memberships SET active=false');
      await denied(client,'UPDATE system.audit_events SET action=current_user');
      await denied(client,"SELECT identity.bootstrap_first_administrator(NULL,NULL,NULL,NULL)");
      if (p.group==='lythaus_privacy') {
        await affected(client,'DELETE FROM identity.admin_memberships WHERE user_id=$1',[user]);
        await affected(client,'DELETE FROM system.audit_events WHERE id=$1',[audit]);
        await affected(client,"INSERT INTO system.audit_events(id,action,correlation_id) VALUES($1,'fixture','fixture')",[audit]);
      } else {
        await denied(client,'DELETE FROM identity.admin_memberships');
        await denied(client,'DELETE FROM system.audit_events');
        if (p.group==='lythaus_runtime') {
          await affected(client,'INSERT INTO social.profiles(user_id) VALUES($1)',[user]);
          await affected(client,"UPDATE social.profiles SET bio='fixture' WHERE user_id=$1",[user]);
          await affected(client,'DELETE FROM social.profiles WHERE user_id=$1',[user]);
        } else {
          await affected(client,"INSERT INTO system.outbox_events(id,event_type,aggregate_type,aggregate_id,payload) VALUES($1,'fixture','fixture',$2,'{}')",[outbox,user]);
          await affected(client,'UPDATE system.outbox_events SET dispatched_at=now() WHERE id=$1',[outbox]);
          await affected(client,'DELETE FROM system.outbox_events WHERE id=$1',[outbox]);
        }
      }
      await client.query('ROLLBACK');
      const {rows:[preserved]} = await root.query("SELECT (SELECT count(*)=1 FROM identity.admin_memberships) AND (SELECT count(*)=1 FROM system.audit_events WHERE action='fixture') AND NOT EXISTS(SELECT FROM social.profiles) AND NOT EXISTS(SELECT FROM system.outbox_events) AS ok");
      assert.equal(preserved.ok,true);
      console.log(JSON.stringify({service:p.group,separateLogin:true,individualChecks:checks.length,
        deletableRelations:deletes.length,protectedAndOperationalDmlVerified:true,fixtureRollbackVerified:true}));
    } finally { await client.end(); }
  }
  await root.query('ALTER SCHEMA editorial OWNER TO lythaus_migrations; ALTER TABLE editorial.publications OWNER TO lythaus_migrations; ALTER TABLE trust.reward_redemptions OWNER TO lythaus_migrations; GRANT USAGE ON SCHEMA trust TO lythaus_migrations');
  const runtime = plans.find(p=>p.group==='lythaus_runtime');
  const login = 'pscale_api_' + runtime.roleId;
  const {rows:[before]} = await root.query(contract,[login,runtime.group,'xwkb9quljkzd']);
  const pin = {...runtime,classAclSha256:before.grant_sha256,forecastGraphSha256:before.graph_sha256};
  const reader = await connect(login,credentials.get(runtime.group));
  async function inspectRuntimeConnector() {
    await reader.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SET LOCAL search_path=pg_catalog');
    try { return await inspectConnectorSession(reader,pin); }
    finally { await reader.query('ROLLBACK'); }
  }
  async function readback(whichPin=pin) {
    await reader.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SET LOCAL search_path=pg_catalog');
    try { return await readRuntimeGetPermissions(reader,whichPin); }
    finally { await reader.query('ROLLBACK'); }
  }
  const runAsOwner = async sql => {
    await root.query('SET ROLE lythaus_migrations');
    try { await root.query(sql); }
    finally { await root.query('RESET ROLE'); }
  };
  try {
    const initial = await readback();
    assert.equal(initial.status,'RUNTIME_GET_GRANTS_ABSENT');
    assert.equal(initial.deniedReads,2);
    assert.equal(initial.aclSha256,pin.classAclSha256);
    assert.equal(initial.membershipSha256,pin.forecastGraphSha256);
    await reader.query('BEGIN READ ONLY');
    try {
      await assert.rejects(canReadZeroRows(reader,'SELECT fixture_missing_column FROM pg_catalog.pg_class LIMIT 0'),{code:'42703'});
      await assert.rejects(canReadZeroRows(reader,'SELECT 1'),/unexpected_rows/);
      assert.equal(await canReadZeroRows(reader,'SELECT relname FROM pg_catalog.pg_class LIMIT 0'),true);
    } finally { await reader.query('ROLLBACK'); }
    await runAsOwner('GRANT USAGE ON SCHEMA editorial TO lythaus_runtime');
    await assert.rejects(readback(),/runtime_get_partial_grant/);
    await runAsOwner('REVOKE USAGE ON SCHEMA editorial FROM lythaus_runtime');
    const secret = randomBytes(32).toString('hex');
    await root.query("ALTER ROLE lythaus_migrations LOGIN VALID UNTIL 'infinity' PASSWORD '"+secret+"'");
    const attempt = async ({recheck=async()=>{},withinWindow=()=>true,loseReply=false,expected=pin,commit=commitRuntimeReads}={}) => {
      const grantor = await connect('lythaus_migrations',secret);
      if (loseReply) {
        const query = grantor.query.bind(grantor);
        grantor.query = async (...args) => {
          const result = await query(...args);
          if (args[0] === 'COMMIT') throw Error('synthetic lost reply');
          return result;
        };
      }
      try { return await commit(grantor,{recheck,withinWindow},expected); }
      finally { await grantor.end(); }
    };
    const redeem = overrides=>attempt({commit:commitRuntimeRedemption,...overrides});
    await assert.rejects(redeem(),/get_readback_required/);
    await root.query("BEGIN; SELECT pg_advisory_xact_lock(hashtext('lythaus-schema-migrations'))");
    try { await assert.rejects(attempt(),/schema_operation_active/); }
    finally { await root.query('ROLLBACK'); }
    await assert.rejects(attempt({expected:{...pin,classAclSha256:'0'.repeat(64)}}),/runtime_get_boundary_changed/);
    let current=true;
    await assert.rejects(attempt({withinWindow:()=>current,recheck:async()=>{current=false;}}),/window_or_connection_closed/);
    await assert.rejects(attempt({recheck:async()=>{throw Error('main moved');}}),/main moved/);
    assert.deepEqual(await readback(),initial);
    const committed = await attempt();
    assert.equal(committed.status,'RUNTIME_GET_COMMITTED');
    assert.equal((await readback()).aclSha256,committed.aclSha256);
    await runAsOwner('REVOKE SELECT (id,title,post_id,published_at) ON editorial.publications FROM lythaus_runtime; '+
      'REVOKE SELECT (id,user_id,reward_id,reward_level,reward_title,redeemed_at,status) ON trust.reward_redemptions FROM lythaus_runtime; '+
      'REVOKE USAGE ON SCHEMA editorial FROM lythaus_runtime');
    assert.deepEqual(await readback(),initial);
    await assert.rejects(attempt({loseReply:true}),/commit_outcome_unknown/);
    await assert.rejects(attempt(),/runtime_get_preconditions_changed/);
    assert.equal((await readback()).aclSha256,committed.aclSha256);
    console.log('Runtime GET transaction verified contention, ACL drift, expiry, rollback, commit, lost reply and replay refusal.');
    const after = await readback();
    assert.equal(after.status,'RUNTIME_GET_GRANTS_VERIFIED_READ_ONLY');
    assert.equal(after.columnSelects,11);
    assert.notEqual(after.aclSha256,pin.classAclSha256);
    assert.equal(after.membershipSha256,pin.forecastGraphSha256);
    await assert.rejects(readback({...pin,forecastGraphSha256:'0'.repeat(64)}),/runtime_get_boundary_changed/);
    for (const [grant,revoke] of [
      ['SELECT (membership_user_id) ON editorial.publications TO PUBLIC','SELECT (membership_user_id) ON editorial.publications FROM PUBLIC'],
      ['INSERT (id) ON trust.reward_redemptions TO lythaus_runtime','INSERT (id) ON trust.reward_redemptions FROM lythaus_runtime'],
      ['SELECT (title) ON editorial.publications TO '+login,'SELECT (title) ON editorial.publications FROM '+login],
      ['SELECT (title) ON editorial.publications TO lythaus_runtime WITH GRANT OPTION','GRANT OPTION FOR SELECT (title) ON editorial.publications FROM lythaus_runtime'],
    ]) {
      await runAsOwner('GRANT '+grant);
      try { await assert.rejects(readback(),/runtime_get_boundary_changed/); }
      finally { await runAsOwner('REVOKE '+revoke); }
    }
    assert.deepEqual(await readback(),after);
    await verifyPackagedProbe(bundle,runtime,pin,credentials.get(runtime.group),0,'session_or_fingerprint');
    const redemptionRead = async () => {
      await reader.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SET LOCAL search_path=pg_catalog');
      try { return await readRuntimeRedemption(reader,pin); }
      finally { await reader.query('ROLLBACK'); }
    };
    await assert.rejects(redemptionRead(),/redemption_delta_changed/);
    await root.query('SET ROLE postgres; CREATE ROLE fixture_extra_runtime LOGIN NOINHERIT; '+
      'GRANT lythaus_runtime TO fixture_extra_runtime WITH INHERIT TRUE, SET FALSE, ADMIN FALSE GRANTED BY postgres; RESET ROLE');
    await assert.rejects(redeem(),/runtime_get_boundary_changed/);
    await root.query('SET ROLE postgres; REVOKE lythaus_runtime FROM fixture_extra_runtime GRANTED BY postgres; RESET ROLE');
    await runAsOwner('GRANT INSERT (id) ON trust.reward_redemptions TO lythaus_runtime');
    await assert.rejects(redeem(),/runtime_get_boundary_changed/);
    await assert.rejects(redemptionRead(),/redemption_delta_changed/);
    await runAsOwner('REVOKE INSERT (id) ON trust.reward_redemptions FROM lythaus_runtime');
    current=true;
    await assert.rejects(redeem({withinWindow:()=>current,recheck:async()=>{current=false;}}),/window_or_connection_closed/);
    assert.deepEqual(await readback(),after);
    const undo = () => runAsOwner('REVOKE INSERT (id,user_id,reward_id,reward_level,reward_title) ON trust.reward_redemptions FROM lythaus_runtime');
    const granted = await redeem();
    assert.equal(granted.status,'REDEMPTION_COMMITTED');
    const observed = await redemptionRead();
    assert.deepEqual(observed,{...granted,status:'REDEMPTION_VERIFIED_READ_ONLY'});
    assert.equal(observed.columnInserts,5);
    const routeSql = 'INSERT INTO trust.reward_redemptions (id, user_id, reward_id, reward_level, reward_title) '+
      'VALUES ($1, $2, $3, $4, $5) ON CONFLICT (user_id, reward_id) DO NOTHING RETURNING redeemed_at';
    const worker = readFileSync(new URL('../../apps/lythaus-public-api/src/index.ts',import.meta.url),'utf8');
    assert.ok(worker.replace(/\s+/g,' ').includes(routeSql));
    const values = ['01900000-0000-7000-8000-000000000004',user,'fixture-reward',1,'Fixture'];
    await reader.query('BEGIN');
    try {
      assert.equal((await reader.query(routeSql,values)).rowCount,1);
      assert.equal((await reader.query(routeSql,values)).rowCount,0);
      await denied(reader,"UPDATE trust.reward_redemptions SET status='other'");
      await denied(reader,"INSERT INTO trust.reward_redemptions(status) VALUES('other')");
    } finally { await reader.query('ROLLBACK'); }
    assert.equal((await root.query('SELECT count(*)::int AS n FROM trust.reward_redemptions')).rows[0].n,0);
    await assert.rejects(readback(),/runtime_get_boundary_changed/);
    const {checks}=await inspectRuntimeConnector();
    assert.equal(checks.filter(c=>c.category==='proposed_additional' && c.actual===true).length,16);
    assert.equal(checks.filter(c=>c.category==='application read' && c.actual===true).length,3);
    await verifyPackagedProbe(bundle,runtime,pin,credentials.get(runtime.group),checks.length);
    for (const [change,revert] of [
      ['REVOKE INSERT (reward_title) ON trust.reward_redemptions FROM lythaus_runtime',
        'GRANT INSERT (reward_title) ON trust.reward_redemptions TO lythaus_runtime'],
      ['GRANT INSERT (status) ON trust.reward_redemptions TO lythaus_runtime',
        'REVOKE INSERT (status) ON trust.reward_redemptions FROM lythaus_runtime'],
      ['GRANT SELECT (membership_user_id) ON editorial.publications TO PUBLIC',
        'REVOKE SELECT (membership_user_id) ON editorial.publications FROM PUBLIC'],
      ['GRANT INSERT (id) ON trust.reward_redemptions TO lythaus_runtime WITH GRANT OPTION',
        'REVOKE GRANT OPTION FOR INSERT (id) ON trust.reward_redemptions FROM lythaus_runtime'],
    ]) {
      await runAsOwner(change);
      try {
        await assert.rejects(inspectRuntimeConnector(),/session_or_fingerprint/);
        await assert.rejects(redemptionRead(),/redemption_delta_changed/);
      }
      finally { await runAsOwner(revert); }
    }
    assert.deepEqual((await inspectRuntimeConnector()).checks,checks);
    console.log('Runtime connector qualified the two separate scoped proposals and rejected privilege drift.');
    await undo();
    await assert.rejects(redeem({loseReply:true}),/commit_outcome_unknown/);
    assert.deepEqual(await redemptionRead(),observed);
    await assert.rejects(redeem(),/runtime_get_boundary_changed/);
    await undo();
    assert.deepEqual(await readback(),after);
    console.log('Redemption transaction verified GET prerequisite, partial and excess denial, rollback, independent readback, lost reply and replay refusal.');
    await root.query('CREATE ROLE fixture_get_delegate NOLOGIN');
    await runAsOwner('GRANT USAGE ON SCHEMA editorial TO fixture_get_delegate; GRANT SELECT (title) ON editorial.publications TO fixture_get_delegate WITH GRANT OPTION; REVOKE SELECT (title) ON editorial.publications FROM lythaus_runtime');
    await root.query('SET ROLE fixture_get_delegate; GRANT SELECT (title) ON editorial.publications TO lythaus_runtime; RESET ROLE');
    await assert.rejects(readback(),/runtime_get_boundary_changed/);
    console.log('Independent Runtime readback verified the exact GET delta and rejected partial, PUBLIC, direct, write, grantor and grant-option drift.');
  } finally { await reader.end(); }

  const managedRoleId='c00000000001',coordinatorLogin='pscale_api_'+managedRoleId;
  const pass=randomBytes(32).toString('hex'),migrationPassword=randomBytes(32).toString('hex');
  await root.query('SET ROLE postgres; CREATE ROLE lythaus_auth_acceptance NOLOGIN NOINHERIT');
  await root.query("CREATE ROLE "+coordinatorLogin+" LOGIN NOINHERIT PASSWORD '"+pass+"'");
  await root.query('GRANT lythaus_auth_acceptance TO '+coordinatorLogin+' WITH INHERIT TRUE, SET FALSE, ADMIN FALSE GRANTED BY postgres');
  await root.query('RESET ROLE');
  const fixtureSql=name=>readFileSync(new URL('./fixtures/new-core-coordinator-'+name+'.sql',import.meta.url),'utf8');
  await root.query(fixtureSql('owners'));
  // Reconcile the previous negative grantor case, then install both reviewed
  // Runtime deltas before measuring the synthetic six-view change.
  await root.query('SET ROLE fixture_get_delegate; REVOKE SELECT (title) ON editorial.publications FROM lythaus_runtime; RESET ROLE');
  await runAsOwner('GRANT SELECT (title) ON editorial.publications TO lythaus_runtime');
  await runAsOwner(read('proposals/new-core-runtime-reward-redemption.sql.proposal'));
  const projections={},originals={};
  for (const p of plans) {
    const entries=p.group==='lythaus_runtime'?connectorEntries:[];
    const {rows:[measured]}=await root.query(runtimeCatalog(contract),
      ['pscale_api_'+p.roleId,p.group,'xwkb9quljkzd',JSON.stringify(entries)]);
    assert.equal(measured.distinct_entries,entries.length);
    originals[p.group]={...p,classAclSha256:measured.original_acl_sha256,forecastGraphSha256:measured.graph_sha256};
    projections[p.group]={before:measured.grant_sha256,graph:measured.graph_sha256};
  }
  await root.query("ALTER ROLE lythaus_migrations LOGIN PASSWORD '"+migrationPassword+"'");
  const migration=await connect('lythaus_migrations',migrationPassword);
  try { await migration.query(fixtureSql('observations')); } finally { await migration.end(); }
  for (const p of plans) {
    const {rows:[measured]}=await root.query(contract,['pscale_api_'+p.roleId,p.group,'xwkb9quljkzd']);
    projections[p.group].projected=measured.grant_sha256;
  }
  const postViews=installed.replace(inventory,'var projectedServices = '+JSON.stringify(projections)+';');
  for (const p of plans) {
    const client=await connect('pscale_api_'+p.roleId,credentials.get(p.group));
    try {
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SET LOCAL search_path=pg_catalog');
      const original=originals[p.group];
      await assert.rejects(inspectConnectorSession(client,original),/session_or_fingerprint/);
      const {checks}=await inspectInstalledViewSession(client,original,projections);
      await client.query('ROLLBACK');
      const probe=denial=>verifyPackagedProbe(postViews,p,original,credentials.get(p.group),checks.length,denial);
      await probe();
      await root.query('GRANT SELECT ON system.acceptance_accounts TO '+p.group);
      try {await probe('session_or_fingerprint');}
      finally {await root.query('REVOKE SELECT ON system.acceptance_accounts FROM '+p.group);}
    } finally {await client.end();}
  }
  console.log('Three packaged service probes accepted the exact view type entries and rejected extra reads.');
  const {rows:[baseline]}=await root.query(contract,[coordinatorLogin,'lythaus_auth_acceptance','xwkb9quljkzd']);
  const source={managedRoleId,classAclSha256:baseline.grant_sha256,forecastGraphSha256:baseline.graph_sha256};
  const coordinator=coordinatorServicePin(source);
  const principal=await connect(coordinatorLogin,pass);
  try {
    await principal.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SET LOCAL search_path=pg_catalog');
    const {checks}=await inspectConnectorSession(principal,coordinator);
    assert.equal(checks.filter(c=>c.category==='reviewed grant').length,76);
    assert.equal(checks.filter(c=>c.category==='application read' && c.actual).length,8);
    assert.equal(checks.filter(c=>c.category==='protected read' && !c.actual).length,6);
    await principal.query('ROLLBACK');
    const marker=/authAcceptanceCoordinator:\s*\{[^{}]+\}/g;
    assert.equal(postViews.match(marker)?.length,1);
    const candidate=postViews.replace(marker,'authAcceptanceCoordinator: '+JSON.stringify(source));
    const probe=denial=>verifyPackagedProbe(candidate,coordinator,coordinator,pass,checks.length,denial);
    await probe();
    await root.query('ALTER VIEW system.acceptance_accounts SET (security_barrier=false)');
    try { await probe('coordinator_views_changed'); } finally {
      await root.query('ALTER VIEW system.acceptance_accounts SET (security_barrier=true)');
    }
    await root.query('GRANT SELECT(user_id) ON identity.admin_memberships TO lythaus_auth_acceptance');
    await probe('session_or_fingerprint');
    console.log('Coordinator direct and packaged checks verified 76 privileges, eight reads and six denials. View and Admin access drift rejected.');
  } finally { await principal.end(); }
} finally { await root.end(); }
