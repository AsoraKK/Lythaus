import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {readFileSync,existsSync} from 'node:fs';
import {authorize} from '../member-release/control.mjs';
import {checkAdminStage,releaseProbe} from '../member-release/release.mjs';
import {publicationProbe} from '../member-release/publication-probe.mjs';
import {TEXT_PUBLICATION_POLICY} from '../../packages/authenticity/src/text-publication.ts';
import {accessUpdate,inspectBackground,inspectLiveBackground,jobsConsumer,smoke,setQueue,setCron} from '../member-release/edge.mjs';
import {bundle,candidate,liveQueueRevisions,pageState,parents,queueParents,stagedPin,verifyWorkers} from '../member-release/placement.mjs';
import {verifyPausedQueues} from '../ci/new-core-owner-review.mjs';
import {pins} from '../ci/new-core-candidates.mjs';
import {verifyVersionCredentials} from '../ci/verify-scoped-worker-secret-bindings.mjs';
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
  // The moderation credential stays in Jobs, which this update cannot deploy.
  assert.doesNotMatch(job,/OPENAI_API_KEY/);
  assert.doesNotMatch(job,/secrets: inherit|: write|ACCESS_SUBJECT_HMAC_KEY|CODEX_TEST/);
  assert.equal(existsSync('.github/workflows/private-reader-beta.yml'),false);
  assert.equal(existsSync('lib/private_beta.dart'),false);
});

test('only the checked Jobs version accepts the moderation secret',()=>{
  const names=['DATABASE_READINESS_TOKEN','TRANSACTIONAL_EMAIL_ENCRYPTION_KEY_V1','OPENAI_API_KEY'];
  const bindings=names.map(name=>({name,type:'secret_text'}));
  const strict={exactSecrets:true,ownerApplication:true,postSafety:true};
  const jobs='lythaus-jobs-development';
  verifyVersionCredentials(jobs,bindings,strict);
  for(const name of ['lythaus-public-api-development','lythaus-admin-api-development',
    'lythaus-auth-acceptance-coordinator-development']) {
    assert.throws(()=>verifyVersionCredentials(name,bindings,strict),/invalid_worker_credential_target/);
    assert.throws(()=>verifyVersionCredentials(name,[bindings[2]],{...strict,postSafety:false}),/invalid_worker_credential_scope/);
  }
  for(const mutation of [{exactSecrets:false},{ownerApplication:false},{postSafety:false}])
    assert.throws(()=>verifyVersionCredentials(jobs,bindings,{...strict,...mutation}),/invalid_worker_credential/);
  for(const invalid of [bindings.slice(0,2),[...bindings,bindings[2]],
    [...bindings.slice(0,2),{...bindings[2],type:'plain_text'}],[...bindings,{name:'extra',type:'secret_text'}]])
    assert.throws(()=>verifyVersionCredentials(jobs,invalid,strict),/worker_credential/);
});

