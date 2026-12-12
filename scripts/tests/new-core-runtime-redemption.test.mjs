import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import YAML from 'yaml';
import { packet, reviewedStatements, verifyRedemptionControl, requireVerifiedGetBaseline } from '../ci/new-core-runtime-redemption-control.mjs';
import { inspectRuntimeRedemptionStep } from '../ci/new-core-service-login-check.mjs';
import { SCHEMA_SHA } from '../ci/lythaus-new-core-secret-preflight.mjs';

const path = '.github/workflows/new-core-runtime-redemption-apply.yml';
const repository = new URL('https://github.com/AsoraKK/Lythaus/').pathname.slice(1,-1);
const actor = {id:211295889};
const sha = 'a'.repeat(40);
const getSha = '33a7968bfb3f3e24265395cf6115ac77afb35e2e';
const comment = 'Approve new-core Runtime redemption inserts '+packet+' at '+sha+' run 101';

test('the separate grant requires the exact post-GET Runtime readback from the reviewed job',()=>{
  const readback = {
    status:'RUNTIME_GET_GRANTS_VERIFIED_READ_ONLY',schemaUsage:1,columnSelects:11,
    packetSha256:'ab5029692042c25c4ba59ae75c2d2d11fab8182263cf1bbf695c4b0ce3c2f66f',
    aclSha256:'4f9ea6d868e8fd49a50b62e8d9d369968818c9bbeaad1d2ade99433f8d7a13fc',
    membershipSha256:'dcbaac7659193021c8751631d03fead37197aa9af93b50a5e243e9549ac69e8c',
  };
  assert.doesNotThrow(()=>requireVerifiedGetBaseline(readback));
  for (const change of [
    {status:'RUNTIME_GET_GRANTS_ABSENT'},{status:'RUNTIME_GET_COMMITTED'},{schemaUsage:2},{columnSelects:10},
    {packetSha256:packet},{membershipSha256:'0'.repeat(64)},{aclSha256:undefined},
    {aclSha256:'f6187743eb3750f3888d7d676ad8382d4fc9d98ee8af2738549867ac6e671442'},
  ]) assert.throws(()=>requireVerifiedGetBaseline({...readback,...change}),/runtime_get_receipt_changed/);
});

function fixture(mode) {
  const env = {GITHUB_ACTIONS:'true',GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_REPOSITORY:repository,
    GITHUB_REPOSITORY_ID:'1010752912',GITHUB_REF:'refs/heads/main',GITHUB_REF_PROTECTED:'true',
    GITHUB_RUN_ATTEMPT:'1',GITHUB_ACTOR:repository.split('/')[0],GITHUB_ACTOR_ID:String(actor.id),
    GITHUB_TRIGGERING_ACTOR:repository.split('/')[0],GITHUB_SHA:sha,REQUESTED_CONTROL_SHA:sha,
    REQUESTED_SCHEMA_SHA:SCHEMA_SHA,REQUESTED_TARGET:'lythaus/lythaus-new-core/main',
    GITHUB_RUN_ID:'101',GITHUB_WORKFLOW_SHA:sha,GITHUB_WORKFLOW_REF:repository+'/'+path+'@refs/heads/main',
    GITHUB_JOB:mode==='plan'?'plan':'apply',REQUESTED_PACKET:packet,CONFIRM_REDEMPTION:'true'};
  const current = {id:101,repository:{id:1010752912},path,head_branch:'main',head_sha:sha,event:'workflow_dispatch',
    run_attempt:1,actor,triggering_actor:actor,created_at:'2026-12-12T08:00:00Z',status:'in_progress'};
  const prior = {...current,id:48941733301,path:'.github/workflows/new-core-runtime-get-apply.yml',
    head_sha:getSha,status:'completed',conclusion:'success'};
  const job = {id:150528155550,run_id:prior.id,head_sha:getSha,run_attempt:1,status:'completed',conclusion:'success',
    name:'Grant only the twelve new-core Runtime read privileges',steps:[
      {name:'Require the original Runtime ACL and both denials',conclusion:'success'},
      {name:'Recheck grantor and recipient and commit only the reviewed GET privileges',conclusion:'success'},
      {name:'Independently read back as Runtime even if the commit reply was lost',conclusion:'success'}]};
  const reviews = [{state:'approved',user:actor,
    comment:'Approve new-core Runtime GET grants ab5029692042c25c4ba59ae75c2d2d11fab8182263cf1bbf695c4b0ce3c2f66f at '+getSha+' run 48941733301',
    environments:[{id:18972418184,name:'production'}]}];
  const ref = {ref:'refs/heads/main',object:{sha}};
  const map = {'/git/ref/heads/main':ref,'/actions/runs/101':current,'/actions/runs/48941733301':prior,
    '/actions/jobs/150528155550':job,'/actions/runs/48941733301/approvals':reviews};
  const state = {elapsed:0,approval:comment,env,current,prior,job,reviews,ref};
  state.run = () => verifyRedemptionControl(env,mode,{read:async key=>map[key],now:()=>Date.parse(current.created_at)+state.elapsed,
    gate:async options=>{
      assert.equal(options.environmentId,18972418184);
      assert.equal(options.requireApproval,mode!=='plan');
      return {existing_owner_review_gate_verified:true,owner_approval_recorded:state.approval===options.approvalComment};
    }});
  return state;
}

