import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {inlineDigest,releaseContext} from '../ci/new-core-inline-review.mjs';
import {transition} from '../ci/new-core-owner-dispatch.mjs';
import {baseline,compareWritten} from '../ci/new-core-written-state.mjs';
import {checkWritten,correctionPlan,correctionApproval,verifyLineage,checkChanges,verifyDeployments}
  from '../ci/new-core-corrective-placement.mjs';

const parent=JSON.parse(readFileSync('infrastructure/cloudflare/new-core-forward-parent.json'));
const receipt=JSON.parse(readFileSync('infrastructure/cloudflare/new-core-forward-placement.json'));
const sha='a'.repeat(40),start='2027-02-01T12:00:00.000Z',checks=['11','12','13','14','15'];
const checkpoint={...receipt.checkpoint,id:'fixture12345',started:'2027-02-01T08:00:00.000Z',
  completed:'2027-02-01T08:02:00.000Z',expires:'2027-02-03T08:00:00.000Z'};
const decision={checkpoint,expiresAt:'2027-02-01T16:00:00.000Z',auditRunId:21,auditArtifactId:22,auditDigest:'c'.repeat(64)};
const plan=correctionPlan(sha,start,checks,decision);

test('the diagnostic commit is pinned to the previous controller and exact reviewed files',()=>{
  const files=['.github/workflows/new-core-forward-stage.yml','docs/runbooks/new-core-release-guard.md',
    'scripts/ci/new-core-candidate-run.mjs','scripts/ci/new-core-corrective-placement.mjs',
    'scripts/ci/new-core-forward-stage.mjs','scripts/ci/new-core-written-state.mjs','scripts/tests/new-core-candidates.test.mjs',
    'scripts/tests/one-cutover-recovery-corrective.test.mjs'];
  const lineage=sha+' 4b8047a099fbac5805c3902b6311cd99827e61bb';
  verifyLineage(sha,lineage,files);
  assert.throws(()=>verifyLineage(sha,sha+' '+receipt.executableSha,files),/lineage/);
  for(const changed of [files.slice(1),[...files,'apps/server.ts'],[...files,'.github/workflows/production-release.yml']])
    assert.throws(()=>verifyLineage(sha,lineage,changed),/lineage/);
  assert.throws(()=>verifyLineage(sha,lineage+' '+parent.sha,files),/lineage/);
  assert.equal(plan.receiptDigest,inlineDigest(receipt));
  assert.equal(plan.expiresAt,decision.expiresAt);
  assert.equal(plan.executableSha,receipt.executableSha);
  assert.deepEqual(plan.candidates,receipt.candidates);
  for(const flag of ['openIngress','authorizeWrites','enableBackground','publicTraffic','successorRestored']){
    assert.equal(plan[flag],false);
    assert.notEqual(releaseContext({...plan,[flag]:true}),releaseContext(plan));
  }
  assert.notEqual(releaseContext({...plan,checks:checks.toReversed()}),releaseContext(plan));
  for(const at of ['wrong','2027-02-01T08:01:00.000Z','2027-02-01T11:29:59.999Z','2027-02-01T15:58:00.000Z',plan.expiresAt])
    assert.throws(()=>correctionPlan(sha,at,checks,decision),/interval|checkpoint/);
  assert.throws(()=>correctionPlan(sha,start,[...checks.slice(1),'12'],decision),/checks/);
});

test('no implicit replacement, original approval, failed backup, audit replay or extended deadline',()=>{
  assert.throws(()=>correctionPlan(sha,start,checks),/decision/);
  const make=patch=>correctionPlan(sha,start,checks,{...decision,...patch});
  for(const patch of [{auditRunId:receipt.auditRunId},{auditDigest:receipt.auditDigest},
    {auditArtifactId:receipt.auditArtifactId},{auditRunId:11},{expiresAt:'2027-02-01T16:00:00.001Z'},
    {checkpoint:receipt.checkpoint},{latest:true},{checkpoint:null}])
    assert.throws(()=>make(patch),/fenced_correction_/);
  for(const change of [{id:receipt.checkpoint.id},{id:'latest'},{source:'wrong'},{main:'other'},{required:false},
    {emergency:true},{protected:true},{state:'pending'},{deleted:start},{completed:start},{expires:decision.expiresAt},
    {started:'2026-12-23T08:00:00.000Z'},{bytes:0},{volume:null},{restored:true}])
    assert.throws(()=>make({checkpoint:{...checkpoint,...change}}),/checkpoint|interval/);
  const other=make({checkpoint:{...checkpoint,id:'fixture12346'}});
  assert.notEqual(other.recoveryDecisionDigest,plan.recoveryDecisionDigest);
  assert.notEqual(releaseContext(other),releaseContext(plan));
  assert.notEqual(releaseContext(make({auditArtifactId:23})),releaseContext(plan));
});

