import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import YAML from 'yaml';
import { SCHEMA_SHA } from '../ci/lythaus-new-core-secret-preflight.mjs';
import { REPO as repo } from '../ci/jobs-session-executor.mjs';
import { review } from './run.mjs';
import { candidate,client,deploy,inspect,parentId,verifyChild } from './provider.mjs';
import { expectedOrigin } from '../ci/new-core-admin-hyperdrive-inventory.mjs';
import { capacityLogins,poolLimits } from '../ci/new-core-physical-capacity-budget.mjs';
import { pools } from '../probes/new-core-private/control.mjs';
import { TARGET } from '../ci/lythaus-new-core-isolation-review.mjs';
import { RECORDED_WORKER_ID,RECORDED_ROUTE_ID,ROUTED_PARENT_ID,ROUTED_CHILD_ID,ROUTED_REPAIR_ID,
  ROUTED_BINDING_ID } from '../ci/new-core-isolated-cloudflare.mjs';

const file='.github/workflows/new-core-private-admin.yml';
test('only a fresh reviewed owner run on exact protected main can invoke',async()=>{
  const sha='a'.repeat(40), owner=repo.split('/')[0], actor={id:211295889};
  const packet='e'.repeat(64);
  const env={MODULE_SHA:packet,REVIEWED_MODULE_SHA:packet,GITHUB_ACTIONS:'true',GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_REPOSITORY:repo,
    GITHUB_REPOSITORY_ID:'1010752912',GITHUB_REF:'refs/heads/main',GITHUB_REF_PROTECTED:'true',GITHUB_RUN_ATTEMPT:'1',
    GITHUB_ACTOR:owner,GITHUB_ACTOR_ID:String(actor.id),GITHUB_TRIGGERING_ACTOR:owner,GITHUB_SHA:sha,
    REQUESTED_CONTROL_SHA:sha,REQUESTED_SCHEMA_SHA:SCHEMA_SHA,REQUESTED_TARGET:'lythaus/lythaus-new-core/main',
    GITHUB_RUN_ID:'123',GITHUB_JOB:'apply',GITHUB_WORKFLOW_REF:repo+'/'+file+'@refs/heads/main',GITHUB_WORKFLOW_SHA:sha};
  const run={id:123,path:file,head_branch:'main',head_sha:sha,event:'workflow_dispatch',repository:{id:1010752912},
    actor,triggering_actor:actor,run_attempt:1,status:'in_progress',created_at:new Date(Date.now()-1000).toISOString()};
  const read=async p=>p.startsWith('/git/')?{ref:'refs/heads/main',object:{sha}}:run;
  const gate=async()=>({existing_owner_review_gate_verified:true,owner_approval_recorded:true});
  const comment=await review(env,read,gate);
  assert.ok(comment.includes('isolated read-only Admin and Privacy') && comment.endsWith(packet));
  for(const change of [{REVIEWED_MODULE_SHA:'changed'},{GITHUB_SHA:'f'.repeat(40)},{GITHUB_RUN_ATTEMPT:'2'},
    {GITHUB_JOB:'other'},{GITHUB_WORKFLOW_REF:'wrong'},{GITHUB_REF_PROTECTED:'false'}])
    await assert.rejects(review({...env,...change},read,gate));
  await assert.rejects(review(env,read,async()=>({existing_owner_review_gate_verified:true})));
  run.created_at=new Date(Date.now()-1800000).toISOString();
  await assert.rejects(review(env,read,gate));
});

test('production credentials are isolated from build, approval and each other',()=>{
  const wf=YAML.parse(readFileSync(file,'utf8'));
  assert.deepEqual(Object.keys(wf.on),['workflow_dispatch']);
  assert.equal(wf.jobs.apply.environment,'production');
  assert.ok(!JSON.stringify(wf.jobs.plan).includes('secrets.'));
  const steps=wf.jobs.apply.steps.filter(s=>JSON.stringify(s).includes('secrets.'));
  assert.equal(steps.length,2);
  assert.ok(steps[0].env.ADMIN_DATABASE_URL.endsWith('LYTHAUS_NEW_CORE_PRODUCTION_ADMIN_DATABASE_URL }}'));
  assert.ok(!steps[0].env.CLOUDFLARE_API_TOKEN && !steps[1].env.ADMIN_DATABASE_URL);
  assert.ok(steps[1].run.endsWith(' deploy'));
});

const ctx = {sha:'a'.repeat(40),runId:'123',team:'team.cloudflareaccess.com',aud:'a'.repeat(64),
  bytes:Buffer.from('worker'),owner:'owner@example.invalid'};
const id = '11111111-1111-4111-8111-111111111111';
const wanted = candidate(ctx);
const valid = {...wanted,id,number:8,urls:[],bindings:wanted.bindings.map(b=>
  ['inherit','secret_text'].includes(b.type)?{name:b.name,type:'secret_text'}:b)};