test('dispatch and every credential step pin the exact GET grant and independent readback and expire at thirty minutes',async()=>{
  for (const mode of ['plan','review','before','apply','after']) {
    const f = fixture(mode);
    const receipt = await f.run();
    assert.equal(receipt.comment,comment);
    assert.equal(receipt.expires,'2026-12-12T08:30:00.000Z');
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
      await assert.rejects(f.run(),/get_readback_or_review_missing/);
    }
  }
});

test('redemption stops on changed main, operator, target, packet, inherited approvals and incomplete or rerun receipts stop execution',async()=>{
  for (const change of [
    f=>f.env.GITHUB_REF_PROTECTED='false',f=>f.env.GITHUB_RUN_ATTEMPT='2',f=>f.env.GITHUB_JOB='plan',
    f=>f.env.GITHUB_WORKFLOW_SHA='b'.repeat(40),f=>f.env.GITHUB_WORKFLOW_REF+='x',f=>f.env.CONFIRM_REDEMPTION='false',
    f=>f.env.REQUESTED_TARGET='other',f=>f.env.REQUESTED_PACKET='0'.repeat(64),f=>f.ref.object.sha=getSha,
    f=>f.current.actor={id:2},f=>f.current.status='completed',f=>f.prior.triggering_actor={id:2},
    f=>f.prior.run_attempt=2,f=>f.prior.head_sha=sha,f=>f.prior.conclusion='failure',f=>f.job.id++,
    f=>f.prior.id=48936467070,f=>f.job.id=150510958414,f=>f.job.conclusion='cancelled',
    f=>f.job.run_attempt=2,f=>f.job.head_sha=sha,f=>f.reviews[0].comment=f.reviews[0].comment.replace('48941733301','48936467070'),
    f=>f.job.steps[0].conclusion='failure',f=>f.job.steps[1].conclusion='skipped',f=>f.job.steps[2].conclusion='failure',
    f=>f.reviews[0].comment+=' ',f=>f.prior.status='waiting',f=>f.job.steps.pop(),f=>f.job.run_id++,f=>f.reviews.pop(),
    f=>f.reviews[0].environments[0].id++,f=>f.reviews[0].user={id:1},
  ]) {
    const f=fixture('apply');
    change(f);
    await assert.rejects(f.run(),undefined,String(change));
  }
  await assert.rejects(inspectRuntimeRedemptionStep({},'apply'),/job_context/);
  await assert.rejects(inspectRuntimeRedemptionStep({LYTHAUS_NEW_CORE_MIGRATION_DATABASE_URL:'unused'},'before'),/job_context/);
});

test('redemption job isolates the two credentials, shares the migration lock and reads back after a lost response',()=>{
  const flow=YAML.parse(readFileSync(path,'utf8'));
  assert.deepEqual(Object.keys(flow.on),['workflow_dispatch']);
  assert.deepEqual(flow.permissions,{contents:'read',actions:'read'});
  assert.deepEqual(flow.concurrency,{group:'lythaus-new-core-schema-only','cancel-in-progress':false});
  assert.deepEqual(Object.keys(flow.jobs),['plan','apply']);
  assert.doesNotMatch(JSON.stringify(flow.jobs.plan),/secrets\./);
  const {needs,environment,steps}=flow.jobs.apply;
  assert.equal(needs,'plan');
  assert.equal(environment,'production');
  assert.match(steps[3].run,/redemption-control.mjs review$/);
  for (const [i,mode] of ['before','apply','after'].entries()) {
    const step=steps[4+i];
    assert.equal(step.run,'node scripts/ci/new-core-runtime-redemption-apply.mjs '+mode);
    assert.deepEqual(Object.keys(step.env),[...(mode==='after'?['COMMITTED_FINGERPRINT']:[]),'GH_TOKEN','PLANETSCALE_API_TOKEN',
      mode==='apply'?'LYTHAUS_NEW_CORE_MIGRATION_DATABASE_URL':'SERVICE_DATABASE_URL']);
    assert.deepEqual(JSON.stringify(step).match(/secrets\.LYTHAUS_[A-Z_]+/g),
      ['secrets.LYTHAUS_NEW_CORE_'+(mode==='apply'?'MIGRATION':'RUNTIME')+'_DATABASE_URL']);
  }
  assert.equal(steps[4].id,'before');
  assert.equal(steps[5].id,'grant');
  assert.equal(steps[6].env.COMMITTED_FINGERPRINT,'${{ steps.grant.outputs.fingerprint }}');
  assert.match(steps[6].if,/!cancelled\(\) && steps.before.outcome == 'success'/);
  assert.deepEqual(reviewedStatements().map(sql=>sql.replace(/\s+/g,' ')),[
    'GRANT INSERT (id, user_id, reward_id, reward_level, reward_title) ON trust.reward_redemptions TO lythaus_runtime',
  ]);
});
