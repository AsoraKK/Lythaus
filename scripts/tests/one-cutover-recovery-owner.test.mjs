import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash,createHmac,randomUUID } from 'node:crypto';
import { SignJWT,createLocalJWKSet,generateKeyPair,exportJWK } from 'jose';
import { digest } from '../recovery/native-integrity.mjs';
import { restrictedOwnerEntry } from '../owner-check/restricted-entry.mjs';
import { casesSql } from '../../apps/lythaus-admin-api/src/owner-cases.ts';
import { ownerReadLock } from '../../apps/lythaus-admin-api/src/owner-check.ts';
import { SUBJECT_DIAGNOSTIC_SQL, SUBJECT_DIAGNOSTIC_SESSION_SQL } from '../../apps/lythaus-admin-api/src/solo-recovery/subject-diagnostic.ts';
import { registeredReview,requireReassessment } from '../ci/new-core-review-evidence.mjs';
import { spawnSync } from 'node:child_process';
import { checkManifest,checkConfig } from '../ci/new-core-release-guard.mjs';
import { pins } from '../ci/new-core-candidates.mjs';
import { verifyRun,verifySuccessor,verifyFinalMeasurement,verifyIngressAndWorkflows,verifyReview,originalEvidence,boundCandidates,
  verifyFenceChanges,verifyFenceSettings,verifyCanonicalAccess,repairSource } from '../ci/new-core-owner-review.mjs';

const now=Date.now();
const iso=offset=>new Date(now+offset).toISOString();
const sha='a'.repeat(40),h='b'.repeat(64),main='xwkb9quljkzd';
const scenario={kind:'AI_TECHNICAL',humanApproval:false,reviewedAt:'2026-12-20T16:10:00.000Z',
  packetSha256:'bb5f6705ed5bd50bdce1e862e2a6076410fbf42929b66548c506bdafee7a467c',openBlockers:0,findingsSha256:h,dispositionSha256:h};
const email='owner@example.org';
const anchor=Date.parse('2026-12-20T17:00:00.000Z');
const versions={admin:randomUUID()};
test('only the exact preceding repair runs retain their original approval source',()=>{
  const source='6001852b9c8fcf1d6ace9e0ed9e48b9e1dce2169';
  assert.equal(repairSource('decision',50715734761,sha),source);
  assert.equal(repairSource('access',50716769874,sha),source);
  for(const [operation,id] of [['access',50715734761],['decision',50716769874],['access',50715739289],['stage',50716058250]])
    assert.equal(repairSource(operation,id,sha),sha);
});
const plan={scope:'owner_only_new_core',sha,releaseRunId:81,auditRunId:82,ownerTestingOnly:true,
  publicTraffic:false,migrationRequired:false,independentRecovery:'OUTSTANDING',successorRestored:false,
  successorId:'abcdefghijkl',successorStartedAt:iso(-180000),successorExpiresAt:iso(120000),
  nativeDigest:'dcff1081799a5534cdbea9e46b462e4cad5dd3b5c60e5bae64fdeb03060037d4',
  retentionDigest:'d701223bf13c8b87bcf5f24a4e79ba331607a6c15c01d86dadd311d169519ca9',
  reviewDigest:digest(scenario),acceptSuccessorRisk:true,approvedAt:iso(-30000),expiresAt:iso(60000),
  team:'test.cloudflareaccess.com',audience:h,versions,
  ownerPin:createHash('sha256').update('lythaus:owner-panel:v1:'+sha+':'+email).digest('hex')};
const env={GITHUB_SHA:sha,GITHUB_RUN_ATTEMPT:'1',GITHUB_RUN_ID:'81',WORKER_VERSION:{id:versions.admin,tag:sha},
  ACCESS_SUBJECT_HMAC_KEY:randomUUID(),DB_ADMIN_FRESH:'admin',DB_PRIVACY_FRESH:'privacy'};

test('the recorded AI review remains a hold even when an input claims zero blockers',()=>{
  const actual=registeredReview();
  assert.equal(actual.openBlockers,7);
  assert.equal(actual.humanApproval,false);
  assert.throws(()=>registeredReview(Buffer.from(JSON.stringify({...actual,openBlockers:0}))),/unreviewed_record/);
  const child=spawnSync(process.execPath,['scripts/ci/new-core-review-evidence.mjs','--release'],{encoding:'utf8'});
  assert.equal(child.status,1);
  assert.match(child.stderr,/review_evidence_open_blockers/);
});

