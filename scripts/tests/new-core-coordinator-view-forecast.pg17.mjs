import {execFileSync} from 'node:child_process';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import assert from 'node:assert/strict';
import test from 'node:test';
import pg from 'pg';
import {loadApprovedMigrations} from '../ci/planetscale-migration-manifest.mjs';
import {capacityLogins} from '../ci/new-core-physical-capacity-budget.mjs';
import {forecastViews,managedRoleId} from '../ci/new-core-coordinator-view-forecast.mjs';
import {forecastDigest,installedCoordinatorViews} from '../ci/new-core-coordinator-view-readback.mjs';
import {commitCoordinatorViews} from '../ci/new-core-coordinator-view-transaction.mjs';
import {expectedDelta,projectedCatalog} from '../ci/new-core-coordinator-view-projection.mjs';
import {contract,branch} from '../ci/new-core-service-session-inputs.mjs';
import {verifyCoordinatorViews} from '../ci/new-core-service-session-coordinator.mjs';
import {verifyMembership} from './new-core-coordinator-membership-fixture.mjs';
import packet from '../../database/planetscale/proposals/new-core-auth-acceptance-views.json' with {type:'json'};

const docker=args=>execFileSync('docker',args,{encoding:'utf8',timeout:25000}).trim();
const groups={jobs:'lythaus_jobs',privacy:'lythaus_privacy',runtime:'lythaus_runtime',
  admin:'lythaus_production_admin',isolated:'lythaus_admin',coordinator:'lythaus_auth_acceptance'};
const logins=capacityLogins({managedRoleId});
const read=name=>readFileSync(new URL('../../database/planetscale/'+name,import.meta.url),'utf8');

test('reject changes to the reviewed statements, target, and catalog',()=>{
  assert.throws(()=>expectedDelta({...packet,statements:packet.statements.slice(1)},groups.jobs));
  assert.throws(()=>expectedDelta({...packet,branch:'other'},groups.jobs));
  assert.throws(()=>expectedDelta(packet,'unknown'));
  assert.throws(()=>projectedCatalog(contract+' '));
});

for (const scenario of ['confirmed commit','rollback and lost commit reply','coordinator membership']) {
  test('private disposable PostgreSQL 17 verifies '+scenario,()=>exerciseViews(scenario));
}

