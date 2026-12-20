import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash,randomUUID} from 'node:crypto';
import {parse} from 'yaml';
import {pins} from '../ci/new-core-candidates.mjs';
import {checkInputs} from '../ci/new-core-release-guard.mjs';
import {packet,transition,verifyCompiled} from '../ci/new-core-owner-dispatch.mjs';

const {workers,accountId}=checkInputs();
const names=Object.keys(workers);
const services=['public','admin','jobs','coordinator'];
const candidates=names.map((name,i)=>({id:randomUUID(),workerId:pins[i].id,
  module:createHash('sha256').update(name).digest('hex')}));
const plan={candidates,approvedAt:new Date(Date.now()-3000).toISOString(),releaseRunId:777,
  expiresAt:new Date(Date.now()+300000).toISOString(),versions:Object.fromEntries(services.map((s,i)=>[s,candidates[i].id])),
  action:'FENCED_PLACEMENT_ONLY',openIngress:false,ownerTestingOnly:true,application:true,publicTraffic:false,
  enableBackground:false,authorizeWrites:false,exclusiveChangeWindow:true,workers};

test('only exact rebuilt modules and a complete original recovery projection can be admitted',()=>{
  const modules=Object.fromEntries(names.map(name=>[name,Buffer.from(name).toString('base64')]));
  verifyCompiled(plan,modules);
  for(const name of names) assert.throws(()=>verifyCompiled(plan,{...modules,[name]:'YWJj'}),/fenced_source/);
  const {releaseRunId,...draft}=plan;
  const input={plan:draft,projection:{}};
  assert.throws(()=>packet(input,releaseRunId),/rehearsal_projection/);
  for(const change of [{openIngress:true},{authorizeWrites:true},{publicTraffic:true},{enableBackground:true},
    {application:false},{releaseRunId},{workers:{}},{exclusiveChangeWindow:false}])
    assert.throws(()=>packet({...input,plan:{...draft,...change}},releaseRunId),/fenced_scope/);
});

test('placement checks every result at 100 percent and never retries or rolls back on uncertainty',async()=>{
  const operations=[],ids=names.map(()=>randomUUID());
  const inspect=async placed=>({activationAuthorized:false,count:placed.length===4?6:0,
    services:candidates.map(({id},i)=>placed.includes(id)
      ? {active:true,version:id,deploymentId:ids[i],weight:100}
      : {active:false,version:pins[i].version})});
  const post=async(path,body)=>{
    const i=[2,3,0,1][operations.length];
    assert.equal(path,'/accounts/'+accountId+'/workers/scripts/'+pins[i].name+'/deployments');
    assert.deepEqual(body.versions,[{version_id:candidates[i].id,percentage:100}]);
    operations.push(i);
    return ids[i];
  };
  let checks=0;
  const run=(p=plan,refresh=()=>{checks++;},write=post)=>transition(p,inspect,refresh,write,()=>{});
  assert.equal((await run()).count,6);
  assert.equal(checks,5);
  assert.deepEqual(operations,[2,3,0,1]);
  operations.length=0;
  await assert.rejects(run({...plan,expiresAt:new Date(Date.now()+60000).toISOString()}),/fenced_time/);
  assert.equal(operations.length,0);
  await assert.rejects(run(plan,()=>{if(operations.length===2)throw Error('drift');}),/drift/);
  assert.deepEqual(operations,[2,3]);
  operations.length=0;
  await assert.rejects(run(plan,undefined,async(...args)=>{await post(...args);return randomUUID();}),/fenced_placement/);
  assert.deepEqual(operations,[2]);
  operations.length=0;
  await assert.rejects(run(plan,undefined,async(...args)=>{await post(...args);throw Error('transport');}),/transport/);
  assert.deepEqual(operations,[2]);
});

test('fenced release reuses exact protected governance and cannot reach public release or smoke jobs',()=>{
  const jobs=parse(readFileSync('.github/workflows/production-release.yml','utf8')).jobs;
  const job=jobs.preflight;
  assert.equal(job.environment,'production');
  assert.match(job.if,/github.ref_protected.*github.sha == inputs.release_sha.*github.run_attempt == 1/);
  const index=job.steps.findIndex(s=>s.run?.endsWith('new-core-owner-dispatch.mjs --place'));
  const governance=job.steps.findIndex(s=>s.id==='governance');
  assert.ok(governance>0 && index>governance && !job.steps[governance].if);
  assert.equal(job.steps[index].if,"inputs.release_mode == 'owner_testing_fenced'");
  for(const key of ['provider_evidence','production_smoke','manifest'])
    assert.match(jobs[key].if,/inputs.release_mode != 'owner_testing_fenced'/);
  for(const key of ['web','admin','workers','marketing','app_only'])assert.ok(jobs[key].needs.includes('provider_evidence'));
  assert.match(jobs.rollback.if,/needs.workers.result == 'success'/);
  assert.equal(job.steps.find(s=>s.id==='recovery').if,"inputs.release_mode != 'owner_testing_fenced'");
});