test('review cannot authorize a release or reuse a migration, stale AI assessment or human placeholder',()=>{
  const r={...plan,approvedAt:new Date(anchor-60000).toISOString(),expiresAt:new Date(anchor+60000).toISOString()};
  assert.equal(verifyReview(r,scenario,env,anchor),anchor+60000);
  for (const change of [{sha:'e'.repeat(40)},{scope:'public'},{publicTraffic:true},{ownerTestingOnly:false},
    {independentRecovery:'VERIFIED'},{successorRestored:true},{migrationRequired:true},{auditRunId:81},
    {migrationRunId:82},{expiresAt:r.approvedAt},{expiresAt:new Date(anchor+86400000).toISOString()},
    {acceptSuccessorRisk:false},{nativeDigest:h},{retentionDigest:h}])
    assert.throws(()=>verifyReview({...r,...change},scenario,env,anchor));
  for (const change of [{humanApproval:true},{kind:'human'},{openBlockers:1},{packetSha256:h},
    {reviewedAt:r.expiresAt},{reviewedAt:'2026-02-30T16:10:00Z'}]) {
    const review={...scenario,...change};
    assert.throws(()=>verifyReview({...r,reviewDigest:digest(review)},review,env,anchor));
  }
  assert.throws(()=>verifyReview(r,scenario,{...env,GITHUB_RUN_ATTEMPT:'2'},anchor));
  assert.throws(()=>originalEvidence({integrityMatched:true},{}),/archived_evidence/);
  assert.throws(()=>requireReassessment({},scenario),/evidence_bytes/);
  assert.throws(()=>requireReassessment({native:Buffer.alloc(10882),findings:Buffer.alloc(1),
    disposition:Buffer.alloc(1),record:Buffer.from(JSON.stringify(scenario))},scenario),/evidence_native/);
  assert.throws(()=>checkConfig(),/activation_not_authorized/);
});

test('only the exact protected first-attempt audit can substitute for an unnecessary migration',()=>{
  const actor={id:211295889},flow='planetscale-account-audit';
  const run={id:82,head_sha:sha,head_branch:'main',repository:{id:1010752912},actor,triggering_actor:actor,
    event:'workflow_dispatch',path:'.github/workflows/'+flow+'.yml',status:'completed',conclusion:'success',run_attempt:1};
  const reviews=[{user:actor,state:'approved',environments:[{name:'production',id:18972418184}]}];
  const check=(change={},approval=reviews)=>verifyRun({...run,...change},approval,82,sha,flow);
  check();
  for(const change of [{id:83},{path:'.github/workflows/planetscale-production-migrations.yml'},
    {head_sha:'a'},{run_attempt:2},{event:'push'},{conclusion:'failure'},{actor:{id:42}}]) assert.throws(()=>check(change));
  assert.throws(()=>check({},[]));
  assert.throws(()=>verifyRun(run,reviews,82,sha,flow,'different'));
});