test('no release from a stale assessment, replayed run, or extra dispatch authority',()=>{
  const raw={action:plan.action,approvedAt:start,decision,files:{review:{humanApproval:false,openBlockers:0}}};
  assert.throws(()=>correctionApproval(plan,raw,'17'),/inline_review_lineage/);
  assert.throws(()=>correctionApproval(plan,{...raw,decision:{...decision,auditArtifactId:23}},'17'),/input/);
  for(const changes of [{authorizeWrites:true},{openIngress:true},{approvedAt:plan.expiresAt},{files:null,plan}])
    assert.throws(()=>correctionApproval(plan,{...raw,...changes},'17'),/input/);
  for(const id of [plan.restrictedStageRunId,plan.auditRunId,...checks])
    assert.throws(()=>correctionApproval(plan,raw,String(id)),/input/);
});

test('diagnosis preserves the entire original projection and only reports fixed categories',()=>{
  assert.equal(inlineDigest(baseline),receipt.snapshotDigest);
  const now=Date.parse(start);
  const marker={...structuredClone(baseline),branch:checkpoint.source,snapshotAt:start};
  marker.facts.counts.boot=new Date(marker.facts.counts.boot);
  marker.facts.pressure.observed=new Date(now);
  checkWritten(marker,now,checkpoint);
  assert.deepEqual(compareWritten(marker,now),{snapshotAt:start,digest:receipt.snapshotDigest,differences:[]});
  assert.throws(()=>checkWritten(marker,now,{}),/checkpoint/);
  assert.throws(()=>checkWritten(marker,now,{completed:start}),/checkpoint/);
  assert.throws(()=>checkWritten(marker,now-1,checkpoint),/clock/);
  assert.throws(()=>checkWritten(marker,now+120000,checkpoint),/stale/);
  checkWritten(marker,now+119999,checkpoint);
  for(const [path,code] of [
    ['branch','branch'],['inventorySha256','inventory'],['tables','relations'],['sequences','relations'],
    ['facts.pressure.clients','capacity'],['facts.effects.queued','effects'],['facts.extra','digest'],
    ...['schema','acl','migrations','matrix','entries'].map(k=>['facts.'+k,k]),
    ...['boot','reset','ins','upd','del'].map(k=>['facts.counts.'+k,k])
  ]) {
    const m=structuredClone(marker);
    const keys=path.split('.'),last=keys.pop();
    keys.reduce((obj,k)=>obj[k],m)[last]='private-value';
    const report=compareWritten(m,now);
    assert.ok(report.differences.includes(code),path);
    assert.ok(!JSON.stringify(report).includes('private-value'));
    assert.throws(()=>checkWritten(m,now,checkpoint),new RegExp('written_primary_.*'+code));
  }
});

test('fresh pressure alone cannot replace full written-state or change-history evidence',()=>{
  const marker={branch:'xwkb9quljkzd',snapshotAt:start,tables:102,sequences:0,inventorySha256:'0'.repeat(64),
    facts:{pressure:receipt.capacity}};
  assert.throws(()=>checkWritten(marker,Date.parse(start),checkpoint),/written_primary/);
  assert.throws(()=>checkChanges([],[],0,0),/fence_history/);
  assert.throws(()=>checkChanges([{raw:{method:'POST'}}],[],0,0),/fence_history/);
});

test('every step pins its actual prior deployment even on the correct Worker version',async()=>{
  const c=parent.candidates[0];
  const api=async step=>{
    if(step==='identity')return {id:c.workerId,name:'lythaus-public-api-development',subdomain:{enabled:false,previews_enabled:false}};
    if(step==='weights')return {deployments:[{id:'11111111-1111-1111-1111-111111111111',versions:[{version_id:c.id,percentage:100}]}]};
    assert.fail('unverified deployment');
  };
  await assert.rejects(verifyDeployments(api,[],new Map()),/deployment_changed/);
});

test('placing a forward correction stops with the existing fence on partial failure',async()=>{
  const active={...plan,approvedAt:new Date(Date.now()-3000).toISOString(),expiresAt:new Date(Date.now()+300000).toISOString()};
  const parents=parent.candidates.map(c=>({version:c.id}));
  const inspect=async placed=>({count:placed.length,services:parents.map((p,i)=>placed.includes(plan.candidates[i].id)?
    {version:plan.candidates[i].id,deploymentId:'first',active:true,weight:100}:{...p,active:false})});
  const writes=[];
  const refresh=async()=>{if(writes.length)throw Error('changed');};
  const post=async(path,body)=>{writes.push(body.versions);return 'first';};
  await assert.rejects(transition(active,inspect,refresh,post,()=>{},parents),/changed/);
  assert.deepEqual(writes,[[{version_id:plan.versions.jobs,percentage:100}]]);
  writes.length=0;
  await assert.rejects(transition(active,inspect,refresh,post,()=>{}),/prior/);
  assert.equal(writes.length,0);
});
