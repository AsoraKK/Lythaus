import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {readFileSync,existsSync} from 'node:fs';
import {authorize} from '../member-release/control.mjs';
import {accessUpdate,jobsConsumer,smoke, setQueue, setCron} from '../member-release/edge.mjs';
import {bundle,pageState,parents,stagedPin,verifyWorkers} from '../member-release/placement.mjs';
import {pins} from '../ci/new-core-candidates.mjs';
import {SCHEMA_SHA} from '../ci/lythaus-new-core-secret-preflight.mjs';

const sha='c'.repeat(40);
const workflow='.github/workflows/new-core-forward-stage.yml';
const actor={id:211295889};
const repo='AsoraKK/Lythaus';
const [login]=repo.split('/');
const env={
  GITHUB_ACTOR_ID:String(actor.id),GITHUB_ACTOR:login,GITHUB_TRIGGERING_ACTOR:login,
  GITHUB_JOB:'members',GITHUB_REPOSITORY:repo,GITHUB_REPOSITORY_ID:'1010752912',GITHUB_EVENT_NAME:'workflow_dispatch',
  GITHUB_ACTIONS:'true',GITHUB_RUN_ID:'42',GITHUB_RUN_ATTEMPT:'1',GITHUB_REF:'refs/heads/main',GITHUB_REF_PROTECTED:'true',
  GITHUB_WORKFLOW_REF:repo+'/'+workflow+'@refs/heads/main',GITHUB_WORKFLOW_SHA:sha,GITHUB_SHA:sha,
  REQUESTED_CONTROL_SHA:sha,REQUESTED_SCHEMA_SHA:SCHEMA_SHA,REQUESTED_TARGET:'lythaus/lythaus-new-core/main',
  MEMBER_RELEASE:'true',STAGE_ONLY:'false',INVENTORY_ONLY:'false',ADMIN_RELEASE:'false',
};
const current={id:42,repository:{id:1010752912},actor,triggering_actor:actor,run_attempt:1,path:workflow,
  status:'in_progress',event:'workflow_dispatch',head_branch:'main',head_sha:sha};
const rows=['ci','codeql','native-secret-scan','dependency-review','member-journey','historical-branch-reconciliation']
  .map(name=>({...current,path:'.github/workflows/'+name+'.yml',status:'completed',conclusion:'success',
    event:name==='historical-branch-reconciliation'?'workflow_dispatch':'push'}));
const read=(list=rows,head=sha)=>async path=>{
  if(path==='/git/ref/heads/main') return {ref:env.GITHUB_REF,object:{sha:head}};
  if(path==='/actions/runs/42') return current;
  assert.equal(path,'/actions/runs?head_sha='+sha+'&per_page=100');
  return {workflow_runs:list,total_count:list.length};
};
const gate=async options=>({existing_owner_review_gate_verified:options.environmentId===18972418184,
  owner_approval_recorded:options.requireApproval===true});

test('only the current reviewed owner dispatch with successful main checks can publish',async()=>{
  await authorize(env,read(),gate);
  await assert.rejects(authorize(env,read(),async()=>({})),/production_review/);
  await assert.rejects(authorize(env,read(rows,'e'.repeat(40)),gate),/production_review/);
  for(const edit of [{GITHUB_REF_PROTECTED:'false'},{GITHUB_JOB:'admin'},{GITHUB_RUN_ATTEMPT:'2'},
    {REQUESTED_CONTROL_SHA:'0'.repeat(40)},{GITHUB_ACTOR_ID:'9'},{GITHUB_WORKFLOW_SHA:'main'},
    {ADMIN_RELEASE:'true'},{STAGE_ONLY:'true'},{INVENTORY_ONLY:'true'},{MEMBER_RELEASE:'false'}]) {
    await assert.rejects(authorize({...env,...edit},read(),gate));
  }
  for(const row of rows) {
    await assert.rejects(authorize(env,read(rows.filter(r=>r!==row)),gate),/check_/);
    await assert.rejects(authorize(env,read([{...row,conclusion:'failure'},...rows]),gate),/check_/);
  }
  const job=readFileSync(workflow,'utf8').split('\n  members:\n')[1];
  assert.match(job,/environment: production/);
  assert.match(job,/release\.mjs inspect[\s\S]+release\.mjs primary[\s\S]+release\.mjs publish/);
  assert.doesNotMatch(job,/secrets: inherit|: write|ACCESS_SUBJECT_HMAC_KEY|CODEX_TEST/);
  assert.equal(existsSync('.github/workflows/private-reader-beta.yml'),false);
  assert.equal(existsSync('lib/private_beta.dart'),false);
});

