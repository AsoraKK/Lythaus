import { check } from './new-core-admin-hyperdrive-inventory.mjs';
import { servicePin } from './new-core-service-hyperdrive-create.mjs';

const workflow = '.github/workflows/new-core-production-service-hyperdrive.yml';
const writeStep = 'Create once and independently verify service Hyperdrive';
const preflightStep = 'Record confirmed stop before provider write';
async function list(read, endpoint) {
  let total;
  const rows = [];
  for (let page=1; ; page++) {
    const data = await read(endpoint+(endpoint.includes('?') ? '&' : '?')+'per_page=100&page='+page);
    check(Array.isArray(data?.workflow_runs) && Number.isSafeInteger(data.total_count) && data.total_count >= 0
      && (total === undefined || total === data.total_count) && data.workflow_runs.every(r=>Number.isSafeInteger(r.id)),
    'run_inventory_incomplete');
    total = data.total_count;
    rows.push(...data.workflow_runs);
    check(new Set(rows.map(row=>row.id)).size === rows.length && rows.length <= total,'run_inventory_incomplete');
    if (rows.length === total) return rows;
    check(data.workflow_runs.length > 0,'run_inventory_incomplete');
  }
}
export async function checkServiceHistory(role,runId,read) {
  servicePin(role);
  const history = await list(read,'/actions/workflows/new-core-production-service-hyperdrive.yml/runs');
  for (const run of history) {
    if (String(run.id) === String(runId)) continue;
    // A malformed run title is not safely attributable to a different role.
    const match = /^Create unbound new-core (runtime|jobs|privacy|coordinator) Hyperdrive$/.exec(run.display_title ?? '');
    check(match,'unknown_service_run');
    if (match[1] !== role) continue;
    const result = await read('/actions/runs/'+run.id+'/jobs?filter=all&per_page=100');
    check(Array.isArray(result.jobs) && result.jobs.length === result.total_count
      && result.jobs.every(job=>Array.isArray(job.steps) && (!job.steps.some(step=>step.name===writeStep
        && step.started_at && step.conclusion !== 'skipped') || job.steps.some(step=>step.name===preflightStep
        && step.conclusion==='success'))),'prior_service_write_reconcile_first');
  }
  for (const status of ['in_progress','queued','pending','waiting','requested']) {
    const active = await list(read,'/actions/runs?status='+status);
    for (const run of active) {
      if (String(run.id) === String(runId) || run.path === '.github/workflows/planetscale-account-audit.yml') continue;
      check(typeof run.path === 'string' && !/new-core|deploy|release|cutover|migration|hyperdrive|connector|restore|production/i.test(run.path),
        'competing_operation');
    }
  }
  return true;
}
export { workflow, writeStep, preflightStep };
