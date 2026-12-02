import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { belongsToInspectionJob, inspectManagedProductionRoles, inspectInitialProductionAdmin, inspectInitialPrivateDelivery, inspectInitialForecast } from '../ci/new-core-managed-production-roles.mjs';
import { BASE_GRANTS, DEFINITION, GROUP, exactInitialCatalog, initialAdditions, isolatedSchemaForPhase, readPreOverlayBaseline, sourceDigest, validInitialReceipt, verifyInitialSources, verifyPrivateCustody } from '../ci/new-core-initial-admin-overlay.mjs';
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
    const login = new URL(config.connectionString).username.split('.')[0];
    const label = labels.find(name => 'pscale_api_' + target.managedProductionRoles[name]?.roleId === login);
    probe.connections++;
    return {on(){}, async connect(){}, async end(){}, connection:{stream:{}}, async query(sql,params) {
      const physical = label === 'lythaus_admin' ? GROUP : label;
      if (sql.includes('AS no_application_authority')) return {rows:[{primary_session:true,clean_login:true,no_application_authority:true,...probe.delivery}]};
      if (sql.includes('candidate_login_sha256')) return {rows:[{role_class:physical,candidate_login_sha256:createHash('sha256').update(login).digest('hex'),
        class_parent_edges:'0',class_owned_objects:'0',candidate_assumable_roles:'0',candidate_owned_objects:'0',candidate_direct_acl_dependencies:'0',
        candidate_default_acls:'0',role_settings:'0',user_mappings:'0',class_present:true,class_restricted:true,candidate_restricted:true,
        inherit_only_edge:true,candidate_parent_edges:'1',representative_read:true,membership_insert_or_update:false,audit_update:false,
        bootstrap_execute:false,membership_delete:label==='lythaus_privacy',audit_delete:label==='lythaus_privacy',
        credential_hash_read:['lythaus_jobs','lythaus_runtime'].includes(label),legal_hold_table_read:label==='lythaus_privacy',...probe.inventory}]};
      if (sql.includes('AS graph_sha256')) {
        assert.deepEqual(params,[login,physical,TARGET.branch]);
        return {rows:[{primary_session:true,candidate_boundary:true,class_boundary:true,
          grant_sha256:'2'.repeat(64),graph_sha256:'1'.repeat(64),...probe.contract}]};
      }
      if (sql.endsWith('LIMIT 0')) { probe.reads++; return {rowCount:0}; }
      assert.ok(['BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY','ROLLBACK'].includes(sql)); return {rows:[]};
    }};
  }};
  return {env,deps,target,probe,records,branch,database};
}

test('exact provider, TLS, session, grant and class checks precede all five zero-row reads',async () => {
  const f = fixture();
  assert.deepEqual(await inspectManagedProductionRoles(f.env,f.deps),{passed:true,inputs:Object.fromEntries(labels.map(role=>[role,true]))});
  assert.equal(f.probe.requests,6); assert.equal(f.probe.connections,4); assert.equal(f.probe.reads,5);
});
test('incomplete, swapped, duplicate and reserved pins stop before contacting a provider',async () => {
  for (const change of [f=>{f.target.databaseId='wrong';},f=>{f.target.managedProductionRoles.lythaus_runtime=null;},
    f=>{f.target.managedProductionRoles.lythaus_admin=f.target.managedProductionRoles.lythaus_jobs;},
    f=>{f.target.managedProductionRoles.lythaus_jobs.roleId='1rggg2c6gwtc';},f=>{f.target.managedProductionRoles.lythaus_jobs.grantSha256=null;},
    f=>{f.target.productionAdminDiagnostic.managedRoleId='a00000000002';}]) {
    const f=fixture(); change(f); assert.equal((await inspectManagedProductionRoles(f.env,f.deps)).passed,false); assert.equal(f.probe.requests,0);
  }
});

