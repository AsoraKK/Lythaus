import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import YAML from 'yaml';
import { packet, reviewedStatements, verifyGetControl } from '../ci/new-core-runtime-get-control.mjs';
import { inspectRuntimeGetStep } from '../ci/new-core-service-login-check.mjs';
import { SCHEMA_SHA } from '../ci/lythaus-new-core-secret-preflight.mjs';

const path = '.github/workflows/new-core-runtime-get-apply.yml';
const repository = new URL('https://github.com/AsoraKK/Lythaus/').pathname.slice(1,-1);
const actor = {id:211295889};
const sha = 'a'.repeat(40);
const forecastSha = '119e7795b2c3872b0267342c8860e93971fae438';
const comment = 'Approve new-core Runtime GET grants '+packet+' at '+sha+' run 101';
function fixture(mode) {
  const env = {GITHUB_ACTIONS:'true',GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_REPOSITORY:repository,
    GITHUB_REPOSITORY_ID:'1010752912',GITHUB_REF:'refs/heads/main',GITHUB_REF_PROTECTED:'true',
    GITHUB_RUN_ATTEMPT:'1',GITHUB_ACTOR:repository.split('/')[0],GITHUB_ACTOR_ID:String(actor.id),
    GITHUB_TRIGGERING_ACTOR:repository.split('/')[0],GITHUB_SHA:sha,REQUESTED_CONTROL_SHA:sha,
    REQUESTED_SCHEMA_SHA:SCHEMA_SHA,REQUESTED_TARGET:'lythaus/lythaus-new-core/main',
    GITHUB_RUN_ID:'101',GITHUB_WORKFLOW_SHA:sha,GITHUB_WORKFLOW_REF:repository+'/'+path+'@refs/heads/main',
    GITHUB_JOB:mode==='plan'?'plan':'apply',REQUESTED_PACKET:packet,CONFIRM_READS:'true'};
  const current = {id:101,repository:{id:1010752912},path,head_branch:'main',head_sha:sha,event:'workflow_dispatch',
    run_attempt:1,actor,triggering_actor:actor,created_at:'2026-12-11T19:00:00Z',status:'in_progress'};
  const prior = {...current,id:48872600385,path:'.github/workflows/lythaus-new-core-secret-preflight.yml',
    head_sha:forecastSha,status:'completed',conclusion:'success'};
  const job = {id:150292904323,run_id:prior.id,head_sha:forecastSha,run_attempt:1,status:'completed',conclusion:'success',
    name:'Forecast the new-core Runtime GET grants',steps:[
      {name:'Check the scoped migration session and Runtime access in a read-only transaction',conclusion:'success'},
      {name:'Confirm both reads are denied in the independent Runtime session',conclusion:'success'}]};
  const reviews = [{state:'approved',user:actor,environments:[{id:18972418184,name:'production'}]}];
  const ref = {ref:'refs/heads/main',object:{sha}};
  const map = {'/git/ref/heads/main':ref,'/actions/runs/101':current,'/actions/runs/48872600385':prior,
    '/actions/jobs/150292904323':job,'/actions/runs/48872600385/approvals':reviews};
  const state = {elapsed:0,approval:comment,env,current,prior,job,reviews,ref};
  state.run = () => verifyGetControl(env,mode,{read:async key=>map[key],now:()=>Date.parse(current.created_at)+state.elapsed,
    gate:async options=>{
      assert.equal(options.environmentId,18972418184);
      assert.equal(options.requireApproval,mode!=='plan');
      return {existing_owner_review_gate_verified:true,owner_approval_recorded:state.approval===options.approvalComment};
    }});
  return state;
}

test('dispatch and every credential step pin the exact new-core forecast and expire at thirty minutes',async()=>{
  for (const mode of ['plan','review','before','apply','after']) {
    const f = fixture(mode);
    const receipt = await f.run();
    assert.equal(receipt.comment,comment);
    assert.equal(receipt.expires,'2026-12-11T19:30:00.000Z');
    f.elapsed=1799999;
    assert.equal(receipt.withinWindow(),true);
    f.elapsed++;
    assert.equal(receipt.withinWindow(),false);
    await assert.rejects(f.run(),/source_or_window_changed/);
    f.elapsed=-1;
    await assert.rejects(f.run(),/source_or_window_changed/);
    f.elapsed=0;
    if (mode!=='plan') for (const approval of ['',comment+' ',comment.replace('run 101','run 100')]) {
      f.approval=approval;
      await assert.rejects(f.run(),/forecast_or_review_missing/);
    }
  }
});