test('finite successor remains separate and unexplained write or permission drift blocks review',()=>{
  const branch={id:main,name:'main',kind:'postgresql',production:true,state:'ready',ready:true,
    deleted_at:null,deletion_protected:true};
  const marker={branch:main,tables:102,sequences:0,inventorySha256:h,snapshotAt:iso(-1),
    facts:{schema:h,migrations:h,acl:h,counts:{ins:'31',upd:'7',del:'0',boot:iso(-600000),reset:null}}};
  const replacement={id:plan.successorId,started:plan.successorStartedAt,completed:iso(-150000),
    expires:plan.successorExpiresAt,bytes:125,logicalBytes:1234,volume:26*2**30};
  const history={marker:{...marker,snapshotAt:iso(-200000)},restoredId:'xyz123xyz123',verifiedAt:iso(-240000),replacement};
  const backup={id:replacement.id,started_at:replacement.started,completed_at:replacement.completed,expires_at:replacement.expires,
    size:125,uncompressed_size:1234,pvc_size:replacement.volume,database_branch:branch,state:'success',
    required:false,emergency:false,protected:false,deleted_at:null};
  const check=(patch={},current=marker,end=now+60000)=>verifySuccessor(history,branch,{...backup,...patch},current,now,end);
  assert.equal(check().successorRestored,false);
  const approved='c'.repeat(64);
  const changed=(extra={})=>verifySuccessor({...history,decisionRead:{acl:approved}},branch,backup,
    {...marker,facts:{...marker.facts,acl:approved,beforeDecisionRead:h,...extra}},now,now+60000);
  assert.equal(changed().successorRestored,false);
  assert.throws(()=>changed({acl:h}),/unreviewed_permissions/);
  assert.throws(()=>changed({beforeDecisionRead:approved}),/unreviewed_permissions/);
  assert.throws(()=>changed({counts:{...marker.facts.counts,upd:'8'}}),/writer_activity/);
  assert.throws(()=>changed({schema:approved}),/schema_drift/);
  const last={...marker,snapshotAt:iso(0)};
  const final=m=>verifyFinalMeasurement(history,branch,backup,marker,m,now,now+60000);
  assert.equal(final(last).successorRestored,false);
  assert.throws(()=>final(marker),/fresh_marker/);
  assert.throws(()=>final({...last,facts:{...last.facts,counts:{...last.facts.counts,ins:'32'}}}),/writer_activity/);
  for(const change of [{id:history.restoredId},{database_branch:{...branch,id:'different'}},{state:'running'},
    {expires_at:iso(1e11)},{protected:true},{size:126},{required:true}]) assert.throws(()=>check(change));
  assert.throws(()=>check({},marker,now+120000));
  for (const patch of [{migrations:'x'},{schema:'x'},{acl:'x'},{counts:{...marker.facts.counts,reset:iso(-1)}},
    {counts:{...marker.facts.counts,upd:'8'}}]) assert.throws(()=>check({},{...marker,facts:{...marker.facts,...patch}}));
  assert.throws(()=>check({},{...marker,inventorySha256:'c'.repeat(64)}));
});

test('all six assignments require four distinct physical candidates and unchanged fence evidence',()=>{
  const workers=checkManifest().workers;
  const versions=Object.fromEntries(pins.slice(0,4).map(p=>[p.id,randomUUID()]));
  const items=boundCandidates(versions,workers);
  assert.equal(items.flatMap(v=>Object.keys(v.bindings)).length,6);
  assert.equal(items[1].logical,pins[4].name);
  assert.equal(items[1].id,pins[1].id);
  const swapped={...versions,[pins[4].id]:versions[pins[1].id]};
  delete swapped[pins[1].id];
  assert.throws(()=>boundCandidates(swapped,workers));
  for(const item of items) for(const key of Object.keys(item.bindings)) {
    const copy=structuredClone(workers);
    copy[item.logical][key]='0'.repeat(32);
    assert.throws(()=>boundCandidates(versions,copy));
  }
  assert.throws(()=>verifyFenceChanges([]));
  assert.throws(()=>verifyFenceChanges([{raw:{method:'DELETE'}}]));
  assert.throws(()=>verifyFenceSettings({rules:[]},[]));
});

test('canonical Access requires the same owner and one time-bounded, configured service identity',async()=>{
  const id=randomUUID(),clientId=randomUUID();
  const apps=['2d440b64-6cde-48d7-b3cb-132129ee036f','fa6906cc-3daf-4beb-82b5-143e708eca0d'].map((id,i)=>({
    id,domain:(i?'admin-api':'admin')+'.lythaus.co',aud:i?'c'.repeat(64):h,type:'self_hosted',
  }));
  const rules=[
    {decision:'allow',precedence:1,include:[{email:{email}}]},
    {decision:'non_identity',precedence:2,include:[{service_token:{token_id:id}}]},
    {decision:'deny',precedence:3,include:[{everyone:{}}]},
  ];
  const stamp=delta=>new Date(anchor+delta).toISOString();
  const token={id,client_id:clientId,enabled:true,updated_at:stamp(-1000),expires_at:stamp(120000)};
  const verify=async(overrides={})=>verifyCanonicalAccess(async(stage,path,body)=>{
    assert.equal(body,undefined);
    if(stage==='canonical_apps') return overrides.apps??apps;
    if(stage==='canonical_policies') return path.includes(apps[0].id)?rules:overrides.rules??rules;
    assert.equal(stage,'canonical_token');
    assert.ok(path.endsWith('/service_tokens/'+id));
    return {...token,...overrides.token};
  },email,overrides.clientId??clientId,anchor+60000,anchor);
  assert.deepEqual(await verify(),{audiences:apps.map(a=>a.aud).join(','),serviceDigest:digest([id,token.updated_at,token.expires_at])});
  for(const token of [{enabled:false},{id:randomUUID()},{updated_at:'2026-08-23T20:20:44Z'},
    {updated_at:stamp(1)},{expires_at:stamp(60000)},{expires_at:null},{updated_at:'invalid'}])
    await assert.rejects(verify({token}),/canonical_credential/);
  for(const clientId of ['',randomUUID()]) await assert.rejects(verify({clientId}),/canonical_credential/);
  for(const alias of ['*.lythaus.co','admin.lythaus.co/other','admin-*.lythaus.co']){
    await assert.rejects(verify({apps:[...apps,{destinations:[{uri:alias}]}]}),/canonical_owner/);
  }
  await assert.rejects(verify({apps:apps.map(a=>({...a,aud:h}))}),/canonical_audiences/);
  const [allow,service,deny]=rules;
  for(const changed of [[allow,deny],[allow,service,deny,{decision:'bypass'}],
    [{...allow,include:[{email:{email:'other@example.org'}}]},service,deny],
    [allow,{...service,include:[{service_token:{token_id:randomUUID()}}]},deny],
    [allow,{...service,include:[...service.include,{everyone:{}}]},deny],
    [allow,{...service,enabled:false},deny],[allow,{...service,precedence:1},deny],
    [allow,{...service,precedence:4},deny]])
    await assert.rejects(verify({rules:changed}),/canonical_(owner|service)/);
});

