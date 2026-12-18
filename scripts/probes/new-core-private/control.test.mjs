import test from 'node:test';
import assert from 'node:assert/strict';
import { authorize, checkOrigin, checkSmoke, pools, file } from './control.mjs';
import { expectedOrigin } from '../../ci/new-core-admin-hyperdrive-inventory.mjs';
import { capacityLogins, poolLimits } from '../../ci/new-core-physical-capacity-budget.mjs';
import { SCHEMA_SHA } from '../../ci/lythaus-new-core-secret-preflight.mjs';
import { REPO as repo } from '../../ci/jobs-session-executor.mjs';

test('every origin must match role, primary, TLS and connection ceiling', () => {
  for (const [binding,id] of Object.entries(pools)) {
    const role=binding.toLowerCase();
    const h={id,origin:{...expectedOrigin,user:capacityLogins()[role]+'.xwkb9quljkzd'},
      caching:{disabled:true},mtls:{sslmode:'verify-full',ca_certificate_id:'a8f4efa8-595d-4a9b-ac9d-2e05f3c60d96'},
      origin_connection_limit:poolLimits[role]};
    checkOrigin(binding,h);
    for (const change of [{id:'other'},{origin:{...h.origin,user:'other'}},{origin:{...h.origin,host:'other'}},
      {mtls:{}},{origin_connection_limit:1},{caching:{disabled:false}}]) {
      assert.throws(()=>checkOrigin(binding,{...h,...change}));
    }
  }
});

test('partial or serial responses fail, extra output never escapes', () => {
  const o={status:'POOL_SMOKE_VERIFIED',roles:6,distinctBackends:6,overlapMs:600,maxConnections:50,reservedConnections:3,
    extra:'canary',timings:Object.keys(pools).map(role=>({role,connectMs:20,totalMs:1000,raw:'canary'}))};
  assert.ok(!JSON.stringify(checkSmoke(o)).includes('canary'));
  for (const change of [{roles:5},{overlapMs:0},{timings:[]},{maxConnections:25},{distinctBackends:5}]) {
    assert.throws(()=>checkSmoke({...o,...change}));
  }
});

test('only a fresh reviewed owner run on exact protected main can invoke',async()=>{
  const sha='a'.repeat(40), owner=repo.split('/')[0], actor={id:211295889};
  const env={POOL_SCOPE:'smoke',GITHUB_ACTIONS:'true',GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_REPOSITORY:repo,
    GITHUB_REPOSITORY_ID:'1010752912',GITHUB_REF:'refs/heads/main',GITHUB_REF_PROTECTED:'true',GITHUB_RUN_ATTEMPT:'1',
    GITHUB_ACTOR:owner,GITHUB_ACTOR_ID:String(actor.id),GITHUB_TRIGGERING_ACTOR:owner,GITHUB_SHA:sha,
    REQUESTED_CONTROL_SHA:sha,REQUESTED_SCHEMA_SHA:SCHEMA_SHA,REQUESTED_TARGET:'lythaus/lythaus-new-core/main',
    GITHUB_RUN_ID:'123',GITHUB_JOB:'probe',GITHUB_WORKFLOW_REF:repo+'/'+file+'@refs/heads/main',GITHUB_WORKFLOW_SHA:sha};
  const run={id:123,path:file,head_branch:'main',head_sha:sha,event:'workflow_dispatch',repository:{id:1010752912},
    actor,triggering_actor:actor,run_attempt:1,status:'in_progress',created_at:new Date(Date.now()-1000).toISOString()};
  const read=async p=>p.startsWith('/git/')?{ref:'refs/heads/main',object:{sha}}:run;
  const gate=async()=>({existing_owner_review_gate_verified:true,owner_approval_recorded:true});
  assert.match(await authorize(env,read,gate),/run 123$/);
  assert.match(await authorize({...env,POOL_SCOPE:'full'},read,gate),/35-session/);
  assert.match(await authorize({...env,POOL_SCOPE:'burst'},read,gate),/35-client short-transaction/);
  await assert.rejects(authorize({...env,POOL_SCOPE:'other'},read,gate));
  await assert.rejects(authorize(env,read,async()=>({existing_owner_review_gate_verified:true})));
  await assert.rejects(authorize({...env,GITHUB_RUN_ATTEMPT:'2'},read,gate));
  run.created_at=new Date(0).toISOString();
  await assert.rejects(authorize(env,read,gate));
});