test('release checks can only send the two fixed samples from the active code revision',async()=>{
  const {binding,confirm}=releaseProbe();
  const checks=[];
  const settings={WORKER_VERSION:{tag:sha},RELEASE_TEXT_CHECK:binding,
    JOBS_COMPATIBILITY:{checkPublicText:async({body,...input})=>{
      checks.push(body);
      return {...input,policy:TEXT_PUBLICATION_POLICY,bodyHash:createHash('sha256').update(body).digest('hex'),
        verdict:checks.length===1?'clear':'flag'};
    }}};
  const call=(url,options)=>publicationProbe(new Request(url,options),settings);
  const target='https://app.lythaus.co/api/health';
  for(const headers of [{},{authorization:'Bearer '+'0'.repeat(64)}]) {
    assert.equal((await call(target,{method:'POST',headers})).status,404);
  }
  const expired=releaseProbe(Date.now()-1800001);
  await assert.rejects(expired.confirm(sha,(url,options)=>
    publicationProbe(new Request(url,options),{...settings,RELEASE_TEXT_CHECK:expired.binding})),/live_text_checks/);
  await confirm(sha,async(url,options)=>{
    assert.equal(url,target);
    assert.equal(options.redirect,'manual');
    assert.equal(binding.includes(options.headers.authorization.slice(7)),false);
    for(const patch of [{method:'GET'},{body:'external text'},{headers:{...options.headers,origin:'https://other.invalid'}}]) {
      assert.equal((await call(url,{...options,...patch})).status,404);
    }
    assert.equal((await call(url+'?query=x',options)).status,404);
    assert.equal(checks.length,0);
    return call(url,options);
  });
  assert.equal(checks.length,2);
  assert.ok(checks.every(t=>t.length>=250));
  for(const reply of [new Response(null,{status:204}),
    new Response(null,{status:204,headers:{'x-lythaus-source-sha':'0'.repeat(40),'x-lythaus-text-check':'passed'}}),
    new Response(null,{status:503,headers:{'x-lythaus-text-check':'sample-1-inconclusive'}})]) {
    await assert.rejects(confirm(sha,async()=>reply),/live_text_checks|text_probe_sample/);
  }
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

function restoredBackground() {
  const list=queueParents.map(({name,id,modified,consumer})=>({
    queue_name:name,queue_id:id,modified_on:modified,
    settings:{delivery_paused:true,delivery_delay:0,message_retention_period:345600},
    consumers:[{type:'worker',script:pins[2].name,consumer_id:consumer,
      dead_letter_queue:name.replace(/-dev$/,'-dlq-dev')}],
  }));
  const details=list.map(q=>({...q.consumers[0],queue_id:q.queue_id,queue_name:q.queue_name}));
  const metrics={backlog_count:0,backlog_bytes:0};
  const cron={schedules:[]},instances=[];
  const read=async(kind,path)=>{
    if(kind==='queues') return list;
    if(kind==='cron') return cron;
    if(kind==='workflows') return ['account-delete','account-export','appeal-lifecycle','backup-validation','retention-cleanup']
      .map(name=>({name:'lythaus-'+name+'-dev'}));
    if(kind==='instances') return instances;
    if(kind==='consumer') return details.filter(d=>path.endsWith('/'+d.queue_id+'/consumers'));
    if(kind==='backlog') return metrics;
    assert.fail('unexpected request '+kind);
  };
  return {read,list,details,metrics,cron,instances};
}

test('member release recognises the reviewed rollback independently of the original isolation fence',async()=>{
  const {read,list}=restoredBackground();
  assert.equal(list.length,5);
  assert.equal(new Set(list.map(q=>q.queue_id)).size,5);
  assert.equal(new Set(list.map(q=>q.consumers[0].consumer_id)).size,5);
  assert.ok(list.every(q=>/^2026-12-30T02:38:0[1-4]\.\d{6}Z$/.test(q.modified_on)));
  assert.throws(()=>verifyPausedQueues(list),/owner_review_consumers/);
  list.reverse();
  const checked=await inspectBackground(read);
  assert.deepEqual(checked,queueParents.map(({id,name,consumer})=>({id,name,consumer})));
  for (const q of checked) {
    const current=list.find(row=>row.queue_id===q.id);
    assert.equal(await setQueue(async()=>current,{},q,true),current.modified_on);
  }
});

test('pause readback reports the provider revision and rejects a replaced consumer',async t=>{
  const q=queueParents[1],{list}=restoredBackground();
  const before=structuredClone(list[1]),paused=structuredClone(list[1]);
  before.settings.delivery_paused=false;
  before.modified_on='2026-12-30T02:37:00.000000Z';
  const read=async kind=>{
    if(kind==='queue') return before;
    if(kind==='queue_verify') return paused;
    assert.fail('unexpected request '+kind);
  };
  const patch=t.mock.method(globalThis,'fetch',async(url,init)=>{
    assert.ok(url.endsWith('/queues/'+q.id));
    assert.equal(init.method,'PATCH');
    assert.deepEqual(JSON.parse(init.body),{settings:{delivery_paused:true}});
    return Response.json({success:true});
  });
  assert.equal(await setQueue(read,{},q,true),q.modified);
  paused.consumers[0].consumer_id='0'.repeat(32);
  await assert.rejects(setQueue(read,{},q,true),/queue_state/);
  assert.equal(patch.mock.callCount(),2);
});

test('reject changed rollback metadata, a replacement consumer, queued work or active scheduling',async()=>{
  for(const [change,reason] of [
    [v=>v.list.pop(),/queue_inventory/],
    [v=>v.list.push({...v.list[0],queue_name:'lythaus-extra-dev'}),/queue_inventory/],
    [v=>v.list[0].modified_on='2026-12-18T07:31:35.216517Z',/queue_revision_lythaus-audit-dev/],
    [v=>v.list[1].modified_on='2026-12-31T02:38:03.873251Z',/queue_revision_lythaus-email-lifecycle-dev/],
    [v=>v.list[0].settings.delivery_paused=false,/queue_settings/],
    [v=>v.list[1].settings.delivery_delay=1,/queue_settings/],
    [v=>v.list[3].settings.message_retention_period=60,/queue_settings/],
    [v=>v.list[1].queue_id='a'.repeat(32),/queue_identity/],
    [v=>v.list[4].consumers.push(v.list[4].consumers[0]),/queue_identity/],
    [v=>v.list[2].consumers[0].consumer_id='b'.repeat(32),/queue_identity/],
    [v=>v.details[0].consumer_id='d'.repeat(32),/consumer_/],
    [v=>v.details[1].queue_name=v.details[0].queue_name,/consumer_/],
    [v=>v.details[2].dead_letter_queue='other',/consumer_/],
    [v=>v.details[4].script='other',/consumer_/],
    [v=>v.metrics.backlog_count=1,/outstanding_/],
    [v=>v.metrics.backlog_bytes=1,/outstanding_/],
    [v=>v.cron.schedules.push({cron:'*/15 * * * *'}),/cron_inactive/],
    [v=>v.instances.push({status:'running'}),/workflow_activity/],
  ]) {
    const fixture=restoredBackground();
    change(fixture);
    await assert.rejects(inspectBackground(fixture.read),reason);
  }
});

test('a live update verifies active consumers and schedules without pausing or draining them',async()=>{
  const fixture=()=>{
    const f=restoredBackground();
    f.list.forEach((q,i)=>{q.modified_on=liveQueueRevisions[i];q.settings.delivery_paused=false;});
    f.cron.schedules.push({cron:'*/15 * * * *'});
    return f;
  };
  const ready=fixture();
  assert.equal((await inspectLiveBackground(async(stage,path,mutation)=>{
    assert.equal(mutation,undefined);
    return ready.read(stage,path);
  })).length,5);
  for(const [edit,reason] of [
    [f=>f.cron.schedules.pop(),/cron_active/],
    [f=>f.cron.schedules[0].cron='* * * * *',/cron_active/],
    [f=>f.list[0].settings.delivery_paused=true,/queue_settings_/],
    [f=>f.list[1].modified_on=queueParents[1].modified,/queue_revision_/],
    [f=>f.list[2].consumers[0].consumer_id=randomUUID(),/queue_identity_/],
    [f=>f.details[3].script='other',/consumer_/],
    [f=>f.instances.push({status:'running'}),/workflow_activity/],
  ]) {
    const f=fixture();
    edit(f);
    await assert.rejects(inspectLiveBackground(f.read),reason);
  }
});

test('only new Public and Admin code with the exact live settings may be placed',async()=>{
  const stage=parents.slice(0,2).map(parent=>({...parent,id:randomUUID()}));
  checkAdminStage(stage);
  for(const invalid of [[stage[0]],stage.toReversed(),[...stage,parents[2]],
    [stage[0],parents[1]],[stage[0],{...stage[1],id:stage[0].id}],
    [stage[0],{...stage[1],settings:parents[0].settings}]]) {
    assert.throws(()=>checkAdminStage(invalid),/incomplete_stage/);
  }
  for(const i of [0,1,2,3]) assert.throws(()=>candidate(i,{id:randomUUID()},env),/parent_/);
  const wrong=[...parents];
  wrong[2]={...parents[2],id:randomUUID()};
  await assert.rejects(verifyWorkers(assert.fail,wrong),/worker_set/);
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

const team='owner.cloudflareaccess.com',bootstrap='flutter_bootstrap.0123456789abcdef.js';
const markup='<script src="'+bootstrap+'"></script>';
const access='https://'+team+'/cdn-cgi/access/login/app.lythaus.co?token=private';
const protectedPage=()=>new Response(null,{status:302,headers:{location:access}});
const headers={'x-lythaus-source-sha':sha};
function liveFixture(override=()=>undefined) {
  const reports=[],delays=[],posts=[];
  const responses={
    '/api/health':()=>new Response(null,{headers}),
    '/api/feed/discover':()=>new Response(null,{status:401,headers}),
    '/api/auth/userinfo':()=>new Response(null,{status:401,headers}),
    '/api/auth/email':()=>Response.json({error:'invitation_required'},{status:403,headers}),
    '/api/waitlist':()=>new Response(null,{status:204,headers:{...headers,'access-control-allow-origin':'https://lythaus.co'}}),
  };
  const request=async(url,init)=>{
    const target=new URL(url);
    assert.equal(target.origin,'https://app.lythaus.co');
    assert.equal(init.redirect,'manual');
    assert.equal(init.cache,'no-store');
    assert.equal(new Headers(init.headers).has('authorization'),false);
    assert.equal(new Headers(init.headers).has('cookie'),false);
    if(init.method==='POST') {
      assert.equal(target.pathname,'/api/auth/email');
      assert.deepEqual(JSON.parse(init.body),{mode:'register'});
      posts.push(reports.length);
    } else if(target.pathname==='/api/waitlist') {
      assert.equal(init.method,'OPTIONS');
      assert.equal(init.headers.origin,'https://lythaus.co');
    } else assert.equal(init.method??'GET','GET');
    return override(target.pathname,reports.length+1)??responses[target.pathname]?.()??new Response(markup);
  };
  const run=(updating=false)=>smoke(sha,request,{team,bootstrap,updating,report:r=>reports.push(r),wait:async ms=>delays.push(ms)});
  return {run,reports,delays,posts};
}

test('an in-place update must converge from the exact prior version with privacy intact',async()=>{
  const previous={'x-lythaus-source-sha':parents[0].sha};
  const f=liveFixture((path,round)=>path==='/api/health'&&round===1?new Response(null,{headers:previous}):undefined);
  await f.run(true);
  assert.deepEqual(f.reports.map(r=>r.pending),[['health'],[],[]]);
  assert.deepEqual(f.posts,[3]);
  for(const [path,response,reason] of [
    ['/api/feed/discover',new Response(null,{headers:previous}),/live_feed_status_200/],
    ['/api/waitlist',new Response(null,{headers:previous,status:204}),/live_waitlist_origin/],
    ['/api/health',new Response(null,{headers:{'x-lythaus-source-sha':'0'.repeat(40)}}),/live_health_version/],
  ]) {
    const invalid=liveFixture(url=>url===path?response:undefined);
    await assert.rejects(invalid.run(true),reason);
    assert.deepEqual(invalid.delays,[]);
    assert.deepEqual(invalid.posts,[]);
  }
});

test('two complete rounds must agree even when health is green before Access propagation',async()=>{
  // Run 52656742139 saw a protected root and browser preflight alongside 200 responses on login and invite.
  const {run,reports,delays,posts}=liveFixture((path,round)=>{
    if(round===1 && path==='/') return protectedPage();
    if(round===1 && path==='/api/waitlist')
      return new Response('private',{status:403,headers:{'content-type':'text/html; charset=UTF-8'}});
    if(round===3 && path==='/invite') return protectedPage();
  });
  await run();
  assert.deepEqual(reports[0],{round:1,statuses:{root:302,login:200,invite:200,health:200,feed:401,user:401,waitlist:403},
    pending:['root','waitlist']});
  assert.deepEqual(reports.map(r=>r.pending),[['root','waitlist'],[],['invite'],[],[]]);
  assert.doesNotMatch(JSON.stringify(reports),/private|token|cloudflareaccess/);
  assert.deepEqual(delays,[5000,5000,5000,5000]);
  assert.deepEqual(posts,[5]);
});

test('a permanently protected route fails closed with bounded waits and no registration request',async()=>{
  const {run,reports,delays,posts}=liveFixture(path=>path==='/login'?protectedPage():undefined);
  await assert.rejects(run(),/live_access_propagation/);
  assert.equal(reports.length,24);
  assert.equal(delays.length,23);
  assert.deepEqual(posts,[]);
});

test('fail immediately on guest access, a stale worker or a wrong CORS policy despite another pending page',async()=>{
  for(const [route,response,reason] of [
    ['/api/feed/discover',new Response('wrong'),/live_feed_status_200/],
    ['/api/auth/userinfo',new Response('wrong'),/live_user_status_200/],
    ['/api/health',new Response(null),/live_health_version/],
    ['/api/feed/discover',new Response(null,{status:401,headers:{'x-lythaus-source-sha':'a'.repeat(40)}}),/live_feed_version/],
    ['/api/waitlist',new Response(null,{status:204,headers:{...headers,'access-control-allow-origin':'*'}}),/live_waitlist_origin/],
    ['/api/waitlist',new Response(null,{status:403,headers:{...headers,'content-type':'text/html'}}),/live_waitlist_status_403/],
    ['/api/waitlist',Response.json({error:'cors'},{status:403}),/live_waitlist_status_403/],
  ]) {
    const {run,delays,posts}=liveFixture(path=>path==='/'?protectedPage():path===route?response:undefined);
    await assert.rejects(run(),reason);
    assert.deepEqual(delays,[]);
    assert.deepEqual(posts,[]);
  }
});

test('reject unexpected redirects and mismatched app pages without recording private URLs',async()=>{
  const redirect=location=>new Response(null,{status:302,headers:{location}});
  for(const [route,response,reason] of [
    ['/',redirect(access.replace(team,'other.cloudflareaccess.com')),/live_root_status_302/],
    ['/invite',redirect(access.replace('app.lythaus','admin.lythaus')),/live_invite_status_302/],
    ['/login',redirect(access.replace('https:','http:')),/live_login_status_302/],
    ['/',new Response(markup.replace(bootstrap,'flutter_bootstrap.ffffffffffffffff.js')),/live_root_bootstrap/],
    ['/login',new Response('wrong'),/live_login_bootstrap/],
    ['/invite',new Response(markup+'different'),/live_invite_content/],
  ]) {
    const {run,reports,delays,posts}=liveFixture(path=>path===route?response:undefined);
    await assert.rejects(run(),reason);
    assert.doesNotMatch(JSON.stringify(reports),/private|token|cloudflareaccess/);
    assert.deepEqual(delays,[]);
    assert.deepEqual(posts,[]);
  }
});

test('registration must be closed on the matching version and is never retried',async()=>{
  for(const [response,reason] of [
    [new Response(null,{headers}),/live_registration_status_200/],
    [protectedPage(),/live_registration_status_302/],
    [new Response(null,{status:403}),/live_registration_version/],
    [Response.json({error:'other'},{status:403,headers}),/live_registration_policy/],
  ]) {
    const {run,posts}=liveFixture(path=>path==='/api/auth/email'?response:undefined);
    await assert.rejects(run(),reason);
    assert.deepEqual(posts,[2]);
  }
});