test('pre-transition readback admits only the fenced route, domain and idle Workflow inventory',async()=>{
  const inventory={
    routes:[{pattern:'admin.lythaus.co/api/admin/*',script:pins[4].name},
      {pattern:'admin.lythaus.co/api/admin/production-auth-acceptance/*',script:pins[3].name},
      {pattern:'admin-new-core-test.lythaus.co/*',script:pins[1].name}],
    domains:[{hostname:'api.lythaus.co',service:pins[0].name},{hostname:'admin-api.lythaus.co',service:pins[4].name}],
    workflows:['account-delete','account-export','appeal-lifecycle','backup-validation','retention-cleanup']
      .map(n=>({name:'lythaus-'+n+'-dev'})),
    instances:[{status:'complete'}],
  };
  const verify=change=>verifyIngressAndWorkflows(async(stage,path,body)=>{
    assert.equal(body,undefined);
    return change[stage]??inventory[stage];
  });
  await verify({});
  for(const key of ['routes','domains','workflows']) {
    await assert.rejects(verify({[key]:[]}));
    await assert.rejects(verify({[key]:[...inventory[key],inventory[key][0]]}));
  }
  for(const status of ['running','queued','waiting','paused','waitingForPause','unknown'])
    await assert.rejects(verify({instances:[{status}]}),/workflow_activity/);
});