function initialReceipt(roleId) {
  return {profile:'initialAdminOnly',group:GROUP,databaseId:'87dbkhprjh30',
    branchId:TARGET.branch,roleId,databaseGrantor:'postgres',schemaGrantor:'lythaus_migrations',
    columnGrantor:'lythaus_migrations',
    before:{definitionSha256:DEFINITION,rawGrantSha256:BASE_GRANTS,globalAclSha256:'b'.repeat(64),source:'https://github.com/AsoraKK/Lythaus/actions/runs/11',
      controlSha:'a'.repeat(40),jobId:'111',workflow:'.github/workflows/lythaus-new-core-secret-preflight.yml'},
    after:{definitionSha256:DEFINITION,rawGrantSha256:'c'.repeat(64),globalAclSha256:'d'.repeat(64),source:'https://github.com/AsoraKK/Lythaus/actions/runs/22',
      controlSha:'b'.repeat(40),jobId:'222',workflow:'.github/workflows/lythaus-new-core-secret-preflight.yml'}};
}
test('initial Admin accepts exactly one private SQL destination and cannot satisfy the four-role operation',async () => {
  const f=fixture(), pin=f.target.managedProductionRoles.lythaus_admin;
  for (const [i,label] of labels.entries()) if(i){ f.target.managedProductionRoles[label]=null; delete f.env[secrets[i]]; }
  f.target.initialAdminGrantReceipt=initialReceipt(pin.roleId);
  f.target.isolatedSchemaPhase='initial-admin-only';
  f.deps.matchesOverlay=async (_client,receipt,id) => receipt===f.target.initialAdminGrantReceipt && id===pin.roleId;
  f.deps.verifySources=async ()=>true;
  f.deps.matchesReceipt=async ()=>{throw Error('historical-only check cannot authorize the overlay');};
  assert.deepEqual(await inspectInitialProductionAdmin(f.env,f.deps),{scope:'initial-admin-only',passed:true,inputs:{lythaus_admin:true}});
  assert.equal(f.probe.connections,1); assert.equal(f.probe.requests,3); assert.equal(f.probe.reads,2);
  assert.deepEqual(await inspectManagedProductionRoles(f.env,f.deps),{passed:false,inputs:{}});
  f.probe.inventory.role_class='lythaus_admin';
  assert.equal((await inspectInitialProductionAdmin(f.env,f.deps)).passed,false);
  delete f.probe.inventory.role_class;
  f.deps.matchesOverlay=async ()=>false;
  assert.equal((await inspectInitialProductionAdmin(f.env,f.deps)).passed,false);
  f.target.initialAdminGrantReceipt.before.rawGrantSha256='0'.repeat(64);
  const calls=f.probe.requests;
  assert.equal((await inspectInitialProductionAdmin(f.env,f.deps)).passed,false);
  assert.equal(f.probe.requests,calls);
});

