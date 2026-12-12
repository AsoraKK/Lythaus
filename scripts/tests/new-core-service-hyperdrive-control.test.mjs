import test from 'node:test';
import assert from 'node:assert/strict';
import { serviceControl } from '../ci/new-core-service-hyperdrive-control.mjs';
import { REPOSITORY } from '../ci/lythaus-new-core-schema-install-control.mjs';

const sha = 'a'.repeat(40), at = Date.parse('2026-12-10T12:00:00Z');
const workflow = '.github/workflows/new-core-production-service-hyperdrive.yml';
function fixture() {
  const owner=REPOSITORY.split('/')[0];
  const env = {GITHUB_ACTIONS:'true',GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_REPOSITORY:REPOSITORY,
    GITHUB_REPOSITORY_ID:'1010752912',GITHUB_REF:'refs/heads/main',GITHUB_REF_PROTECTED:'true',GITHUB_RUN_ATTEMPT:'1',
    GITHUB_ACTOR:owner,GITHUB_ACTOR_ID:'211295889',GITHUB_TRIGGERING_ACTOR:owner,GITHUB_SHA:sha,
    REQUESTED_CONTROL_SHA:sha,REQUESTED_SCHEMA_SHA:'050b1d1a3e973b367c28eae9617840e5d4816573',
    REQUESTED_TARGET:'lythaus/lythaus-new-core/main',GITHUB_RUN_ID:'123',GITHUB_JOB:'create',
    GITHUB_WORKFLOW_SHA:sha,GITHUB_WORKFLOW_REF:REPOSITORY+'/'+workflow+'@refs/heads/main',
    REQUESTED_SERVICE:'runtime',CONFIRM_CREATE:'true'};
  const run = {id:123,path:workflow,repository:{id:1010752912},head_branch:'main',head_sha:sha,event:'workflow_dispatch',
    run_attempt:1,actor:{id:211295889},triggering_actor:{id:211295889},status:'in_progress',created_at:new Date(at).toISOString()};
  const ref = {ref:'refs/heads/main',object:{sha}};
  const approval = {existing_owner_review_gate_verified:true,owner_approval_recorded:true};
  const read = async path => path.includes('/git/') ? ref : run;
  const gate = async args => { assert.equal(args.approvalComment,'Approve one unbound Lythaus production runtime Hyperdrive at '+sha+' run 123'); return approval; };
  return {env,run,ref,approval,execute:(time=at)=>serviceControl(env,'create',read,gate,()=>time)};
}
test('control binds role, protected source, owner approval and short window',async () => {
  const f = fixture(); assert.equal((await f.execute()).role,'runtime');
  for (const mutate of [f=>f.ref.object.sha='b'.repeat(40),f=>f.run.run_attempt=2,
    f=>f.run.actor.id=1,f=>f.approval.owner_approval_recorded=false,f=>f.env.REQUESTED_SERVICE='admin']) {
    const bad = fixture(); mutate(bad); await assert.rejects(bad.execute());
  }
  await assert.rejects(f.execute(at+30*60*1000),/source_or_window_changed/);
});
