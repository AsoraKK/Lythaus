import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {inlineDigest,releaseContext} from '../ci/new-core-inline-review.mjs';
import {transition} from '../ci/new-core-owner-dispatch.mjs';
import {baseline,compareWritten} from '../ci/new-core-written-state.mjs';
import {verifyAdminPrimary} from '../ci/new-core-admin-release.mjs';
import {eventCovers,matchingEvent,priorObservation,resetProjection,restartDecision,restartHistory,restartSample}
  from '../ci/new-core-primary-restart.mjs';
import {checkWritten,correctionPlan,correctionApproval,verifyLineage,checkChanges,verifyDeployments}
  from '../ci/new-core-corrective-placement.mjs';

const parent=JSON.parse(readFileSync('infrastructure/cloudflare/new-core-forward-parent.json'));
const receipt=JSON.parse(readFileSync('infrastructure/cloudflare/new-core-forward-placement.json'));

test('Admin release reports only verified nested primary facts and stops on missing or ambiguous evidence',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2027-01-05T12:00:00.000Z')});
  const now=Date.now(),time=offset=>new Date(now+offset).toISOString();
  const db={id:'87dbkhprjh30',name:'lythaus-new-core',kind:'postgresql'};
  const branch={id:'xwkb9quljkzd',name:'main',kind:'postgresql',production:true,ready:true,deletion_protected:true,deleted_at:null};
  const backup={id:'fixture12345',database_branch:branch,started_at:time(-120000),completed_at:time(-60000),
    expires_at:time(86400000),state:'success',size:4096,emergency:false,deleted_at:null};
  const request=async(url,options)=>{
    assert.equal(options.method,'GET');
    const data=url.endsWith('/'+backup.id)?backup:url.includes('/backups?')?{data:[backup],total_count:1}
      :url.endsWith('/branches/main')?branch:db;
    return Response.json(data);
  };
  const env={PLANETSCALE_API_TOKEN:'fixture:only',ADMIN_DATABASE_URL:'admin',LEDGER_DATABASE_URL:'ledger'};
  const calls=[];
  const snapshot={...baseline,branch:branch.id,snapshotAt:time(0)};
  const run=marker=>verifyAdminPrimary(env,request,async value=>{calls.push(value);},async value=>{calls.push(value);return marker;});
  assert.deepEqual(await run(snapshot),{branch:branch.id,backup:backup.id,completed:backup.completed_at,
    expires:backup.expires_at,restoreClaimed:false,observed:snapshot.snapshotAt,permissions:baseline.facts.entries,
    matrix:baseline.facts.matrix,ambiguous:0});
  assert.deepEqual(calls,['admin','ledger']);
  for(const patch of [{facts:undefined,...baseline.facts},{branch:'other'},{facts:{...baseline.facts,effects:undefined}},
    {facts:{...baseline.facts,effects:{ambiguous:1}}},{facts:{...baseline.facts,entries:0}},{facts:{...baseline.facts,matrix:''}}])
    await assert.rejects(run({...snapshot,...patch}),/primary_snapshot/);
});
const sha='a'.repeat(40),start='2027-02-01T12:00:00.000Z',checks=['11','12','13','14','15'];
const checkpoint={...receipt.checkpoint,id:'fixture12345',started:'2027-02-01T08:00:00.000Z',
  completed:'2027-02-01T08:02:00.000Z',expires:'2027-02-03T08:00:00.000Z'};
const decision={checkpoint,expiresAt:'2027-02-01T16:00:00.000Z',auditRunId:21,auditArtifactId:22,auditDigest:'c'.repeat(64)};
const plan=correctionPlan(sha,start,checks,decision);

test('restart reconciliation is pinned to the diagnostic controller and exact reviewed files',()=>{
  const files=['docs/runbooks/new-core-release-guard.md','scripts/ci/new-core-corrective-placement.mjs',
    'scripts/ci/new-core-forward-stage.mjs','scripts/ci/new-core-primary-restart.mjs','scripts/tests/one-cutover-recovery-corrective.test.mjs'];
  const lineage=sha+' 5c68e1efc597b9c185ed39abf1581d8a249b2c2a';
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

const boot='2026-12-24T01:00:12.000Z';
const move={id:'fixture-only',method:'restart',state:'succeeded',started_at:'2026-12-24T01:00:00Z',completed_at:'2026-12-24T01:01:00Z'};
const maintenance={id:'other-fixture',state:'completed',scheduled_at:move.started_at,completed_at:move.completed_at,
  branch:{id:'xwkb9quljkzd',name:'main',deleted_at:null}};
const historyFor=(moves,events=[],next_page=null)=>restartHistory('fixture:only',async(url,opts)=>{
  assert.equal(opts.method,'GET');
  assert.equal(opts.redirect,'error');
  assert.ok(url.startsWith('https://api.planetscale.com/v1/organizations/lythaus/databases/lythaus-new-core/'));
  const data=url.endsWith('/branches/main/switchovers?per_page=100')?moves:events;
  return {ok:true,json:async()=>({data,next_page})};
});

test('a boot must fall inside a completed primary event with no conflicting change',async()=>{
  const history=await historyFor([move],[maintenance]);
  const {events}=matchingEvent(history,boot);
  assert.deepEqual(events.map(e=>e.kind),['restart','maintenance']);
  assert.ok(!JSON.stringify(history).includes('fixture'));
  assert.ok(!eventCovers(events[0],start));
  const a={boot,matches:true,snapshotAt:'2026-12-24T14:00:00.000Z'},b={...a,snapshotAt:'2026-12-24T14:00:30.000Z'};
  assert.deepEqual(restartDecision(a,b,history,42),{boot,events,runId:42});
  for(const changed of [a,{...b,matches:false},{...b,boot:start}]) assert.equal(restartDecision(a,changed,history,42),null);
  for(const invalid of [
    await historyFor([]),await historyFor([move,move]),await historyFor([move],[],2),
    await historyFor([{...move,method:'switchover'}]),await historyFor([{...move,state:'running'}]),
    await historyFor([move],[{...maintenance,branch:{...maintenance.branch,name:'other'}}]),
    await restartHistory('fixture:only',async()=>({ok:false,status:403})),
    await restartHistory('fixture:only',async()=>{throw Error('private-value');})
  ]) {
    assert.equal(matchingEvent(invalid,boot),null);
    assert.ok(!JSON.stringify(invalid).includes('private-value'));
  }
});

test('a later boot or matching tables cannot silently ratify a new projection',()=>{
  const m={...structuredClone(baseline),branch:checkpoint.source,snapshotAt:start};
  m.facts.counts={boot:new Date(boot),ins:'0',upd:'0',del:'0',reset:null};
  const now=Date.parse(start),sample=restartSample(m,now);
  assert.equal(sample.digest,resetProjection(boot));
  assert.notEqual(sample.digest,priorObservation.digest);
  assert.equal(sample.matches,false);
  assert.throws(()=>checkWritten(m,now,checkpoint,{boot}),/written_primary/);
  assert.throws(()=>correctionPlan(sha,start,checks,{...decision,restart:{boot,events:[],runId:42}}),/restart_decision/);
  for(const patch of [{ins:'1'},{upd:'1'},{del:'1'},{reset:boot},{boot:start},{ins:'private-value'}]) {
    const changed=structuredClone(m);
    Object.assign(changed.facts.counts,patch);
    const report=restartSample(changed,now);
    assert.equal(report.matches,false);
    assert.ok(!JSON.stringify(report).includes('private-value'));
    assert.throws(()=>checkWritten(changed,now,checkpoint,{boot}),/written_primary/);
  }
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