test('signed owner only, no anonymous service, direct API, enrollment or background fallback',async t=>{
  const {publicKey,privateKey}=await generateKeyPair('RS256');
  const keys=createLocalJWKSet({keys:[await exportJWK(publicKey)]});
  const epoch=Math.floor(now/1000);
  const jwt=(patch={})=>new SignJWT({iss:'https://'+plan.team,aud:[h],email,sub:'stable-subject',type:'app',
    iat:epoch,exp:epoch+300,...patch}).setProtectedHeader({alg:'RS256'}).sign(privateKey);
  const valid=await jwt(),host='https://admin.lythaus.co',path='/api/admin/moderation/cases';
  const request=(token=valid,url=host+path,headers={})=>new Request(url,{headers:{'cf-access-jwt-assertion':token,...headers}});
  const member={role:'administrator',active:true,revoked:false,principal_deleted:false,principal_status:'locked',
    bootstrap_principal:true,binding_checksum:createHash('sha256').update(
      createHmac('sha256',env.ACCESS_SUBJECT_HMAC_KEY).update('stable-subject').digest()).digest('hex')};
  let calls=0,rolledBack=0;
  const run=(hook=()=>{})=>async(binding,work)=>{
    const statements=[];
    try {
      const data=await work({async query(sql){
        statements.push(sql);
        await hook(sql);
        if (sql.startsWith('SET ')) return {};
        if(sql===SUBJECT_DIAGNOSTIC_SESSION_SQL){
          const role=binding==='admin'?'pscale_api_llz7lfnin3rf':'pscale_api_vh7k6gc2ep8n';
          return {rowCount:1,rows:[{current_user:role,session_user:role,database_name:'postgres',
            transaction_read_only:'on',branch_primary:true}]};
        }
        if(sql===SUBJECT_DIAGNOSTIC_SQL)return {rowCount:1,rows:[member]};
        if(sql===ownerReadLock)return {rowCount:1,rows:[{admitted:true}]};
        if(sql===casesSql){calls++;return {rows:[]};}
        if(sql==='SELECT current_timestamp AS database_time')return {rows:[{}]};
        if(sql==='SELECT 1 FROM privacy.legal_holds WHERE active LIMIT 1')return {rows:[]};
        throw Error('unapproved_query');
      }});
      assert.deepEqual(statements.slice(0,3),['SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY',
        "SET LOCAL transaction_timeout='4s'","SET LOCAL statement_timeout='3s'"]);
      return data;
    } catch(e) {rolledBack++;throw e;}
  };
  const gate=(service='admin',change={},hook)=>restrictedOwnerEntry(service,{...plan,...change},run(hook),keys);
  const owner=gate(),response=await owner.fetch(request(),env);
  assert.equal(response.status,200);
  assert.deepEqual(await response.json(),{items:[]});
  assert.equal((await owner.fetch(request(valid,host+'/api/admin/health'),env)).status,200);
  assert.equal((await owner.fetch(request(),{...env,WORKER_VERSION:{tag:sha,id:randomUUID()}})).status,503);
  assert.equal((await owner.fetch(request(),{...env,ACCESS_SUBJECT_HMAC_KEY:randomUUID()})).status,403);
  assert.equal((await owner.fetch(request(await jwt({sub:'other-subject'})),env)).status,403);
  for (const method of ['POST','DELETE','HEAD','PATCH','PUT'])
    assert.equal((await owner.fetch(new Request(request(),{method}),env)).status,403);
  for(const tail of ['?x=1','/','/decision','%2fdecision'])
    assert.equal((await owner.fetch(request(valid,host+path+tail),env)).status,403);
  assert.equal(response.headers.get('cache-control'),'private, no-store');
  for(const claims of [{email:'different@example.org'},{common_name:'service'},{type:'service'},{aud:['wrong']},
    {iss:'https://wrong.example'},{sub:''},{exp:epoch-1},{iat:epoch-3600}])
    assert.equal((await owner.fetch(request(await jwt(claims)),env)).status,403);
  for(const r of [request('forged'),new Request(host+path),request(valid,'https://api.lythaus.co'+path),
    request(valid,host+'/api/admin/bootstrap/first-administrator'),request(valid,host+'/api/admin/recovery/subject-rebind'),
    request(valid,host+path,{'cf-access-client-id':'service'}),request(valid,host+path,{origin:'https://other.example'}),
    request(valid,host+path,{'cloudflare-workers-version-overrides':'private'})])
    assert.equal((await owner.fetch(r,env)).status,403);
  for (const change of [{publicTraffic:true},{ownerPin:''},{expiresAt:iso(-1)},{successorExpiresAt:iso(100)},
    {successorStartedAt:iso(-28800000)},{sha:'f'.repeat(40)}])
    assert.equal((await gate('admin',change).fetch(request(),env)).status,503);
  for (const service of ['jobs','public','coordinator']) assert.equal((await gate(service).fetch(request(),env)).status,403);
  let retried=false;
  owner.queue({retryAll:()=>{retried=true;}});
  assert.ok(retried);
  assert.throws(()=>owner.scheduled(),/fenced/);
  assert.throws(()=>owner.run(),/fenced/);
  assert.equal(calls,1);
  t.mock.timers.enable({apis:['Date'],now});
  try {
    const controller=new AbortController();
    const aborting=gate('admin',{},sql=>{if(sql===SUBJECT_DIAGNOSTIC_SQL)controller.abort();});
    assert.equal((await aborting.fetch(new Request(request(),{signal:controller.signal}),env)).status,503);
    assert.equal(rolledBack,1);
    let concurrent;
    const expiring=gate('admin',{},async sql=>{
      if(sql===casesSql){
        concurrent=await expiring.fetch(request(),env);
        t.mock.timers.tick(60000);
      }
    });
    const blocked=await expiring.fetch(request(),env);
    assert.equal(blocked.status,503);
    assert.equal(await blocked.text(),'');
    assert.equal(concurrent.status,503);
    assert.equal(rolledBack,2);
    assert.equal((await owner.fetch(request(),env)).status,503);
    assert.equal(calls,2);
  } finally {t.mock.timers.reset();}
});
