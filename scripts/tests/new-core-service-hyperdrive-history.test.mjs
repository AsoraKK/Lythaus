import test from 'node:test';
import assert from 'node:assert/strict';
import { checkServiceHistory, writeStep, preflightStep } from '../ci/new-core-service-hyperdrive-history.mjs';

function reader(mode) {
  return async path => {
    if (path.includes('/jobs?')) return {total_count:1,jobs:[{steps:[
      {name:writeStep,started_at:'2026-12-10T12:00:00Z',conclusion:'failure'},
      ...(mode === 'preflight' ? [{name:preflightStep,conclusion:'success'}] : []),
    ]}]};
    const history = path.includes('/workflows/');
    const rows = history ? [{id:1,display_title:mode === 'unknown' ? 'unexpected' : 'Create unbound new-core runtime Hyperdrive'}]
      : mode === 'competing' && path.includes('status=waiting') ? [{id:2,path:'.github/workflows/release.yml'}] : [];
    return {total_count:rows.length+(mode === 'partial' && history ? 1 : 0),workflow_runs:rows};
  };
}
test('history distinguishes preflight-only stops from ambiguous prior writes',async () => {
  assert.equal(await checkServiceHistory('runtime',3,reader('preflight')),true);
  await assert.rejects(()=>checkServiceHistory('runtime',3,reader('prior')),/reconcile_first/);
  await assert.rejects(()=>checkServiceHistory('runtime',3,reader('unknown')),/unknown_service_run/);
  await assert.rejects(()=>checkServiceHistory('runtime',3,reader('partial')),/run_inventory_incomplete/);
  await assert.rejects(()=>checkServiceHistory('jobs',3,reader('competing')),/competing_operation/);
});

test('only the pinned obsolete read-only review may remain idle during staging',async()=>{
  const sha='aaabc72bd0633c906fcb59db6b95f315d4416dca';
  const run={id:46168974843,workflow_id:422884540,path:'.github/workflows/new-core-isolated-setup.yml',
    head_sha:sha,head_branch:'main',event:'workflow_dispatch',run_attempt:1,status:'waiting',conclusion:null,
    repository:{id:1010752912},actor:{id:211295889},triggering_actor:{id:211295889},
    display_title:'reconcile-isolated-repair admin-new-core-test.lythaus.co at '+sha+' from 45758911466'};
  const job={id:141052946952,run_id:run.id,run_attempt:1,head_sha:sha,name:'Owner review for isolated setup',
    status:'waiting',conclusion:null,steps:[]};
  const check = async (overrides={})=>checkServiceHistory('jobs',3,async path=>{
    if (path==='/git/ref/heads/main') return {ref:'refs/heads/main',object:{sha:overrides.main??'b'.repeat(40)}};
    if (path==='/actions/jobs/141052946952') return {...job,...overrides.job};
    if (path==='/actions/runs/46168974843/approvals') return overrides.reviews??[];
    if (path.includes('status='+(overrides.queue??'waiting')+'&')) return {total_count:1,workflow_runs:[{...run,...overrides.run}]};
    return {total_count:0,workflow_runs:[]};
  });
  assert.equal(await check(),true);
  for (const change of [
    {queue:'in_progress'},{run:{id:1}},{run:{workflow_id:1}},{run:{status:'in_progress'}},{run:{actor:{id:2}}},
    {run:{head_sha:'a'.repeat(40)}},{run:{run_attempt:2}},{run:{display_title:'activate-isolated-repair'}},
    {main:sha},{main:''},{job:{id:1}},{job:{run_id:1}},{job:{steps:[{name:'provider'}]}},{job:{steps:null}},
    {job:{status:'queued'}},{job:{run_attempt:2}},{reviews:[{state:'approved'}]},{reviews:{}},
  ]) await assert.rejects(check(change),/competing_operation/);
});
