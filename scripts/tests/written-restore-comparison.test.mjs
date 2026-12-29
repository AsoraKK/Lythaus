import assert from 'node:assert/strict';
import { test } from 'node:test';
import { baseline } from '../ci/new-core-written-state.mjs';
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
