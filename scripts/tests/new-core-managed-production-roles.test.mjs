import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { inspectInitialPrivateDelivery } from '../ci/new-core-managed-production-roles.mjs';
import { BASE_GRANTS, DEFINITION, readPreOverlayBaseline, verifyPrivateCustody } from '../ci/new-core-initial-admin-overlay.mjs';
import { TARGET } from '../ci/lythaus-new-core-isolation-review.mjs';
import { branchQualifiedDatabaseTarget } from '../ci/planetscale-0021-target-identity.mjs';

const labels = ['lythaus_admin','lythaus_privacy','lythaus_runtime','lythaus_jobs'];
const secrets = ['PRODUCTION_ADMIN','PRIVACY','RUNTIME','JOBS'].map(name => 'LYTHAUS_NEW_CORE_' + name + '_DATABASE_URL');
function fixture() {
  const env = {PLANETSCALE_API_TOKEN:'fixture:fake'};
  const records = new Map();
  const target = {database:'lythaus-new-core',databaseId:'87dbkhprjh30',branchId:TARGET.branch,originSha256:TARGET.origin,
    productionAdminDiagnostic:{managedRoleId:'a00000000000'},managedProductionRoles:{},isolatedSchemaPhase:'clean-install',
    initialAdminGrantReceipt:null,initialAdminPrivateDelivery:{databaseId:'87dbkhprjh30',branchId:TARGET.branch,roleId:'a00000000000',
      custodianGitHubUserId:'211295889',destination:'production/LYTHAUS_NEW_CORE_PRODUCTION_ADMIN_DATABASE_URL',
      privateIssuanceAndDeliveryAttested:true,attestationBodySha256:'a'.repeat(64),review:'https://github.com/AsoraKK/Lythaus/pull/1#pullrequestreview-123'}};
  const probe = {requests:0, connections:0, reads:0, peer:true, receipt:true, inventory:{}, contract:{}, target:true};
  const database = {id:target.databaseId,name:target.database,kind:'postgresql'};
  const branch = {id:TARGET.branch,name:'main',production:true,ready:true};
  for (const [index,label] of labels.entries()) {
    const roleId = 'a0000000000' + index;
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
