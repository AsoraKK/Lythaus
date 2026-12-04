import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { inspectDirectAdmin, inspectInitialForecast, inspectInitialMigrationGrantor, inspectInitialPrivateDelivery } from '../ci/new-core-managed-production-roles.mjs';
import { BASE_GRANTS, DEFINITION, forecastHistoricalRaw, initialAdditions, readPreOverlayBaseline, sourceDigest,
  verifyForecastSource, verifyPrivateCustody } from '../ci/new-core-initial-admin-overlay.mjs';
import { TARGET } from '../ci/lythaus-new-core-isolation-review.mjs';
import { branchQualifiedDatabaseTarget } from '../ci/planetscale-0021-target-identity.mjs';

const labels = ['lythaus_admin','lythaus_privacy','lythaus_runtime','lythaus_jobs'];
const secrets = ['PRODUCTION_ADMIN','PRIVACY','RUNTIME','JOBS'].map(name => 'LYTHAUS_NEW_CORE_' + name + '_DATABASE_URL');

test('the direct credential CLI loads the real catalog renderer and finishes its read-only inspection', () => {
  const preload = new URL('./fixtures/direct-admin-cli.mjs',import.meta.url);
  const entry = fileURLToPath(new URL('../ci/new-core-managed-production-roles.mjs',import.meta.url));
  const child = spawnSync(process.execPath,['--experimental-test-module-mocks','--import',preload.href,entry],{
    encoding:'utf8', timeout:10000, env:{
      REQUESTED_INSPECTION:'post-stage-3-direct-admin', GITHUB_JOB:'inspect-initial-production-admin',
      GITHUB_REPOSITORY:'AsoraKK/Lythaus',
      GITHUB_WORKFLOW_REF:'AsoraKK/Lythaus/.github/workflows/lythaus-new-core-secret-preflight.yml@refs/heads/main',
      PLANETSCALE_API_TOKEN:'fixture:id',
      LYTHAUS_NEW_CORE_PRODUCTION_ADMIN_DATABASE_URL:'postgresql://pscale_api_llz7lfnin3rf.xwkb9quljkzd:fixture@fixture.invalid/postgres?sslmode=verify-full',
    },
  });
  assert.ifError(child.error);
  assert.equal(child.status,0,child.stderr + child.stdout);
  assert.deepEqual(JSON.parse(child.stdout),{scope:'post-stage-3-direct-admin',passed:true,inputs:{lythaus_admin:true},
    identity:{roleId:'llz7lfnin3rf',databaseId:'87dbkhprjh30',branchId:'xwkb9quljkzd'}});
});

