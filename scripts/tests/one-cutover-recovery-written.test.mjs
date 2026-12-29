import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { baseline } from '../ci/new-core-written-state.mjs';
import { lineageObservation, primaryObservation } from '../ci/one-cutover-recovery-native.mjs';
import { digest } from '../recovery/native-integrity.mjs';
import { collectArtifacts, requireRun, reviewObservations, witness } from '../recovery/written-recovery-review.mjs';
import { compareWrittenRestore } from '../recovery/written-restore-comparison.mjs';

function fixture() {
  const start = Date.parse('2026-12-29T10:00:00.000Z');
  const at = minutes => new Date(start + minutes * 60000).toISOString();
  const plan = {start, end:start+7200000, name:'clean-native-20261229-a', backup:'sample000001'};
  const size = 26 * 2**30;
  const primary = 'xwkb9quljkzd';
  const child = {id:'samplechild1', name:plan.name, state:'ready', ready:true, created_at:at(4),
    deleted_at:null, kind:'postgresql', default:false, deletion_protected:false,
    region:{slug:'eu-central'}, cluster_name:'PS_5_AWS_ARM', cluster_architecture:'aarch64',
    replicas:0, has_replicas:false, minimum_storage_bytes:size, maximum_storage_bytes:size,
    storage_type:'gp3', storage_iops:3000, storage_throughput_mibs:125};
  const backup = {id:plan.backup, database_branch:{id:primary}, state:'success', protected:true,
    deleted_at:null, pvc_size:size, started_at:at(-100), completed_at:at(-99), expires_at:at(360),
    restored_branches:[{id:child.id,name:child.name,deleted_at:null}]};
  function sample(branch, offset) {
    const marker = structuredClone(baseline);
    marker.branch = branch;
    marker.snapshotAt = at(offset);
    marker.facts.counts = {boot:branch === primary ? '2026-12-24T02:04:17.921Z' : at(4),
      reset:null, ins:'0', upd:'0', del:'0'};
    return {marker, observedAt:at(offset+0.5)};
  }
  return {plan, backup, child, before:sample(primary,1), restored:sample(child.id,14), after:sample(primary,23)};
}

test('a populated database can match while the child has its own startup time', () => {
  const input = fixture();
  assert.ok(input.before.marker.facts.effects.users > 1);
  assert.ok(input.before.marker.facts.effects.queued > 0);
  assert.deepEqual(compareWrittenRestore(input), {observationsMatch:true, tables:102,
    permissionEntries:4619, auditOnly:true, releaseAuthorized:false});
});

for (const [name, mutate] of Object.entries({
  'unprotected backup': x=>x.backup.protected=false,
  'incorrect parent': x=>x.backup.database_branch.id=x.child.id,
  'different checkpoint': x=>x.plan.backup='sample000002',
  'expired backup': x=>x.backup.expires_at=new Date(x.plan.end).toISOString(),
  'wrong child': x=>x.restored.marker.branch='anotherchild',
  'primary passed as child': x=>x.restored.marker.branch=x.before.marker.branch,
  'child activity': x=>x.restored.marker.facts.pressure.clients=1,
  'stale child': x=>x.restored.observedAt=new Date(Date.parse(x.restored.marker.snapshotAt)+120000).toISOString(),
  'primary recheck before child inspection': x=>x.after.marker.snapshotAt=x.before.marker.snapshotAt,
  'child observed before creation': x=>x.restored.marker.snapshotAt=x.before.marker.snapshotAt,
  'extra restored branch': x=>x.backup.restored_branches.push({...x.child}),
  'unknown child query pressure': x=>delete x.restored.marker.facts.pressure,
  'primary changed during recovery': x=>x.after.marker.facts.effects.users++,
  'malformed timestamp': x=>x.restored.observedAt='unknown',
  'altered window length': x=>x.plan.end+=60000,
  'future sample': x=>x.before.marker.snapshotAt=x.after.marker.snapshotAt,
  'stale source measurement': x=>x.before.observedAt=x.child.created_at,
  'changed principal data': x=>x.restored.marker.inventorySha256='a'.repeat(64),
  'missing table': x=>x.restored.marker.tables--,
  'sequence drift': x=>x.restored.marker.sequences++,
  'changed migration': x=>x.restored.marker.facts.migrations='b'.repeat(64),
  'schema change': x=>x.restored.marker.facts.schema='c'.repeat(64),
  'grant change': x=>x.restored.marker.facts.acl='d'.repeat(64),
  'effective access drift': x=>x.restored.marker.facts.matrix='e'.repeat(64),
  'missing permission': x=>x.restored.marker.facts.entries--,
  'pending delivery lost': x=>x.restored.marker.facts.effects.queued=0,
  'ambiguous delivery': x=>x.restored.marker.facts.effects.ambiguous=1,
  'write during exercise': x=>x.after.marker.facts.counts.ins='1',
  'all three agree on an unreviewed database': x=>{
    for(const s of [x.before,x.restored,x.after])s.marker.inventorySha256='f'.repeat(64);
  },
})) {
  test('rejects '+name, () => {
    const input = fixture();
    mutate(input);
    assert.throws(()=>compareWrittenRestore(input), /^Error: native_/);
  });
}