test('only the main app Access path can change and its original policies can be restored',()=>{
  const host='app.lythaus.co';
  const app={id:'edd1c92d-bb85-4cd3-b31b-5971a7b12d13',name:'App',aud:'d'.repeat(64),type:'self_hosted',
    domain:host,destinations:[{type:'public',uri:host}],session_duration:'12h',allowed_idps:[randomUUID()],
    mfa_config:{enabled:true},assertion_alg:'RS256'};
  const rules=[1,2].map(precedence=>({id:randomUUID(),precedence}));
  const update=accessUpdate(app,rules,true);
  assert.equal(update.domain,host+'/api/internal');
  assert.deepEqual(update.destinations,[{type:'public',uri:update.domain}]);
  assert.deepEqual(update.policies,rules);
  assert.equal(update.session_duration,app.session_duration);
  assert.deepEqual(update.allowed_idps,app.allowed_idps);
  assert.deepEqual(update.mfa_config,app.mfa_config);
  assert.equal(update.assertion_alg,app.assertion_alg);
  assert.equal(accessUpdate({...app,...update},rules,false).domain,host);
  for(const delta of [{id:randomUUID()},{domain:'admin.lythaus.co'},{destinations:[{uri:'*.lythaus.co',type:'public'}]},
    {destinations:[{uri:host,type:'public',overrides:[{behavior:'public'}]}]},
    {self_hosted_domains:['admin.lythaus.co']},{type:'saas'}]) {
    assert.throws(()=>accessUpdate({...app,...delta},rules,true),/application_scope/);
  }
  assert.throws(()=>accessUpdate(app,rules.slice(1),true),/app_policies/);
});

test('only the established email and background worker can process empty, unchanged queues',async()=>{
  assert.equal(jobsConsumer({type:'worker',script_name:pins[2].name}),true);
  assert.equal(jobsConsumer({type:'worker',script:pins[2].name}),true);
  for(const row of [{type:'http'},{type:'worker',script_name:pins[0].name},
    {type:'worker',script:pins[2].name,environment:'other'},{type:'worker',script_name:pins[2].name,service:'extra'}])
    assert.equal(jobsConsumer(row),false);
  const q={name:'lythaus-email-lifecycle-dev',id:'1'.repeat(32),consumer:'2'.repeat(32)};
  const current={queue_name:q.name,queue_id:q.id,consumers:[{consumer_id:q.consumer}],settings:{delivery_paused:true}};
  await setQueue(async()=>current,{},q,true);
  await assert.rejects(setQueue(async()=>({...current,settings:{}}),{},q,false),/queue_pause_unknown/);
  await assert.rejects(setQueue(async()=>current,{}, {...q,consumer:'other'},false),/queue_changed/);
  await assert.rejects(setQueue(async stage=>stage==='empty'?{backlog_count:1,backlog_bytes:1}:current,{},q,false),/queue_not_empty/);
  await assert.rejects(setCron(async()=>({schedules:[{cron:'0 0 * * *'}]}),{},true),/scheduled_changed/);
});

test('marketing, app and worker publication rejects stale parents or a changed coordinator',async()=>{
  const meta={commit_hash:sha,branch:'main',commit_dirty:false};
  const project={name:'lythaus-marketing',id:'d91f8bb3-fd6b-4a9b-b308-f400fdd9e460',production_branch:'main',
    domains:['lythaus.co','www.lythaus.co'],canonical_deployment:{id:randomUUID(),environment:'production',
      latest_stage:{status:'success'},deployment_trigger:{metadata:meta}}};
  const {item}=pageState(2,project);
  assert.throws(()=>pageState(2,project,{...item,id:randomUUID()}),/page_identity/);
  assert.throws(()=>pageState(2,{...project,domains:['other.example']}),/marketing_identity/);
  await assert.rejects(verifyWorkers(assert.fail,[...parents.slice(0,3),{...parents[3],id:randomUUID()}]),/worker_set/);
  for(const i of [0,1,2]) {
    const bytes=Buffer.from(bundle(i),'base64');
    const candidate={status:'VERIFIED_UNDEPLOYED',id:randomUUID(),workerId:parents[i].workerId,
      module:createHash('sha256').update(bytes).digest('hex')};
    assert.equal(stagedPin(env,candidate).sha,sha);
    for(const edit of [{module:'1'.repeat(64)},{status:'UPLOADED_UNVERIFIED'},{id:parents[i].id},{workerId:parents[3].workerId}])
      assert.throws(()=>stagedPin(env,{...candidate,...edit}),/stage_identity/);
  }
});

test('post-release checks reject guest feeds, open signup, stale login pages and broken waitlist CORS',async()=>{
  const responses={
    '/api/health':()=>new Response(null,{headers:{'x-lythaus-source-sha':sha}}),
    '/api/feed/discover':()=>new Response(null,{status:401}),'/api/auth/userinfo':()=>new Response(null,{status:401}),
    '/api/auth/email':()=>Response.json({error:'invitation_required'},{status:403}),
    '/api/waitlist':()=>new Response(null,{status:204,headers:{'access-control-allow-origin':'https://lythaus.co'}}),
  };
  const request=(override='')=>async(url,init)=>{
    const target=new URL(url);
    assert.equal(target.origin,'https://app.lythaus.co');
    if(init.method==='POST') assert.deepEqual(JSON.parse(init.body),{mode:'register'});
    if(target.pathname===override) return new Response('wrong');
    return responses[target.pathname]?.()??new Response('<script src="flutter_bootstrap.123456.js"></script>');
  };
  await smoke(sha,request());
  for(const path of ['/','/invite','/login','/api/feed/discover','/api/auth/userinfo','/api/auth/email','/api/waitlist'])
    await assert.rejects(smoke(sha,request(path)),/live_/);
});