function fixture(adminRoleId = 'a00000000000') {
  const env = {PLANETSCALE_API_TOKEN:'fixture:fake'};
  const records = new Map();
  const target = {database:'lythaus-new-core',databaseId:'87dbkhprjh30',branchId:TARGET.branch,originSha256:TARGET.origin,
    productionAdminDiagnostic:{managedRoleId:adminRoleId},managedProductionRoles:{},isolatedSchemaPhase:'clean-install',
    initialAdminGrantReceipt:null,initialAdminPrivateDelivery:{databaseId:'87dbkhprjh30',branchId:TARGET.branch,roleId:adminRoleId,
      custodianGitHubUserId:'211295889',destination:'production/LYTHAUS_NEW_CORE_PRODUCTION_ADMIN_DATABASE_URL',
      privateIssuanceAndDeliveryAttested:true,attestationBodySha256:'a'.repeat(64),review:'https://github.com/AsoraKK/Lythaus/pull/1#pullrequestreview-123'}};
  const probe = {requests:0, connections:0, reads:0, peer:true, receipt:true, inventory:{}, contract:{}, target:true};
  const database = {id:target.databaseId,name:target.database,kind:'postgresql'};
  const branch = {id:TARGET.branch,name:'main',production:true,ready:true};
  for (const [index,label] of labels.entries()) {
    const roleId = index === 0 ? adminRoleId : 'a0000000000' + index;
    const pin = {roleId,providerName:'fixture-' + label,graphSha256:'1'.repeat(64),grantSha256:'2'.repeat(64)};
    const login = 'pscale_api_' + roleId;
    target.managedProductionRoles[label] = pin;
    records.set(roleId,{id:roleId,name:pin.providerName,base_username:login,username:login + '.' + TARGET.branch,
      database_name:'postgres',branch,ready:true,default:false,expired:false,with_replication:false,ttl:0,
      inherited_roles:[],expires_at:null,disabled_at:null,dropped_at:null,drop_failed:null,deleted_at:null});
    env[secrets[index]] = 'postgresql://' + login + '.' + TARGET.branch + ':synthetic@fixture.invalid/postgres?sslmode=verify-full';
  }
  const deps = { target, verifyCustody:async()=>true, fetchImpl:async (url,options) => {
    assert.equal(options.method,'GET'); assert.equal(options.redirect,'error'); probe.requests++;
    const suffix = url.split('/databases/lythaus-new-core')[1];
    const body = suffix === '' ? database : suffix === '/branches/main' ? branch : records.get(suffix.split('/').at(-1));
    return {status:body ? 200 : 404,url,json:async () => body};
  }, parseTarget:raw => ({...branchQualifiedDatabaseTarget(raw),originFingerprint:probe.target ? TARGET.origin : 'wrong'}),
  verifyPeer: () => assert.equal(probe.peer,true), matchesReceipt: async () => probe.receipt, createClient: async config => {
    assert.equal(config.ssl.rejectUnauthorized,true);
    probe.connections++;
    return {on(){}, async connect(){}, async end(){}, connection:{stream:{}}, async query(sql,params) {
      if (sql.includes('AS no_application_authority')) return {rows:[{primary_session:true,clean_login:true,no_application_authority:true,...probe.delivery}]};
      if (sql.endsWith('LIMIT 0')) { probe.reads++; return {rowCount:0}; }
      assert.ok(['BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY','ROLLBACK'].includes(sql)); return {rows:[]};
    }};
  }};
  return {env,deps,target,probe,records,branch,database};
}
test('direct Admin qualification reports only a public check name on failure', async () => {
  const f = fixture('llz7lfnin3rf');
  const pin = f.target.managedProductionRoles.lythaus_admin;
  pin.graphSha256 = pin.grantSha256 = null;
  const flags = Object.fromEntries(['target','authenticated_session','roles','membership','staged_fingerprints',
    'exact_column_access','privilege_boundary','membership_read'].map(name => [name,true]));
  f.deps.directChecks = async () => 'fixture check';
  let moderation = true;
  let closed = 0;
  f.deps.createClient = async config => {
    assert.equal(config.ssl.rejectUnauthorized,true);
    assert.match(config.options,/default_transaction_read_only=on/);
    return {on(){}, async connect(){}, async end(){closed++;}, connection:{stream:{}}, async query(sql) {
      if (sql === 'fixture check') return {rows:[flags]};
      if (sql.includes('FROM moderation.cases')) {
        if (!moderation) throw Error('sensitive driver detail');
        return {rows:[{readable:true}]};
      }
      assert.ok(['BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY','ROLLBACK'].includes(sql));
      return {rows:[]};
    }};
  };
  const inspect = () => inspectDirectAdmin(f.env,f.deps);
  assert.equal((await inspect()).passed,true);
  for (const key of Object.keys(flags)) {
    flags[key] = false;
    assert.deepEqual(await inspect(),{scope:'post-stage-3-direct-admin',passed:false,inputs:{},failedCheck:key});
    flags[key] = true;
  }
  moderation = false;
  assert.equal((await inspect()).failedCheck,'moderation_read');
  f.probe.peer = false;
  assert.equal((await inspect()).failedCheck,'tls_peer');
  assert.equal(closed,Object.keys(flags).length+3);
  f.deps.directChecks = async () => { throw Error('unavailable SQL source'); };
  f.deps.createClient = () => assert.fail('opening a database session before SQL preparation');
  assert.equal((await inspect()).failedCheck,'catalog_prepare');
  f.deps.verifyCustody = async () => false;
  const requests = f.probe.requests;
  assert.equal((await inspect()).failedCheck,'custody');
  assert.equal(f.probe.requests,requests);
});