async function exerciseViews(scenario) {
  const host=mkdtempSync(join(tmpdir(),'lythaus-views-'));
  const uid=process.getuid(),gid=process.getgid();
  const clients=[];
  let id;
  try {
    id=docker(['run','--pull=never','--rm','-d','--network','none','--user',uid+':'+gid,
      '--tmpfs','/var/lib/postgresql/data:uid='+uid+',gid='+gid+',mode=0700','-v',host+':/var/run/postgresql',
      '-e','POSTGRES_USER=fixture_root','-e','POSTGRES_DB=postgres','-e','POSTGRES_HOST_AUTH_METHOD=trust',
      'postgres@sha256:d74eeac9a635390a49bc21bd49fccd973de707e2a53a76ac49b552b8712ec46f',
      '-c','cluster_name=fixture-service-xwkb9quljkzd','-c','listen_addresses=']);
    assert.match(id,/^[a-f0-9]{64}$/);
    for(let i=0;i<80;i++) {
      try {
        if (docker(['exec',id,'cat','/proc/1/comm'])==='postgres'
          && docker(['exec',id,'pg_isready','-U','fixture_root','-d','postgres']).includes('accepting connections')) break;
      } catch { if(i===79) throw Error('fixture_not_ready'); }
      await wait(200);
    }
    const open=async user=>{
      const client=new pg.Client({host,user,database:'postgres',port:5432,ssl:false,connectionTimeoutMillis:5000});
      await client.connect();
      clients.push(client);
      return client;
    };
    const root=await open('fixture_root');
    const run=text=>root.query(text);
    const target=await run(`SELECT current_setting('cluster_name')='fixture-service-xwkb9quljkzd'
      AND current_setting('server_version_num')::int/10000=17 AND current_user='fixture_root'
      AND inet_server_addr() IS NULL AND to_regnamespace('identity') IS NULL AS disposable`);
    assert.equal(target.rows[0].disposable,true);
    await run("CREATE ROLE postgres CREATEROLE; ALTER DATABASE postgres OWNER TO postgres; SET ROLE postgres; CREATE ROLE lythaus_migrations LOGIN NOINHERIT VALID UNTIL 'infinity'");
    for (const [key,group] of Object.entries(groups)) {
      await run('CREATE ROLE '+group+' NOLOGIN NOINHERIT; CREATE ROLE '+logins[key]+' LOGIN NOINHERIT');
      if (key!=='coordinator') await run('GRANT '+group+' TO '+logins[key]+' WITH INHERIT TRUE, SET FALSE, ADMIN FALSE GRANTED BY postgres');
    }
    await run('RESET ROLE');
    for(const migration of loadApprovedMigrations().migrations) await run(migration.contents.toString('utf8'));
    await run(read('grants/roles.sql'));
    for(const schema of ['identity','system','editorial','trust']) await run('ALTER SCHEMA '+schema+' OWNER TO lythaus_migrations');
    for(const name of ['system.production_auth_acceptance_runs','system.production_auth_acceptance_events',
      'system.transactional_email_outbox','system.audit_events','identity.users','identity.email_verification_tokens',
      'identity.password_reset_tokens','identity.admin_memberships','identity.email_credentials','identity.provider_links',
      'system.feature_flags','trust.reward_redemptions','editorial.publications']) {
      await run('ALTER TABLE '+name+' OWNER TO lythaus_migrations');
    }
    const user='01900000-0000-7000-8000-000000000001';
    await root.query("INSERT INTO identity.users(id,status) VALUES($1,'locked')",[user]);
    await root.query("INSERT INTO identity.admin_memberships(user_id,access_subject_hmac,role) VALUES($1,decode(repeat('aa',32),'hex'),'administrator')",[user]);
    await root.query(`INSERT INTO system.audit_events(id,actor_id,action,target_type,target_id,correlation_id)
      VALUES($1,$1,'identity.first_admin_bootstrapped','admin_membership',$1,'fixture')`,[user]);
    await run(`INSERT INTO system.feature_flags(flag_key,enabled,policy_version)
      VALUES('identity.first_admin_bootstrap_consumed',true,'fixture') ON CONFLICT(flag_key) DO UPDATE SET enabled=true`);
    const owner=await open('lythaus_migrations');
    await owner.query('SET search_path=pg_catalog');
    const measure=async key=>(await owner.query(contract,[logins[key],groups[key],branch])).rows[0];
    const pins=[];
    for(const key of ['runtime','jobs','privacy']) {
      const baseline=await measure(key);
      pins.push({group:groups[key],roleId:logins[key].slice('pscale_api_'.length),
        classAclSha256:baseline.grant_sha256,forecastGraphSha256:baseline.graph_sha256});
    }
    for(const name of ['news-rewards-reads','reward-redemption']) await owner.query(read('proposals/new-core-runtime-'+name+'.sql.proposal'));
    const inspect=async()=>{
      await owner.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      try { return await forecastViews(owner,pins); }
      finally { await owner.query('ROLLBACK'); }
    };
    const receipt=await inspect();
    const readBack=async (review=receipt)=>{
      await owner.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      try {return await installedCoordinatorViews(owner,review);}
      finally {await owner.query('ROLLBACK');}
    };
    await assert.rejects(readBack(),/boundary_drift/);
    assert.equal(receipt.status,'COORDINATOR_VIEW_FORECAST_READ_ONLY');
    assert.equal(Object.keys(receipt.roles).length,6);
    assert.doesNotMatch(JSON.stringify(receipt),/pscale_api_|postgres:|@|SELECT|INSERT|UPDATE/);
    for (const [fault,repair] of [
      ['GRANT SELECT ON identity.users TO '+logins.coordinator,'REVOKE SELECT ON identity.users FROM '+logins.coordinator],
      ['GRANT lythaus_auth_acceptance TO lythaus_jobs','REVOKE lythaus_auth_acceptance FROM lythaus_jobs'],
      ['CREATE VIEW system.acceptance_accounts AS SELECT 1 AS id','DROP VIEW system.acceptance_accounts'],
      ['ALTER ROLE lythaus_auth_acceptance LOGIN','ALTER ROLE lythaus_auth_acceptance NOLOGIN'],
      ['GRANT SELECT ON system.audit_events TO PUBLIC','REVOKE SELECT ON system.audit_events FROM PUBLIC']
    ]) {
      await run(fault);
      await assert.rejects(inspect(),/coordinator_/);
      await run(repair);
    }
    assert.deepEqual(await inspect(),receipt);
    const writer=await open('lythaus_migrations');
    const control={withinWindow:()=>true,recheck:async()=>true,forecastSha256:forecastDigest(receipt),
      packetSha256:packet.statementsSha256};
    const apply=(options={},snapshot=receipt,client=writer)=>commitCoordinatorViews(client,{...control,...options},snapshot,pins);
    if (scenario==='coordinator membership') {
      await apply();
      await readBack();
      return await verifyMembership({run,open,receipt,logins});
    }
    if (scenario==='confirmed commit') {
      const committed=await apply();
      assert.equal(committed.status,'COORDINATOR_VIEWS_COMMITTED_WITHOUT_MEMBERSHIP');
      const independent=await readBack();
      assert.equal(independent.status,'COORDINATOR_VIEWS_VERIFIED_WITHOUT_MEMBERSHIP');
      assert.deepEqual(independent,{...committed,status:independent.status});
      assert.equal(independent.serviceMembership,false);
      await assert.rejects(apply(),/group_or_source_drift/);
      return;
    }
    assert.throws(()=>forecastDigest({...receipt,unexpected:true}),/unreviewed_forecast/);
    const unexpected=structuredClone(receipt);
    unexpected.roles.isolated.extra='sensitive';
    assert.throws(()=>forecastDigest(unexpected),/missing_forecast_fingerprint/);
    await assert.rejects(apply({forecastSha256:'0'.repeat(64)}),/review_changed/);
    await assert.rejects(apply({packetSha256:'0'.repeat(64)}),/review_changed/);
    await assert.rejects(apply({withinWindow:()=>false}),/window_or_connection_closed/);
    const changed=structuredClone(receipt);
    changed.roles.admin.graph='c'.repeat(64);
    await assert.rejects(apply({forecastSha256:forecastDigest(changed)},changed),/forecast_changed/);
    await run("BEGIN; SELECT pg_advisory_xact_lock(hashtext('lythaus-schema-migrations'))");
    try {await assert.rejects(apply(),/schema_operation_active/);}
    finally {await run('ROLLBACK');}
    let reviews=0;
    await assert.rejects(apply({recheck:async()=>++reviews===1}),/review_changed/);
    assert.equal(reviews,2);
    assert.deepEqual(await inspect(),receipt);
    let live=true;
    const intercept=onQuery=>({on:writer.on.bind(writer),off:writer.off.bind(writer),query:async(sql,...args)=>{
      const result=await writer.query(sql,...args);
      await onQuery(sql);
      return result;
    }});
    await assert.rejects(apply({withinWindow:()=>live},receipt,intercept(sql=>{
      if(sql.startsWith('CREATE VIEW')) live=false;
    })),/window_or_connection_closed/);
    assert.equal(live,false);
    assert.deepEqual(await inspect(),receipt);
    const listeners=writer.listenerCount('error');
    await assert.rejects(apply({},receipt,intercept(sql=>{
      if(sql.startsWith('CREATE VIEW')) writer.emit('error',Error('simulated disconnect'));
    })),/window_or_connection_closed/);
    assert.equal(writer.listenerCount('error'),listeners);
    assert.deepEqual(await inspect(),receipt);
    await assert.rejects(apply({},receipt,intercept(async sql=>{
      if(sql.startsWith('CREATE VIEW system.acceptance_accounts ')) {
        await writer.query('GRANT SELECT ON system.acceptance_accounts TO PUBLIC');
      }
    })),/boundary_drift/);
    assert.deepEqual(await inspect(),receipt);
    await writer.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ WRITE');
    await writer.query('SET LOCAL search_path=pg_catalog');
    await assert.rejects(forecastViews(writer,pins),/group_or_source_drift/);
    await writer.query('ROLLBACK');
    let commits=0;
    await assert.rejects(apply({},receipt,intercept(sql=>{
      if(sql==='COMMIT') { commits++;throw Error('simulated_lost_reply'); }
    })),/commit_outcome_unknown/);
    assert.equal(commits,1);
    await assert.rejects(inspect(),/group_or_source_drift/);
    const qualified=await readBack();
    assert.equal(qualified.status,'COORDINATOR_VIEWS_VERIFIED_WITHOUT_MEMBERSHIP');
    assert.equal(qualified.forecastSha256,control.forecastSha256);
    await assert.rejects(apply(),/group_or_source_drift/);
    await writer.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ WRITE');
    await writer.query('SET LOCAL search_path=pg_catalog');
    await assert.rejects(installedCoordinatorViews(writer,receipt),/boundary_drift/);
    await writer.query('ROLLBACK');
    assert.equal(qualified.serviceMembership,false);
    await assert.rejects(readBack({...receipt,roleId:'invalid'}),/unreviewed_forecast/);
    const tampered=structuredClone(receipt);
    tampered.roles.jobs.projected='b'.repeat(64);
    await assert.rejects(readBack(tampered),/permission_or_graph_drift/);
    await run('CREATE ROLE fixture_other NOLOGIN');
    for (const [fault,repair,reason] of [
      ['GRANT SELECT ON system.acceptance_accounts TO PUBLIC','REVOKE SELECT ON system.acceptance_accounts FROM PUBLIC',/boundary_drift/],
      ['GRANT SELECT(id) ON system.acceptance_accounts TO fixture_other','REVOKE SELECT(id) ON system.acceptance_accounts FROM fixture_other',/boundary_drift/],
      ['GRANT SELECT ON system.acceptance_resets TO lythaus_jobs','REVOKE SELECT ON system.acceptance_resets FROM lythaus_jobs',/boundary_drift/],
      ['ALTER VIEW system.acceptance_accounts SET (security_barrier=false)','ALTER VIEW system.acceptance_accounts SET (security_barrier=true)',/coordinator_views_changed/],
      ['GRANT SELECT ON identity.password_reset_tokens TO lythaus_auth_acceptance','REVOKE SELECT ON identity.password_reset_tokens FROM lythaus_auth_acceptance',/permission_or_graph_drift/],
      ['ALTER ROLE lythaus_auth_acceptance LOGIN','ALTER ROLE lythaus_auth_acceptance NOLOGIN',/boundary_drift/],
      ['UPDATE identity.admin_memberships SET active=false WHERE active','UPDATE identity.admin_memberships SET active=true WHERE NOT active',/boundary_drift/]
    ]) {
      await run(fault);
      await assert.rejects(readBack(),reason);
      await run(repair);
    }
    assert.deepEqual(await readBack(),qualified);
    for(const key of Object.keys(groups)) {
      const after=await measure(key);
      assert.equal(after.grant_sha256,receipt.roles[key].projected);
      assert.equal(after.graph_sha256,receipt.roles[key].graph);
    }
    await run('SET ROLE postgres; GRANT lythaus_auth_acceptance TO '+logins.coordinator+' WITH INHERIT TRUE, SET FALSE, ADMIN FALSE GRANTED BY postgres; RESET ROLE');
    const connected=await measure('coordinator');
    await assert.rejects(readBack(),/boundary_drift/);
    assert.equal(connected.graph_sha256,receipt.roles.coordinator.separateMembershipForecast);
    const login=await open(logins.coordinator);
    await login.query('SET search_path=pg_catalog');
    const {rows}=await login.query(read('verification/new-core-service-login-permissions.sql'),[groups.coordinator]);
    await verifyCoordinatorViews(login,rows);
  } finally {
    await Promise.allSettled(clients.map(client=>client.end()));
    if (/^[a-f0-9]{64}$/.test(id)) docker(['stop','--time','3',id]);
    rmSync(host,{recursive:true,force:true});
  }
}