test('the isolated hostname, sole human, original parent and all pool settings stay pinned',async()=>{
  const worker={id:RECORDED_WORKER_ID,name:TARGET.worker,subdomain:{enabled:false,previews_enabled:false},
    logpush:false,tail_consumers:[],references:{domains:[]},observability:{enabled:false,logs:{enabled:false,invocation_logs:true}}};
  const app={id:'edd1c92d-bb85-4cd3-b31b-5971a7b12d13',type:'self_hosted',session_duration:'1h',
    domain:TARGET.hostname,aud:ctx.aud};
  const route={script:TARGET.worker,id:RECORDED_ROUTE_ID,pattern:TARGET.hostname+'/*',request_limit_fail_open:false};
  const rows={worker,logging:{observability:null,logpush:false},routes:[route],cron:{schedules:[]},
    versions:[ROUTED_PARENT_ID,ROUTED_CHILD_ID,ROUTED_REPAIR_ID,ROUTED_BINDING_ID,
      '260d15e3-dd61-47db-bbf4-5dd3839141a5','b1335f16-727c-484a-a8eb-a96154a0fb03',parentId,id].map(id=>({id})),
    apps:[app],policies:[{decision:'allow',precedence:1,include:[{email:{email:ctx.owner}}]},
      {decision:'deny',precedence:2,include:[{everyone:{}}]}],
    issuer:{auth_domain:ctx.team},child:valid,
    parent:{id:parentId,number:7,urls:[],annotations:{'workers/tag':'f1d4ea5b19477f2cfb64353b24c1b0c2c1acd62f',
      'workers/message':'isolated owner read 50468960550'},
      bindings:valid.bindings.map(b=>b.name==='OWNER_SOURCE'?{...b,text:'f1d4ea5b19477f2cfb64353b24c1b0c2c1acd62f'}:b)},
    deployments:{deployments:[{id:'baab67ed-df39-459e-9b23-a8ae9ee5616c',
      versions:[{version_id:parentId,percentage:100}]}]}};
  for(const k of ['admin','privacy','isolated']){
    const name=k.toUpperCase();
    rows['pool_'+name]={origin:{...expectedOrigin,user:capacityLogins()[k]+'.'+TARGET.branch},id:pools[name],
      caching:{disabled:true},origin_connection_limit:poolLimits[k],
      mtls:{sslmode:'verify-full',ca_certificate_id:'a8f4efa8-595d-4a9b-ac9d-2e05f3c60d96'}};
  }
  const check=overrides=>inspect(async key=>({...rows,...overrides})[key],ctx,id);
  assert.deepEqual((await check({})).wanted,wanted);
  for(const change of [{logging:{logpush:true}},{worker:{...worker,subdomain:{enabled:true}}},
    {routes:[{...route,request_limit_fail_open:true}]},{cron:{schedules:[{}]}},{apps:[app,{...app,domain:'*.lythaus.co'}]},
    {policies:[...rows.policies,{decision:'bypass'}]},{issuer:{auth_domain:'other.cloudflareaccess.com'}},
    {pool_ADMIN:rows.pool_ISOLATED},{pool_PRIVACY:{...rows.pool_PRIVACY,caching:{disabled:false}}},
    {parent:{...rows.parent,number:5}},{parent:{...rows.parent,bindings:rows.parent.bindings.slice(1)}},
    {parent:{...rows.parent,bindings:rows.parent.bindings.map(b=>b.type==='hyperdrive'?{...b,id:pools.ISOLATED}:b)}},
    {versions:rows.versions.slice(1)},{deployments:{deployments:[{id}]}}]) await assert.rejects(check(change));
});
test('the pinned parent supplies the only HMAC and the child must match the complete binding set',async()=>{
  assert.deepEqual(wanted.bindings[0],{type:'inherit',name:'ACCESS_SUBJECT_HMAC_KEY',version_id:parentId});
  assert.deepEqual(wanted.bindings.filter(b=>b.type==='hyperdrive').map(b=>b.id),
    ['03fc521e96be4ec8a614745a48d09b0d','b24857faaf624f139d87ffdec0ab71d8']);
  verifyChild(valid,id,wanted);
  for(const delta of [{number:7},{id:parentId},{urls:['preview']},{assets:{}},{compatibility_flags:[]},
    {modules:[{...valid.modules[0],content_base64:'bad'}]},{annotations:{}},
    {bindings:[...valid.bindings,{type:'service'}]},{bindings:valid.bindings.slice(1)},
    {bindings:valid.bindings.map(b=>b.type==='hyperdrive'?{...b,id:'bad'}:b)}]){
    assert.throws(()=>verifyChild({...valid,...delta},id,wanted));
  }
  await assert.rejects(client('test')('wrong','/workers/scripts/other/deployments',{}),/write_scope/);
});
test('recheck before each mutation, stop on drift or ambiguous response without retry',async()=>{
  for(const stop of ['stage','activate','staged','review2','live','ok']){
    const steps=[];
    const push=step=>{steps.push(step); if(stop===step) throw Error('stop');};
    const api=async(stage,path,body)=>{
      push(stage);
      if(stage==='stage') {
        assert.ok(path.endsWith('/versions?deploy=false')); assert.deepEqual(body,wanted);
      } else {
        assert.ok(path.endsWith('/lythaus-admin-api-new-core-test/deployments'));
        assert.deepEqual(body.versions,[{version_id:id,percentage:100}]);
      }
      return {id};
    };
    const read=async(_api,_ctx,child,serving)=>{
      push(serving?'live':child?'staged':'parent');
      return {wanted,deployment:id};
    };
    let n=0;
    const job=deploy(api,ctx,async()=>push('review'+(++n)),read);
    if(stop==='ok') assert.equal((await job).version,id);
    else await assert.rejects(job,/stop/);
    const all=['parent','review1','stage','staged','review2','activate','live'];
    assert.deepEqual(steps,stop==='ok'?all:all.slice(0,all.indexOf(stop)+1));
  }
});