test('private delivery requires custody evidence, a primary zero-authority session and untouched baseline',async () => {
  const f=fixture(), pin=f.target.managedProductionRoles.lythaus_admin;
  pin.grantSha256=null; pin.graphSha256=null;
  const baseline={definitionSha256:DEFINITION,rawGrantSha256:BASE_GRANTS,globalAclSha256:'b'.repeat(64)};
  f.deps.preOverlayBaseline=async ()=>baseline;
  assert.deepEqual(await inspectInitialPrivateDelivery(f.env,f.deps),{scope:'initial-admin-private-delivery',passed:true,
    inputs:{lythaus_admin:true},privateDelivery:{roleId:pin.roleId,databaseId:f.target.databaseId,branchId:TARGET.branch,baseline}});
  assert.equal(f.probe.reads,0); assert.equal(f.probe.connections,1);
  for (const key of ['primary_session','clean_login','no_application_authority']) {
    f.probe.delivery={[key]:false};
    assert.deepEqual(await inspectInitialPrivateDelivery(f.env,f.deps),{scope:'initial-admin-private-delivery',passed:false,inputs:{}});
  }
  f.probe.delivery={};
  f.deps.verifyCustody=async ()=>{throw Error('GitHub read forbidden');};
  const beforeDenied=f.probe.requests;
  assert.equal((await inspectInitialPrivateDelivery(f.env,f.deps)).passed,false);
  assert.equal(f.probe.requests,beforeDenied);
  f.deps.verifyCustody=async ()=>true;
  f.deps.preOverlayBaseline=async ()=>{throw Error('private-catalog-drift');};
  assert.equal((await inspectInitialPrivateDelivery(f.env,f.deps)).passed,false);
  const requests=f.probe.requests;
  f.target.initialAdminPrivateDelivery.privateIssuanceAndDeliveryAttested=false;
  assert.equal((await inspectInitialPrivateDelivery(f.env,f.deps)).passed,false);
  assert.equal(f.probe.requests,requests);
});

test('custody requires the exact original, unedited owner approval on the pinned PR',async()=>{
  const env={GITHUB_REPOSITORY:'AsoraKK/Lythaus',GITHUB_REPOSITORY_ID:'1010752912'};
  const digest=body=>createHash('sha256').update(body.replaceAll('\r\n','\n')).digest('hex');
  for (const kind of ['issuecomment','pullrequestreview']) {
    const pin=structuredClone(fixture().target.initialAdminPrivateDelivery);
    const prUrl='https://github.com/AsoraKK/Lythaus/pull/1172';
    pin.review=prUrl+'#'+kind+'-321';
    const approved='I attest to private issuance and delivery of role '+pin.roleId+' on '+pin.databaseId+'/'+pin.branchId+' to '+pin.destination+'.';
    pin.attestationBodySha256=digest(approved);
    const pr={number:1172,html_url:prUrl,base:{repo:{id:1010752912}}};
    const isReview=kind==='pullrequestreview';
    const record={id:321,node_id:'fixture-node',body:approved,html_url:pin.review,user:{id:211295889,type:'User'},
      submitted_at:'2026-12-02T10:00:00Z',state:'APPROVED',pull_request_url:'https://api.github.com/repos/AsoraKK/Lythaus/pulls/1172',
      created_at:'2026-12-02T10:00:00Z',updated_at:'2026-12-02T10:00:00Z',issue_url:'https://api.github.com/repos/AsoraKK/Lythaus/issues/1172'};
    const node={id:record.node_id,__typename:isReview?'PullRequestReview':'IssueComment',url:pin.review,lastEditedAt:null,state:'APPROVED',
      author:{databaseId:211295889},body:approved};
    async function verify(change=()=>{}) {
      const f=structuredClone({pr,record,node,pin});
      change(f);
      const read=async path=>{
        if(path==='/pulls/1172') return f.pr;
        assert.equal(path,isReview?'/pulls/1172/reviews/321':'/issues/comments/321');
        return f.record;
      };
      return verifyPrivateCustody(env,f.pin,pin.roleId,read,async id=>{assert.equal(id,record.node_id);return f.node;});
    }
    assert.equal(await verify(),true);
    const changes=[f=>f.pr.base.repo.id=99,f=>f.pr.number=111,f=>f.record.id=123,f=>f.record.user.id=1,
      f=>f.record.html_url=prUrl+'#'+kind+'-999',f=>f.node.lastEditedAt='2026-12-02T10:00:00Z',
      f=>delete f.node.lastEditedAt,f=>f.node.author.databaseId=1,f=>f.node.id='another-node',f=>f.node.body+=' changed',
      f=>f.pin.attestationBodySha256='1'.repeat(64),f=>f.record.body=f.node.body='generic approval',
      f=>f.pin.review='https://github.com/another-owner/Lythaus/pull/1172#'+kind+'-321',
      f=>f.pin.review=f.pin.review.replace('/Lythaus/','/Lythaus-fork/'),
      f=>f.pin.review=f.pin.review.replace('github.com/','github.com.attacker.invalid/'),
      f=>f.pin.review=f.pin.review.replace('/pull/1172','/pull/../pull/1172')];
    changes.push(isReview?f=>f.record.state='DISMISSED':f=>f.record.updated_at='2026-12-02T11:00:00Z');
    for (const token of [pin.roleId,pin.branchId,pin.databaseId,pin.destination]) changes.push(f=>{
      f.record.body=f.node.body=approved.replace(token,token+'_other');
      f.pin.attestationBodySha256=digest(f.node.body);
    });
    for (const phrase of ['I do not attest to','I approve future','I confirm pending']) changes.push(f=>{
      f.record.body=f.node.body=approved.replace('I attest to',phrase);
      f.pin.attestationBodySha256=digest(f.node.body);
    });
    for (const change of changes) assert.equal(await verify(change),false);
  }
});