test('private delivery requires custody evidence, a primary zero-authority session and untouched baseline',async () => {
  const f=fixture(), pin=f.target.managedProductionRoles.lythaus_admin;
  pin.grantSha256=null; pin.graphSha256=null;
  const baseline={definitionSha256:DEFINITION,rawGrantSha256:BASE_GRANTS,globalAclSha256:'b'.repeat(64)};
  f.deps.preOverlayBaseline=async ()=>baseline;
  assert.deepEqual(await inspectInitialPrivateDelivery(f.env,f.deps),{scope:'initial-admin-private-delivery',passed:true,
    inputs:{lythaus_admin:true},privateDelivery:{roleId:pin.roleId,databaseId:f.target.databaseId,branchId:TARGET.branch,baseline}});
  assert.equal(f.probe.reads,0); assert.equal(f.probe.connections,1);
  assert.equal((await inspectInitialProductionAdmin(f.env,f.deps)).passed,false);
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

test('both global projections and all six parts of each allowed grant are pinned',async () => {
  const id='a00000000000', receipt=initialReceipt(id);
  const catalog={full_sha256:receipt.after.globalAclSha256,projected_sha256:receipt.before.globalAclSha256,additions:initialAdditions(receipt)};
  assert.equal(validInitialReceipt(receipt,id),true);
  assert.equal(exactInitialCatalog(catalog,receipt),true);
  assert.equal(catalog.additions.length,42);
  for (const [i,value] of ['routine','unexpected_table','wrong_grantor','another_grantee','DELETE',true].entries()) {
    const changed=structuredClone(catalog);
    changed.additions[0][i]=value;
    assert.equal(exactInitialCatalog(changed,receipt),false);
  }
  for (const field of ['full_sha256','projected_sha256']) assert.equal(exactInitialCatalog({...catalog,[field]:'0'.repeat(64)},receipt),false);
  for (const change of [r=>r.before.rawGrantSha256='0'.repeat(64),r=>r.after.rawGrantSha256=BASE_GRANTS,
    r=>r.before.source=r.after.source,r=>r.after.source='https://example.com/22',r=>r.before.definitionSha256='0'.repeat(64),
    r=>r.profile='relations',r=>r.branchId='another',r=>r.roleId='1rggg2c6gwtc',r=>r.columnGrantor='wrong',
    r=>r.after.globalAclSha256=null]) {
    const changed=structuredClone(receipt);change(changed);assert.equal(validInitialReceipt(changed,id),false);
  }
  const gate=()=>{throw Error('historical fallback forbidden');};
  assert.equal(await isolatedSchemaForPhase({}, {isolatedSchemaPhase:'unknown'},null,gate),false);
  assert.equal(await isolatedSchemaForPhase({}, {isolatedSchemaPhase:'initial-admin-only',managedProductionRoles:{}},null,gate),false);
  assert.equal(await isolatedSchemaForPhase({}, {isolatedSchemaPhase:'clean-install'},null,()=>true),true);
});

test('protected metadata binds both before and forecast to explicit job, commit, approval and digest',async () => {
  const receipt=initialReceipt('a00000000000'), env={GITHUB_REPOSITORY:'AsoraKK/Lythaus'};
  const data=new Map();
  for (const phase of ['before','after']) {
    const record=receipt[phase], id=Number(record.source.split('/').at(-1)), path='/actions/runs/'+id;
    data.set(path,{id,repository:{id:1010752912},path:record.workflow,event:'workflow_dispatch',head_sha:record.controlSha,
      head_branch:'main',run_attempt:1,status:'completed',conclusion:'success',actor:{id:211295889},triggering_actor:{id:211295889}});
    data.set(path+'/approvals',[{state:'approved',user:{id:211295889},environments:[{name:'production',id:18972418184}]}]);
    data.set('/actions/jobs/'+record.jobId,{id:Number(record.jobId),run_id:id,run_attempt:1,head_sha:record.controlSha,status:'completed',
      name:'Inspect initial production Admin (initial-production-admin-'+(phase==='before'?'delivery':'forecast')+')',conclusion:'success',
      steps:[{name:'Reviewed initial Admin '+phase+' SHA-256 '+sourceDigest(phase,receipt,record),conclusion:'success'}]});
  }
  const read=async path=>data.get(path);
  assert.equal(await verifyInitialSources(env,receipt,read),true);
  for (const alter of [r=>r.before.globalAclSha256='7'.repeat(64),r=>r.after.rawGrantSha256='1'.repeat(64),
    r=>r.before.controlSha='9'.repeat(40),r=>r.after.jobId=r.before.jobId]) {
    const changed=structuredClone(receipt);alter(changed);assert.equal(await verifyInitialSources(env,changed,read),false);
  }
  const job=data.get('/actions/jobs/222'); job.run_attempt=2;
  assert.equal(await verifyInitialSources(env,receipt,read),false);
  job.run_attempt=1;data.get('/actions/runs/22/approvals')[0].environments=[];
  assert.equal(await verifyInitialSources(env,receipt,read),false);
});

test('forecast requires confirmed before evidence, consumes no other login and cannot qualify an overlay',async()=>{
  const f=fixture(), pin=f.target.managedProductionRoles.lythaus_admin;
  pin.grantSha256=null;pin.graphSha256=null;
  f.target.initialAdminOverlayProposal=initialReceipt(pin.roleId);
  delete f.target.initialAdminOverlayProposal.after;
  f.deps.verifySources=async (_env,receipt,_read,beforeOnly)=>receipt===f.target.initialAdminOverlayProposal && beforeOnly===true;
  const expected={definitionSha256:DEFINITION,rawGrantSha256:'c'.repeat(64),globalAclSha256:'d'.repeat(64)};
  f.deps.preOverlayBaseline=async (_client,_readers,proposal)=>{assert.equal(proposal,f.target.initialAdminOverlayProposal);return expected;};
  assert.deepEqual(await inspectInitialForecast(f.env,f.deps),{scope:'initial-admin-read-only-forecast',passed:true,
    inputs:{lythaus_admin:true},forecast:{roleId:pin.roleId,databaseId:f.target.databaseId,branchId:TARGET.branch,expected}});
  assert.equal(f.probe.reads,0);assert.equal(f.probe.connections,1);
  assert.equal((await inspectInitialProductionAdmin(f.env,f.deps)).passed,false);
  f.deps.verifySources=async ()=>false;
  assert.equal((await inspectInitialForecast(f.env,f.deps)).passed,false);assert.equal(f.probe.connections,1);
});
test('displaced primary, SQL URLs, TLS, provider roles, fingerprints and authority drift cannot qualify',async () => {
  for (const change of [f=>{f.branch.id='wrong';},f=>{f.database.id='wrong';},f=>{f.records.values().next().value.inherited_roles=['admin'];},
    f=>{f.records.values().next().value.expired=true;},f=>{f.records.values().next().value.name='lythaus-isolated-admin';},
    f=>{f.env[secrets[0]]=f.env[secrets[3]];},f=>{f.env[secrets[0]]=f.env[secrets[0]].replace('verify-full','disable');},
    f=>{f.probe.peer=false;},f=>{f.probe.target=false;},f=>{f.probe.receipt=false;},
    ...['class_owned_objects','candidate_assumable_roles','candidate_direct_acl_dependencies','candidate_owned_objects','role_settings','user_mappings']
      .map(key=>f=>{f.probe.inventory[key]='1';}),
    ...['bootstrap_execute','membership_insert_or_update','membership_delete','audit_delete','audit_update','credential_hash_read'].map(key=>f=>{f.probe.inventory[key]=true;}),
    ...['primary_session','candidate_boundary','class_boundary'].map(key=>f=>{f.probe.contract[key]=false;}),
    ...['grant_sha256','graph_sha256'].map(key=>f=>{f.probe.contract[key]='0'.repeat(64);})]) {
    const f=fixture(); change(f); const report=await inspectManagedProductionRoles(f.env,f.deps);
    assert.deepEqual(report,{passed:false,inputs:{}}); assert.equal(f.probe.reads,0);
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

test('unissued main pins stop before GitHub, provider, secret and database access', async () => {
  const calls = [];
  const blocked = async () => { calls.push(true); throw Error('forbidden'); };
  const report = await inspectInitialPrivateDelivery({}, {verifyCustody:blocked,fetchImpl:blocked,createClient:blocked});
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

test('only the protected delivery job can verify private delivery or emit its receipt', () => {
  const jobs = {
    'initial-production-admin-delivery':'inspect-initial-production-admin',
    'initial-production-admin':'inspect-initial-production-admin-grants',
    'initial-production-admin-forecast':'inspect-initial-production-admin-grants',
    'managed-production-roles':'inspect-managed-production-roles',
  };
  for (const [operation,expected] of Object.entries(jobs)) {
    for (const job of [...new Set(Object.values(jobs)),undefined,'verify-gate']) {
      assert.equal(belongsToInspectionJob(operation,job),job === expected);
    }
  }
  assert.equal(belongsToInspectionJob('unknown',undefined),false);
});