function observed() {
  const x=fixture();
  const p={...x.plan,run:'1234',control:'a'.repeat(40),packet:'b'.repeat(64)};
  const at=n=>p.start+n*60000, utc=n=>new Date(at(n)).toISOString();
  x.backup.started_at=x.backup.started_at.replace('.000Z','Z');
  x.child.created_at=x.child.created_at.replace('.000Z','.000000Z');
  const plan={target:{dbId:'87dbkhprjh30',branchId:'xwkb9quljkzd'},credential:{publicId:'rcthyk45r5cd'},
    backup:{startedAt:x.backup.started_at,completedAt:x.backup.completed_at}};
  const checkpoint={...p,observed:utc(2),facts:{operation:'LOOKUP_VERIFIED',databaseId:plan.target.dbId,
    branchId:plan.target.branchId,backupId:p.backup,tokenId:plan.credential.publicId,branchProtected:true,
    backupProtected:true,freshThroughWindow:true,backupStartedAt:x.backup.started_at,backupCompletedAt:x.backup.completed_at,
    windowEnd:utc(120),restoreAuthorized:false}};
  const records={before:primaryObservation(p,'before',x.before.marker,at(1.5)),checkpoint,
    lineage:lineageObservation(p,x.backup,x.child,at(6)),cleanup:{...p,childId:x.child.id,observed:utc(19),expiresAt:utc(360)},
    after:primaryObservation(p,'after',x.after.marker,at(23.5))};
  const receipts=Object.keys(records).map((name,i)=>({name:'native-'+name,id:i+1,digest:'sha256:'+digest(records[name])}));
  const ready={...p,observedAt:utc(3),operationAuthorized:false,receipts:receipts.slice(0,2)};
  const copy={...p,...x.restored,roleId:'sample000002',receipts:receipts.slice(0,3),readySha256:digest(ready)};
  return {review:{p,plan},records,copy,receipts,ready,now:at(25)};
}

test('fresh protected observations and the local child witness support comparison only',()=>{
  const {review,records,copy,receipts,ready,now}=observed();
  witness(review.p,records,receipts,ready,copy);
  reviewObservations(review,'ready',records,now);
  reviewObservations(review,'capture',records,now);
  const result=reviewObservations(review,'verify',records,now,copy);
  assert.equal(result.observationsMatch,true);
  assert.equal(result.releaseAuthorized,false);
});

for(const [name,change] of Object.entries({
  'altered protected checkpoint':x=>x.records.checkpoint.facts.backupProtected=false,
  'child before checkpoint':x=>x.records.checkpoint.observed=x.records.lineage.observed,
  'unapproved backup':x=>x.review.plan.backup.startedAt=x.review.plan.backup.completedAt,
  'child read before observer':x=>x.records.lineage.observed=x.copy.observedAt,
  'wrong run':x=>x.copy.run='5678',
  'swapped ready receipt':x=>x.ready.receipts=[...x.receipts].reverse().slice(0,2),
  'wrong witness hash':x=>x.copy.readySha256='0'.repeat(64),
  'swapped lineage':x=>x.records.lineage.target.id='another00123',
  'missing cleanup':x=>delete x.records.cleanup,
  'wrong child retired':x=>x.records.cleanup.childId=x.review.plan.target.branchId,
  'premature cleanup':x=>x.records.cleanup.observed=x.copy.observedAt,
  'late cleanup':x=>x.records.cleanup.observed=x.records.after.observedAt,
  'replayed evidence':x=>x.now=x.review.p.end,
  'late source check':x=>x.now=Date.parse(x.copy.observedAt),
})) test('written review refuses '+name,()=>{
  const x=observed(); change(x);
  assert.throws(()=>{
    witness(x.review.p,x.records,x.receipts,x.ready,x.copy);
    reviewObservations(x.review,'verify',x.records,x.now,x.copy);
  });
});