test('delivery rejects destination and provider drift before returning a receipt', async () => {
  for (const change of [
    f => { f.target.branchId = 'wrong'; }, f => { f.branch.id = 'wrong'; }, f => { f.database.id = 'wrong'; },
    f => { f.records.values().next().value.inherited_roles = ['postgres']; },
    f => { f.env[secrets[0]] = f.env[secrets[3]]; }, f => { f.probe.peer = false; },
    f => { f.env[secrets[0]] = f.env[secrets[0]].replace('verify-full','disable'); },
    f => { f.target.managedProductionRoles.lythaus_admin.roleId = '1rggg2c6gwtc'; },
    f => { f.target.managedProductionRoles.lythaus_jobs = f.target.managedProductionRoles.lythaus_admin; },
    f => { f.target.initialAdminGrantReceipt = {}; },
  ]) {
    const f = fixture();
    f.target.managedProductionRoles.lythaus_admin.grantSha256 = null;
    f.target.managedProductionRoles.lythaus_admin.graphSha256 = null;
    f.deps.preOverlayBaseline = async () => ({});
    change(f);
    assert.deepEqual(await inspectInitialPrivateDelivery(f.env,f.deps),{
      scope:'initial-admin-private-delivery',passed:false,inputs:{},
    });
  }
});

test('unissued pins stop before GitHub, provider, secret and database access', async () => {
  const {target} = fixture();
  target.managedProductionRoles = Object.fromEntries(labels.map(label => [label, null]));
  target.productionAdminDiagnostic.managedRoleId = null;
  target.initialAdminPrivateDelivery = null;
  const calls = [];
  const blocked = async () => { calls.push(true); throw Error('forbidden'); };
  const report = await inspectInitialPrivateDelivery({}, {target,verifyCustody:blocked,fetchImpl:blocked,createClient:blocked});
  assert.deepEqual(report,{scope:'initial-admin-private-delivery',passed:false,inputs:{}});
  assert.deepEqual(calls,[]);
});