test('changed main, operator, target, packet, inherited approvals and incomplete or rerun receipts stop execution',async()=>{
  for (const change of [
    f=>f.env.GITHUB_REF_PROTECTED='false',f=>f.env.GITHUB_RUN_ATTEMPT='2',f=>f.env.GITHUB_JOB='plan',
    f=>f.env.GITHUB_WORKFLOW_SHA='b'.repeat(40),f=>f.env.GITHUB_WORKFLOW_REF+='x',f=>f.env.CONFIRM_READS='false',
    f=>f.env.REQUESTED_TARGET='other',f=>f.env.REQUESTED_PACKET='0'.repeat(64),f=>f.ref.object.sha=forecastSha,
    f=>f.current.actor={id:2},f=>f.current.status='completed',f=>f.prior.triggering_actor={id:2},
    f=>f.prior.run_attempt=2,f=>f.prior.head_sha=sha,f=>f.prior.conclusion='failure',f=>f.job.id++,
    f=>f.job.steps[0].conclusion='failure',f=>f.job.steps.pop(),f=>f.job.run_id++,f=>f.reviews.pop(),
    f=>f.reviews[0].environments[0].id++,f=>f.reviews[0].user={id:1},
  ]) {
    const f=fixture('apply');
    change(f);
    await assert.rejects(f.run(),undefined,String(change));
  }
  await assert.rejects(inspectRuntimeGetStep({},'apply'),/job_context/);
  await assert.rejects(inspectRuntimeGetStep({LYTHAUS_NEW_CORE_MIGRATION_DATABASE_URL:'unused'},'before'),/job_context/);
});

test('manual job isolates the two credentials, shares the migration lock and reads back after a lost response',()=>{
  const flow=YAML.parse(readFileSync(path,'utf8'));
  assert.deepEqual(Object.keys(flow.on),['workflow_dispatch']);
  assert.deepEqual(flow.permissions,{contents:'read',actions:'read'});
  assert.deepEqual(flow.concurrency,{group:'lythaus-new-core-schema-only','cancel-in-progress':false});
  assert.deepEqual(Object.keys(flow.jobs),['plan','apply']);
  assert.doesNotMatch(JSON.stringify(flow.jobs.plan),/secrets\./);
  const {needs,environment,steps}=flow.jobs.apply;
  assert.equal(needs,'plan');
  assert.equal(environment,'production');
  assert.match(steps[3].run,/get-control.mjs review$/);
  for (const [i,mode] of ['before','apply','after'].entries()) {
    const step=steps[4+i];
    assert.equal(step.run,'node scripts/ci/new-core-runtime-get-apply.mjs '+mode);
    assert.deepEqual(Object.keys(step.env),['GH_TOKEN','PLANETSCALE_API_TOKEN',
      mode==='apply'?'LYTHAUS_NEW_CORE_MIGRATION_DATABASE_URL':'SERVICE_DATABASE_URL']);
    assert.deepEqual(JSON.stringify(step).match(/secrets\.LYTHAUS_[A-Z_]+/g),
      ['secrets.LYTHAUS_NEW_CORE_'+(mode==='apply'?'MIGRATION':'RUNTIME')+'_DATABASE_URL']);
  }
  assert.equal(steps[4].id,'before');
  assert.match(steps[6].if,/!cancelled\(\) && steps.before.outcome == 'success'/);
  assert.deepEqual(reviewedStatements().map(sql=>sql.replace(/\s+/g,' ')),[
    'GRANT USAGE ON SCHEMA editorial TO lythaus_runtime',
    'GRANT SELECT (id, title, post_id, published_at) ON editorial.publications TO lythaus_runtime',
    'GRANT SELECT (id, user_id, reward_id, reward_level, reward_title, redeemed_at, status) ON trust.reward_redemptions TO lythaus_runtime',
  ]);
});
