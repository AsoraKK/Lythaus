import { appendFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { PINS, REPOSITORY, verifyEnvironment, verifyOwnerReview } from './lythaus-new-core-schema-install-control.mjs';
import { verifyManagedSwitch, verifyLegacyIsolationQueue } from './isolated-credential-gate.mjs';

const filename = 'isolated-first-admin-enrollment.yml';
const workflow = '.github/workflows/' + filename;
const protectedJob = 'Protected isolated operation';
const stageStep = 'Stage one zero-traffic version';
const attestation = 'I verified both private destinations before issuance: the production environment secret LYTHAUS_NEW_CORE_ADMIN_DATABASE_URL and isolated Hyperdrive 7e39fc4a286147988ed12df7a6322616. I verified private delivery, direct least-privilege TLS login before the connector switch, and the signed isolated Worker membership read after the targeted pool restart. I verified coverage for 96 Workers requests and 2880000 CPU-ms and that the sole isolated Access allow selector is my intended sign-in identity.';
const statements = {
  stage: 'I approve one zero-traffic isolated version with the existing identity key.',
  'authorize-enrollment': 'I approve one first-admin enrollment from my own signed isolated Access session.',
};
const runId = /^[1-9]\d{0,15}$/;
const sourceSha = /^[a-f0-9]{40}$/;

function requireGate(condition, code) {
  if (!condition) throw new Error(code);
}

export function parseSwitchReceipt(value) {
  const utc = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/;
  const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){2}[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
  const fields = typeof value === 'string' ? value.split(' ') : [];
  const [restartAt, workerReadAt, workerCorrelationId] = fields;
  const timestamp = text => utc.test(text) && Number.isFinite(Date.parse(text)) &&
    new Date(text).toISOString().slice(0, 19) === text.slice(0, 19);
  requireGate(fields.length === 3 && timestamp(restartAt) && timestamp(workerReadAt) &&
    Date.parse(workerReadAt) > Date.parse(restartAt) && uuid.test(workerCorrelationId), 'isolated_switch_receipt_invalid');
  return {restartAt, workerReadAt, workerCorrelationId};
}

export function reviewComment(operation, sha, switchReceipt, prior = '', stageSha) {
  return attestation + ' Switch receipt ' + switchReceipt + '. ' + statements[operation] + ' Control ' + sha +
    (prior ? ', stage ' + prior + ' at ' + stageSha : '') + '.';
}

const controlPaths = [workflow, '.github/workflows/isolated-admin-credential.yml', '.github/workflows/new-core-isolated-setup.yml',
  'scripts/ci', 'scripts/planetscale', 'scripts/check-npm-audit.js',
  ':(glob)**/package.json', ':(glob)**/package-lock.json', ':(glob)**/npm-shrinkwrap.json',
  ':(glob)**/.npmrc', ':(glob)**/.gitattributes', 'tools/openapi/oasdiff', 'tools/openapi/spectral-glob'];

export function verifyStageContinuity(stageSha, currentSha, cwd = process.cwd()) {
  requireGate(sourceSha.test(stageSha ?? '') && sourceSha.test(currentSha ?? ''), 'isolated_stage_source_invalid');
  if (stageSha === currentSha) return;
  const git = (...args) => execFileSync('git', ['--no-replace-objects', ...args], {
    cwd, env:{PATH:process.env.PATH, SystemRoot:process.env.SystemRoot}, encoding:'utf8',
    stdio:['ignore','pipe','pipe'], timeout:20000, maxBuffer:4096,
  }).trim();
  requireGate(git('rev-parse', 'HEAD') === currentSha && git('rev-parse', '--is-shallow-repository') === 'false',
    'isolated_stage_history_incomplete');
  const range = stageSha + '..' + currentSha;
  const distance = git('rev-list', '--first-parent', '--count', range);
  requireGate(/^\d+$/.test(distance) && git('rev-parse', currentSha + '~' + distance) === stageSha,
    'isolated_stage_first_parent_required');
  requireGate(git('rev-list', '--first-parent', '--full-history', '--max-count=1', range, '--', ...controlPaths) === '',
    'isolated_stage_control_changed_reconciliation_required');
}

function title(operation, sha, prior) {
  return operation + ' isolated Admin at ' + sha + (prior ? ' after ' + prior : '');
}

function verifyReview(history, comment) {
  verifyOwnerReview(history);
  const relevant = history.filter(review => review.environments?.some(item => item.id === PINS.environmentId));
  requireGate(relevant.length === 1 && relevant[0].state === 'approved' && relevant[0].user?.id === PINS.ownerId
    && relevant[0].comment?.trim() === comment, 'isolated_enrollment_attestation_required');
}

async function githubGet(path, env) {
  const response = await fetch('https://api.github.com/repos/' + REPOSITORY + '/' + path, {
    method: 'GET', redirect: 'error', signal: AbortSignal.timeout(15000),
    headers: { authorization: 'Bearer ' + env.GH_TOKEN, accept: 'application/vnd.github+json' },
  });
  requireGate(response.ok, 'isolated_enrollment_github_read_failed');
  return response.json();
}

function verifyRun(run, id, sha, name) {
  requireGate(String(run?.id) === id && run.repository?.id === 1010752912 && run.path === workflow
    && run.event === 'workflow_dispatch' && run.head_sha === sha && run.head_branch === 'main'
    && run.actor?.id === PINS.ownerId && run.triggering_actor?.id === PINS.ownerId
    && run.run_attempt === 1 && run.display_title === name, 'isolated_enrollment_run_unverified');
}

async function stageJob(get, id) {
  const jobs = await get('actions/runs/' + id + '/attempts/1/jobs?per_page=100');
  requireGate(Array.isArray(jobs.jobs) && jobs.total_count === jobs.jobs.length, 'isolated_enrollment_jobs_incomplete');
  const matches = jobs.jobs.filter(job => job.name === protectedJob);
  requireGate(matches.length === 1, 'isolated_enrollment_protected_job_ambiguous');
  return matches[0];
}

async function excludeEarlierStage(get, id, workflowId) {
  const runs = await get('actions/workflows/' + filename + '/runs?branch=main&event=workflow_dispatch&per_page=100');
  requireGate(Array.isArray(runs.workflow_runs) && runs.total_count === runs.workflow_runs.length
    && runs.workflow_runs.some(row => String(row.id) === id), 'isolated_stage_history_incomplete');
  for (const row of runs.workflow_runs) {
    const previous = String(row.id);
    if (previous === id) continue;
    requireGate(row.workflow_id === workflowId && row.status === 'completed' && row.run_attempt === 1,
      'isolated_stage_history_unsettled');
    const job = await stageJob(get, previous);
    if (job.conclusion === 'skipped') continue;
    const step = job.steps?.find(item => item.name === stageStep);
    requireGate(step?.conclusion === 'skipped', 'isolated_stage_prior_request_must_be_reconciled');
  }
}

export async function authorizeIsolatedEnrollment({ env = process.env, afterReview = true,
  get = path => githubGet(path, env), verifyContinuity = verifyStageContinuity, verifySwitch = verifyManagedSwitch } = {}) {
  const id = env.GITHUB_RUN_ID, sha = env.GITHUB_SHA, operation = env.REQUESTED_OPERATION;
  const prior = env.PRIOR_STAGE_RUN || '';
  const switchReceipt = env.SWITCH_RECEIPT;
  const {restartAt, workerReadAt} = parseSwitchReceipt(switchReceipt);
  const switchRun = env.CONNECTION_SWITCH_RUN, roleId = env.MANAGED_ROLE_ID;
  requireGate(runId.test(switchRun ?? '') && runId.test(id ?? '') && BigInt(switchRun) < BigInt(prior || id)
    && /^[a-z0-9]{12}$/.test(roleId ?? ''), 'isolated_switch_identity_invalid');
  const reviewedConnection = switchReceipt + ' for managed role ' + roleId + ' after switch run ' + switchRun;
  requireGate(env.GITHUB_ACTIONS === 'true' && env.GITHUB_EVENT_NAME === 'workflow_dispatch'
    && env.GITHUB_REPOSITORY === REPOSITORY && env.GITHUB_REPOSITORY_ID === '1010752912'
    && env.GITHUB_REF === 'refs/heads/main' && env.GITHUB_REF_PROTECTED === 'true'
    && env.GITHUB_WORKFLOW_REF === REPOSITORY + '/' + workflow + '@refs/heads/main'
    && env.GITHUB_RUN_ATTEMPT === '1' && env.GITHUB_ACTOR_ID === String(PINS.ownerId)
    && env.GITHUB_ACTOR && env.GITHUB_TRIGGERING_ACTOR === env.GITHUB_ACTOR
    && env.REQUESTED_CONTROL_SHA === sha && sourceSha.test(sha ?? '') && runId.test(id ?? '')
    && (operation === 'stage' ? prior === '' : operation === 'authorize-enrollment'
      && runId.test(prior) && BigInt(prior) < BigInt(id))
    && !env.NODE_OPTIONS && !env.NODE_DEBUG && !env.GH_DEBUG && env.RUNNER_DEBUG !== '1'
    && env.ACTIONS_STEP_DEBUG !== 'true' && env.ACTIONS_RUNNER_DEBUG !== 'true', 'isolated_enrollment_dispatch_invalid');
  const [run, main, environment, policies] = await Promise.all([
    get('actions/runs/' + id), get('branches/main'), get('environments/production'),
    get('environments/production/deployment-branch-policies?per_page=100'),
  ]);
  verifyEnvironment(environment, policies);
  verifyRun(run, id, sha, title(operation, sha, prior));
  requireGate(Math.floor(Date.parse(workerReadAt) / 1000) <= Math.floor(Date.parse(run.created_at) / 1000),
    'isolated_switch_receipt_postdates_dispatch');
  requireGate(main.protected === true && main.commit?.sha === sha && Number.isSafeInteger(run.workflow_id)
    && run.status === 'in_progress', 'isolated_enrollment_head_or_run_changed');
  await verifySwitch({get,controlSha:sha,runId:switchRun,roleId,restartAt});
  await verifyLegacyIsolationQueue(get);
  let stageSha;
  if (operation === 'stage') await excludeEarlierStage(get, id, run.workflow_id);
  else {
    const [stage, approvals, job, artifacts] = await Promise.all([
      get('actions/runs/' + prior), get('actions/runs/' + prior + '/approvals'), stageJob(get, prior),
      get('actions/runs/' + prior + '/artifacts?per_page=100'),
    ]);
    stageSha = stage.head_sha;
    requireGate(sourceSha.test(stageSha ?? ''), 'isolated_stage_source_invalid');
    verifyRun(stage, prior, stageSha, title('stage', stageSha, ''));
    verifyReview(approvals, reviewComment('stage', stageSha, reviewedConnection));
    requireGate(stage.status === 'completed' && stage.conclusion === 'success' && stage.workflow_id === run.workflow_id
      && job?.conclusion === 'success' && job.steps?.some(step => step.name === stageStep && step.conclusion === 'success'),
      'isolated_enrollment_stage_incomplete');
    requireGate(Array.isArray(artifacts.artifacts) && artifacts.total_count === artifacts.artifacts.length,
      'isolated_enrollment_artifact_list_incomplete');
    const receipts = artifacts.artifacts.filter(row => row.name === 'isolated-enrollment-stage-' + prior + '-1');
    requireGate(receipts.length === 1 && receipts[0].expired === false && receipts[0].size_in_bytes > 0
      && receipts[0].size_in_bytes <= 8192 && String(receipts[0].workflow_run?.id) === prior
      && receipts[0].workflow_run?.repository_id === 1010752912 && receipts[0].workflow_run?.head_sha === stageSha,
      'isolated_enrollment_stage_receipt_missing');
    verifyContinuity(stageSha, sha);
  }
  const comment = reviewComment(operation, sha, reviewedConnection, prior, stageSha);
  if (afterReview) verifyReview(await get('actions/runs/' + id + '/approvals'), comment);
  return { privateCredentialConfirmed: afterReview, existingPlanConfirmedByOwner: afterReview,
    ownerSelectorConfirmed: afterReview, restartAt, comment, stageSha };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const phase = process.argv[2];
    requireGate(['before-review','boundary'].includes(phase), 'isolated_enrollment_phase_invalid');
    const gate = await authorizeIsolatedEnrollment({afterReview: phase === 'boundary'});
    if (phase === 'before-review') {
      appendFileSync(process.env.GITHUB_STEP_SUMMARY, 'If each statement is accurate, use this owner review comment.\n\n`' + gate.comment + '`\n');
    } else {
      const { verifyIsolatedEnrollmentBoundary } = await import('./isolated-enrollment-boundary.mjs');
      await verifyIsolatedEnrollmentBoundary({env:process.env, ...gate});
      if (gate.stageSha) appendFileSync(process.env.GITHUB_OUTPUT, 'stage_control_sha=' + gate.stageSha + '\n');
      console.log('Verified scoped credential, isolated provider boundary, and unused enrollment.');
    }
  } catch (error) {
    console.error(/^isolated_[a-z_]+$/.test(error?.message) ? error.message : 'isolated_enrollment_gate_failed');
    process.exitCode = 1;
  }
}