test('forecast verifies the delivery source before provider access and never emits a delivery receipt',async () => {
  const f=fixture();
  const pin=f.target.managedProductionRoles.lythaus_admin;
  pin.grantSha256=null; pin.graphSha256=null;
  const before={definitionSha256:DEFINITION,rawGrantSha256:BASE_GRANTS,globalAclSha256:'b'.repeat(64)};
  f.target.initialAdminOverlayProposal={before};
  const expected={definitionSha256:DEFINITION,rawGrantSha256:'c'.repeat(64),globalAclSha256:'d'.repeat(64)};
  f.deps.verifyBefore=async () => false;
  f.deps.preOverlayBaseline=async () => assert.fail('a forecast cannot emit a delivery receipt');
  f.deps.readForecast=async (_, actual) => { assert.deepEqual(actual,before); return expected; };
  assert.equal((await inspectInitialForecast(f.env,f.deps)).passed,false);
  assert.equal(f.probe.requests,0);
  assert.equal(f.probe.connections,0);
  f.deps.verifyBefore=async () => true;
  const result = await inspectInitialForecast(f.env,f.deps);
  assert.deepEqual(result,{scope:'initial-admin-read-only-forecast',passed:true,inputs:{lythaus_admin:true},
    forecast:{roleId:pin.roleId,databaseId:f.target.databaseId,branchId:TARGET.branch,expected}});
  f.probe.delivery={no_application_authority:false};
  assert.equal((await inspectInitialForecast(f.env,f.deps)).passed,false);
});

test('forecast binds the before receipt to the exact owner-approved delivery run, job and digests', async () => {
  const env={GITHUB_REPOSITORY:'AsoraKK/Lythaus',GITHUB_REPOSITORY_ID:'1010752912',GITHUB_RUN_ID:'76543'};
  const identity={databaseId:'87dbkhprjh30',branchId:TARGET.branch,roleId:'a00000000000'};
  const before={source:'https://github.com/AsoraKK/Lythaus/actions/runs/12345',jobId:'54321',controlSha:'a'.repeat(40),
    workflow:'.github/workflows/lythaus-new-core-secret-preflight.yml',
    definitionSha256:DEFINITION,rawGrantSha256:BASE_GRANTS,globalAclSha256:'b'.repeat(64)};
  const proposal={...identity,profile:'initialAdminOnly',group:'lythaus_production_admin',before};
  const run={id:12345,repository:{id:1010752912},path:before.workflow,event:'workflow_dispatch',head_branch:'main',
    head_sha:before.controlSha,run_attempt:1,status:'completed',conclusion:'success',actor:{id:211295889},triggering_actor:{id:211295889}};
  const approvals=[{state:'approved',user:{id:211295889},environments:[{name:'production',id:18972418184}]}];
  const job={id:54321,run_id:12345,run_attempt:1,head_sha:before.controlSha,status:'completed',conclusion:'success',
    name:'Inspect initial production Admin (initial-production-admin-delivery)',
    steps:[{name:'Reviewed initial Admin before SHA-256 '+sourceDigest('before',identity,before),conclusion:'success'}]};
  const check=async (edit=()=>{}) => {
    const f=structuredClone({proposal,run,approvals,job});
    edit(f);
    const paths={'/actions/runs/12345':f.run,'/actions/runs/12345/approvals':f.approvals,'/actions/jobs/54321':f.job};
    return verifyForecastSource(env,f.proposal,identity,async path => paths[path]);
  };
  assert.equal(await check(),true);
  for (const edit of [f=>f.proposal.branchId='wrong',f=>f.proposal.roleId='other',f=>f.run.run_attempt=2,
    f=>f.job.head_sha='x'.repeat(40),f=>f.job.run_id=54321,f=>f.run.conclusion='failure',f=>f.approvals[0].state='rejected',
    f=>f.approvals[0].environments[0].id=99,f=>f.proposal.before.globalAclSha256='f'.repeat(64),
    f=>f.job.steps.push(f.job.steps[0])]) assert.equal(await check(edit),false);
});

test('initial grant forecast permits only its exact ACL projection', () => {
  const grantors={databaseGrantor:'postgres',schemaGrantor:'lythaus_migrations',columnGrantor:'lythaus_migrations'};
  const additions=initialAdditions(grantors);
  assert.equal(additions.length,42);
  assert.equal(new Set(additions.map(row => JSON.stringify(row))).size,42);
  assert.ok(additions.every(row => row[3] === 'lythaus_production_admin' && row[5] === false));
  assert.deepEqual(additions.filter(row => row[4] === 'INSERT' || row[4] === 'UPDATE')
    .map(row => row[1]),['scope','subject_hash','window_started_at','request_count','expires_at','request_count']
    .map(column => 'system.rate_limit_windows.'+column));
  const source=['identity','moderation','system'].map(object_name => ({kind:'schema',object_name,privileges:'{lythaus_migrations=UC/lythaus_migrations}'}));
  assert.match(forecastHistoricalRaw(source,grantors),/^[a-f0-9]{64}$/);
  assert.throws(() => forecastHistoricalRaw(source.slice(1),grantors),/ambiguous_pre_overlay_acl/);
});