test('require the pinned first dispatch, owner, protected approval and exact run title',()=>{
  const {review:{p},now}=observed();
  const user={id:211295889};
  const input={p,phase:'verify',now,ref:{ref:'refs/heads/main',object:{sha:p.control}},run:{
    id:Number(p.run),repository:{id:1010752912},head_branch:'main',head_sha:p.control,
    path:'.github/workflows/new-core-native-recovery.yml',event:'workflow_dispatch',run_attempt:1,
    actor:user,triggering_actor:user,status:'completed',conclusion:'success',created_at:new Date(p.start).toISOString(),
    display_title:'Native recovery of '+p.backup+' from '+new Date(p.start).toISOString()+' under '+p.packet},
    approvals:[{user,state:'approved',comment:'Approve native '+p.run+' '+p.packet,environments:[{id:18972418184}]}]};
  requireRun(input);
  for(const change of [x=>x.run.run_attempt++,x=>x.ref.object.sha='c'.repeat(40),x=>x.run.triggering_actor={id:1},
    x=>x.run.display_title+=' ',x=>x.run.conclusion='failure',x=>x.run.status='in_progress',x=>x.phase='capture',
    x=>x.approvals=[],x=>x.approvals[0].comment+=' ',x=>x.approvals[0].environments[0].id=123,
    x=>x.approvals[0].user={id:42},x=>x.run.path='alternate.yml',x=>x.now=p.end]){
    const altered=structuredClone(input); change(altered);
    assert.throws(()=>requireRun(altered),/native_(run|approval)/);
  }
});

test('bounded archives must match the run, exact bytes, member name and every pin',async()=>{
  const {review:{p},records}=observed();
  const zip=(name,record)=>execFileSync('python3',['-I','-c',[
    'import sys,io,zipfile','output=io.BytesIO()','with zipfile.ZipFile(output,"w") as z:',
    '    z.writestr(sys.argv[1],sys.stdin.buffer.read())','sys.stdout.buffer.write(output.getvalue())'
  ].join('\n'),name+'.json'],{input:JSON.stringify(record)});
  const bytes=[zip('before',records.before),zip('checkpoint',records.checkpoint)];
  const sha=data=>'sha256:'+createHash('sha256').update(data).digest('hex');
  const list={total_count:2,artifacts:['before','checkpoint'].map((name,i)=>({name:'native-'+name,id:i+1,
    workflow_run:{id:Number(p.run),head_sha:p.control,repository_id:1010752912},expired:false,digest:sha(bytes[i])}))};
  const get=({artifactId})=>bytes[Number(artifactId)-1];
  const accepted=await collectArtifacts(p,'ready',list,get);
  assert.deepEqual(accepted.records.before,records.before);
  for(const change of [x=>x.total_count++,x=>x.artifacts[1].id=1,x=>x.artifacts[1].expired=true,
    x=>x.artifacts[0].workflow_run.id++,x=>x.artifacts[0].workflow_run.head_sha='a'.repeat(39),
    x=>x.artifacts[0].digest=sha(bytes[1])]){
    const altered=structuredClone(list); change(altered);
    await assert.rejects(collectArtifacts(p,'ready',altered,get));
  }
  for(const invalid of [zip('after',records.before),zip('before',{...records.before,packet:'c'.repeat(64)})]){
    bytes[0]=invalid;
    list.artifacts[0].digest=sha(invalid);
    await assert.rejects(collectArtifacts(p,'ready',list,get));
  }
});
