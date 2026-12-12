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