test('the existing migration grantor requires both receipts, exact split ownership and matching read-only fingerprints', async () => {
  const f=fixture();
  const pin=f.target.managedProductionRoles.lythaus_admin;
  pin.grantSha256=null; pin.graphSha256=null;
  const after={definitionSha256:DEFINITION,rawGrantSha256:'a'.repeat(64),globalAclSha256:'b'.repeat(64)};
  f.target.initialAdminOverlayProposal={before:{},after};
  const env={...f.env,LYTHAUS_NEW_CORE_MIGRATION_DATABASE_URL:'postgresql://lythaus_migrations.'+
    TARGET.branch+':fixture@fixture.invalid/postgres?sslmode=verify-full'};
  const expected={...after,databaseGrantor:'postgres',schemaGrantor:'lythaus_migrations',columnGrantor:'lythaus_migrations'};
  const phases=[];
  f.deps.verifySource=async (_env,_proposal,_identity,_read,phase='before')=>{
    phases.push(phase);
    return phase !== 'after';
  };
  assert.equal((await inspectInitialMigrationGrantor(env,f.deps)).passed,false);
  assert.deepEqual(phases,['before','after']);
  assert.equal(f.probe.requests,0);
  const queries=[];
  let scoped=true;
  f.deps.verifySource=async ()=>true;
  f.deps.readForecast=async ()=>expected;
  f.deps.createClient=async config=>{
    assert.equal(config.ssl.rejectUnauthorized,true);
    return {on(){},async connect(){},async end(){},connection:{stream:{}},async query(sql) {
      queries.push(sql);
      if(sql.includes('AS scoped_migration_owner')) return {rows:[{primary_session:true,scoped_migration_owner:scoped}]};
      assert.ok(['BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY','ROLLBACK'].includes(sql));
      return {rows:[]};
    }};
  };
  const receipt=await inspectInitialMigrationGrantor(env,f.deps);
  assert.equal(receipt.passed,true);
  assert.equal(receipt.owner,'lythaus_migrations');
  assert.equal(receipt.forecastDigest,sourceDigest('after',receipt.identity,after));
  assert.equal(queries[0],'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  assert.equal(queries.at(-1),'ROLLBACK');
  for (const change of [actual=>actual.schemaGrantor='postgres',actual=>actual.columnGrantor='other',
    actual=>actual.globalAclSha256='c'.repeat(64)]) {
    const drift=structuredClone(expected);
    change(drift);
    f.deps.readForecast=async ()=>drift;
    assert.equal((await inspectInitialMigrationGrantor(env,f.deps)).passed,false);
  }
  f.deps.readForecast=async ()=>expected;
  scoped=false;
  assert.equal((await inspectInitialMigrationGrantor(env,f.deps)).passed,false);
  assert.equal((await inspectInitialMigrationGrantor({...env,LYTHAUS_NEW_CORE_MIGRATION_DATABASE_URL:f.env[secrets[0]]},f.deps)).passed,false);
});

test('the baseline rejects a missing snapshot or a changed historical grant fingerprint',async () => {
  const historical = {
    async schemaDefinitionFingerprint() { return {sha256:DEFINITION}; },
    async schemaGrantFingerprint(client) {
      const {rows} = await client.query('fixture acl');
      return {sha256:createHash('sha256').update(JSON.stringify(rows)).digest('hex')};
    },
  };
  for (const snapshot of [false,true]) {
    const client = {async query(sql) {
      return {rows:sql === 'fixture acl' ? [{kind:'synthetic'}] : [{snapshot}]};
    }};
    await assert.rejects(readPreOverlayBaseline(client,historical),
      snapshot ? /historical_grant_baseline_mismatch/ : /read_only_snapshot_required/);
  }
});
