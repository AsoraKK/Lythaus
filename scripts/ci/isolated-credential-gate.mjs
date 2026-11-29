import { appendFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { PINS, REPOSITORY, verifyEnvironment, verifyOwnerReview } from './lythaus-new-core-schema-install-control.mjs';
import { verifyStageContinuity } from './isolated-enrollment-gate.mjs';

const file = 'isolated-admin-credential.yml';
const workflow = '.github/workflows/' + file;
const prepare = 'prepare-managed-connection', change = 'switch-managed-connection';
const jobName = 'Protected isolated credential operation';
const prepareStep = 'Verify private isolated delivery destination', writeStep = 'Switch and restart the isolated connector';
const role = /^[a-z0-9]{12}$/, sha = /^[a-f0-9]{40}$/, id = /^[1-9][0-9]{0,15}$/;
const scope = 'new-core database 87dbkhprjh30, branch xwkb9quljkzd, isolated Hyperdrive 7e39fc4a286147988ed12df7a6322616';
const prepareConsent = 'I verified that the existing protected Cloudflare credential can edit and restart this connector and its private delivery path is ready. When both destinations pass, I authorize the authenticated owner to issue one lythaus-isolated-admin managed login with empty inherited provider roles and no replication, apply one password-free least-privilege lythaus_admin membership grant, and deliver its URL privately to the existing production environment secret LYTHAUS_NEW_CORE_ADMIN_DATABASE_URL. I confirm the intended sole Access selector and current plan coverage for 96 Workers requests and 2880000 CPU-ms.';
const switchConsent = 'I verified private issuance and delivery to the existing protected secret. After direct TLS authentication and least-privilege verification, I authorize one origin username/password update and one targeted pool restart on this isolated connector.';
export function credentialCheck(value, code) {
  if (!value) throw new Error('isolated_credential_' + code);
}
function stamp(text) {
  return typeof text === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?Z$/.test(text)
    && Number.isFinite(Date.parse(text)) && new Date(text).toISOString().slice(0,19) === text.slice(0,19);
}
function runTitle(op, controlSha, baseline, prior, roleId) {
  return op + ' at ' + controlSha + (op === change ? ' after ' + prior + ' for ' + roleId : '') + ' from ' + baseline;
}
export function credentialReviewComment(op, controlSha, baseline, prior = '', roleId = '') {
  credentialCheck(sha.test(controlSha) && stamp(baseline) &&
    (op === prepare ? !prior && !roleId : op === change && id.test(prior) && role.test(roleId)), 'input_invalid');
  return (op === prepare ? prepareConsent : switchConsent) + ' Target ' + scope + '. ' + runTitle(op,controlSha,baseline,prior,roleId) + '.';
}
export const switchArtifact = (runId, roleId, restartAt) => 'isolated-switch-' + runId + '-' + roleId + '-' +
  createHash('sha256').update(restartAt).digest('hex');

export async function verifyLegacyIsolationQueue(get) {
  const legacySha = 'aaabc72bd0633c906fcb59db6b95f315d4416dca';
  const legacyPath = '.github/workflows/new-core-isolated-setup.yml';
  const seen = new Set();
  let total;
  for (let index = 1; index <= 10; index++) {
    const page = await get('actions/workflows/new-core-isolated-setup.yml/runs?branch=main&event=workflow_dispatch&per_page=100&page=' + index);
    total ??= page.total_count;
    credentialCheck(Number.isSafeInteger(total) && total >= 0 && total <= 1000 && page.total_count === total &&
      Array.isArray(page.workflow_runs) && page.workflow_runs.length === Math.min(100,total - seen.size), 'legacy_queue_incomplete');
    for (const run of page.workflow_runs) {
      credentialCheck(Number.isSafeInteger(run.id) && run.id > 0 && !seen.has(run.id), 'legacy_queue_incomplete');
      seen.add(run.id);
      if (run.status === 'completed') continue;
      credentialCheck(run.id === 46168974843 && run.workflow_id === 422884540 && run.path === legacyPath && run.event === 'workflow_dispatch' &&
        run.head_sha === legacySha && run.head_branch === 'main' && run.run_attempt === 1 && run.repository?.id === 1010752912 &&
        run.actor?.id === PINS.ownerId && run.triggering_actor?.id === PINS.ownerId &&
        run.display_title === 'reconcile-isolated-repair admin-new-core-test.lythaus.co at ' + legacySha + ' from 45758911466',
      'legacy_mutation_in_flight');
    }
    if (seen.size === total) return;
  }
  credentialCheck(false,'legacy_queue_incomplete');
}
function approval(reviews, comment) {
  verifyOwnerReview(reviews);
  const rows = reviews.filter(row => row.environments?.some(env => env.id === PINS.environmentId));
  credentialCheck(rows.length === 1 && rows[0].state === 'approved' && rows[0].user?.id === PINS.ownerId &&
    rows[0].comment?.trim() === comment, 'owner_statement_required');
}
async function verifiedEnvironment(get, controlSha) {
  const [main, environment, policies] = await Promise.all([get('branches/main'),get('environments/production'),
    get('environments/production/deployment-branch-policies?per_page=100')]);
  credentialCheck(main.protected === true && main.commit.sha === controlSha, 'main_changed');
  verifyEnvironment(environment,policies);
}
function verifyRun(record, runId, title, controlSha) {
  credentialCheck(String(record?.id) === runId && record.path === workflow && record.event === 'workflow_dispatch' &&
    record.repository?.id === 1010752912 && record.head_sha === controlSha && record.head_branch === 'main' &&
    record.run_attempt === 1 && record.actor?.id === PINS.ownerId && record.triggering_actor?.id === PINS.ownerId &&
    record.display_title === title, 'run_unverified');
}
async function job(get, runId) {
  const page = await get('actions/runs/' + runId + '/attempts/1/jobs?per_page=100');
  credentialCheck(Array.isArray(page.jobs) && page.total_count === page.jobs.length, 'jobs_incomplete');
  const matches = page.jobs.filter(row => row.name === jobName);
  credentialCheck(matches.length === 1, 'job_ambiguous');
  return matches[0];
}
async function completed({get,runId,controlSha,currentSha = controlSha,baselineRestart,op,prior,roleId,artifactName}) {
  const comment = credentialReviewComment(op,controlSha,baselineRestart,prior,roleId);
  const path = 'actions/runs/' + runId;
  const [record, reviews, protectedJob, list] = await Promise.all([get(path),get(path + '/approvals'),job(get,runId),
    get(path + '/artifacts?per_page=100'), verifiedEnvironment(get,currentSha)]);
  verifyRun(record,runId,runTitle(op,controlSha,baselineRestart,prior,roleId),controlSha);
  approval(reviews,comment);
  const step = op === prepare ? prepareStep : writeStep;
  credentialCheck(record.status === 'completed' && record.conclusion === 'success' && protectedJob.conclusion === 'success' &&
    [step,'Retain protected credential receipt'].every(name => protectedJob.steps?.some(row => row.name === name && row.conclusion === 'success')),
  'protected_step_incomplete');
  credentialCheck(Array.isArray(list.artifacts) && list.total_count === list.artifacts.length, 'artifact_list_incomplete');
  const artifacts = list.artifacts.filter(row => row.name === artifactName);
  credentialCheck(artifacts.length === 1 && artifacts[0].expired === false && artifacts[0].size_in_bytes > 0 &&
    artifacts[0].size_in_bytes <= 8192 && artifacts[0].workflow_run?.repository_id === 1010752912 &&
    String(artifacts[0].workflow_run.id) === runId && artifacts[0].workflow_run.head_sha === controlSha, 'receipt_missing');
}
export async function verifyCredentialPreparation({runId,controlSha,baselineRestart,get}) {
  credentialCheck(id.test(runId), 'preparation_run_invalid');
  await completed({get,runId,controlSha,baselineRestart,op:prepare,prior:'',roleId:'',
    artifactName:'isolated-preparation-' + runId});
  return {runId,controlSha,baselineRestart,operation:prepare};
}
export function verifySwitchRepair(previousSha, currentSha, cwd = process.cwd()) {
  credentialCheck(sha.test(previousSha) && sha.test(currentSha), 'repair_commit_invalid');
  const git = (...args) => execFileSync('git', ['--no-replace-objects', ...args], {
    cwd, env:{PATH:process.env.PATH,SystemRoot:process.env.SystemRoot}, encoding:'utf8',
    stdio:['ignore','pipe','pipe'], timeout:20000, maxBuffer:8192,
  }).trim();
  credentialCheck(git('rev-parse','HEAD') === currentSha && git('rev-parse','--is-shallow-repository') === 'false',
    'repair_history_incomplete');
  const distance = Number(git('rev-list','--first-parent','--count',previousSha + '..' + currentSha));
  credentialCheck(Number.isSafeInteger(distance) && distance >= 1, 'repair_parent_invalid');
  const repair = git('rev-parse',currentSha + '~' + (distance - 1));
  credentialCheck(git('rev-parse',repair + '^1') === previousSha, 'repair_parent_invalid');

  const gate = 'scripts/ci/isolated-credential-gate.mjs';
  const witness = 'docs/runbooks/receipts/isolated-switch-46232057147-gate-blob.txt';
  const reviewedFiles = new Set([gate, witness, 'docs/runbooks/new-core-isolated-admin-setup.md',
    'scripts/tests/isolated-enrollment-gate.test.mjs','scripts/tests/isolated-credential-switch-repair.test.mjs',
    'scripts/tests/fixtures/isolated-stage-github-fetch.mjs']);
  const changed = git('diff','--name-only','--no-renames',previousSha,repair,'--').split('\n');
  credentialCheck(changed.includes(gate) && changed.includes(witness) && changed.every(path => reviewedFiles.has(path)),
    'repair_files_changed');
  const blob = git('show',repair + ':' + witness);
  credentialCheck(sha.test(blob) && git('ls-tree',repair,'--',gate) === '100644 blob ' + blob + '\t' + gate,
    'repair_blob_unverified');
  verifyStageContinuity(repair,currentSha,cwd);
}

export async function verifyManagedSwitch({get,runId,controlSha,roleId,restartAt}) {
  credentialCheck(id.test(runId) && role.test(roleId) && sha.test(controlSha) && stamp(restartAt), 'switch_identity_invalid');
  const record = await get('actions/runs/' + runId);
  const switchSha = record.head_sha;
  if (runId === '46232057147' && switchSha === '8406183a6c556e30c82375592496c8f1e4469a87' &&
      roleId === '1rggg2c6gwtc' && restartAt === '2026-11-29T06:11:03.166916Z' && switchSha !== controlSha) {
    verifySwitchRepair(switchSha,controlSha);
  } else {
    verifyStageContinuity(switchSha,controlSha);
  }
  const parts = record.display_title?.split(' ') ?? [];
  const prior = parts[4], baselineRestart = parts[8];
  credentialCheck(id.test(prior) && BigInt(prior) < BigInt(runId) && stamp(baselineRestart) &&
    Date.parse(restartAt) > Date.parse(baselineRestart), 'switch_lineage_invalid');
  await completed({get,runId,controlSha:switchSha,currentSha:controlSha,baselineRestart,op:change,prior,roleId,
    artifactName:switchArtifact(runId,roleId,restartAt)});
}
async function excludeUncertainSwitch(get, currentId) {
  const list = await get('actions/workflows/' + file + '/runs?branch=main&event=workflow_dispatch&per_page=100');
  credentialCheck(Array.isArray(list.workflow_runs) && list.total_count === list.workflow_runs.length &&
    list.workflow_runs.some(row => String(row.id) === currentId), 'switch_history_incomplete');
  for (const row of list.workflow_runs) {
    if (String(row.id) === currentId || row.display_title?.startsWith(prepare + ' at ')) continue;
    credentialCheck(row.display_title?.startsWith(change + ' at ') && row.status === 'completed' && row.run_attempt === 1,
      'switch_history_unsettled');
    const protectedJob = await job(get,String(row.id));
    credentialCheck(protectedJob.conclusion === 'skipped' ||
      protectedJob.steps?.find(step => step.name === writeStep)?.conclusion === 'skipped', 'prior_switch_reconcile_before_retry');
  }
}
export async function credentialGate({env=process.env,afterReview=true,get=async path => {
  const res = await fetch('https://api.github.com/repos/' + REPOSITORY + '/' + path,{redirect:'error',
    headers:{authorization:'Bearer ' + env.GH_TOKEN,accept:'application/vnd.github+json'},signal:AbortSignal.timeout(15000)});
  credentialCheck(res.ok,'github_read'); return res.json();
}} = {}) {
  const op=env.REQUESTED_OPERATION, controlSha=env.GITHUB_SHA, runId=env.GITHUB_RUN_ID, baselineRestart=env.BASELINE_RESTART;
  const prior=env.PREPARE_RUN || '', roleId=env.MANAGED_ROLE_ID || '';
  const comment=credentialReviewComment(op,controlSha,baselineRestart,prior,roleId);
  credentialCheck(env.GITHUB_ACTIONS === 'true' && env.GITHUB_REF_PROTECTED === 'true' && env.GITHUB_REF === 'refs/heads/main' &&
    env.GITHUB_REPOSITORY === REPOSITORY && env.GITHUB_REPOSITORY_ID === '1010752912' && env.GITHUB_RUN_ATTEMPT === '1' &&
    env.GITHUB_WORKFLOW_REF === REPOSITORY + '/' + workflow + '@refs/heads/main' && env.GITHUB_EVENT_NAME === 'workflow_dispatch' &&
    env.GITHUB_ACTOR_ID === String(PINS.ownerId) && env.GITHUB_ACTOR && env.GITHUB_ACTOR === env.GITHUB_TRIGGERING_ACTOR &&
    env.REQUESTED_CONTROL_SHA === controlSha && id.test(runId) && (!prior || BigInt(prior) < BigInt(runId)) &&
    !env.NODE_OPTIONS && !env.NODE_DEBUG && !env.GH_DEBUG && env.RUNNER_DEBUG !== '1' && env.ACTIONS_STEP_DEBUG !== 'true' &&
    env.ACTIONS_RUNNER_DEBUG !== 'true','context_invalid');
  await verifiedEnvironment(get,controlSha);
  const path='actions/runs/' + runId, current=await get(path);
  verifyRun(current,runId,runTitle(op,controlSha,baselineRestart,prior,roleId),controlSha);
  credentialCheck(current.status === 'in_progress','run_not_active');
  if (op === change) {
    await verifyCredentialPreparation({get,runId:prior,controlSha,baselineRestart});
    await excludeUncertainSwitch(get,runId);
    await verifyLegacyIsolationQueue(get);
  }
  if (afterReview) approval(await get(path + '/approvals'),comment);
  return {op,controlSha,runId,baselineRestart,roleId,prior,comment,ownerApproved:afterReview};
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    credentialCheck(process.argv.length === 2,'invalid_phase');
    const gate = await credentialGate({afterReview:false});
    await appendFile(process.env.GITHUB_STEP_SUMMARY,'Review this exact operation and enter its statement if accurate.\n\n`' + gate.comment + '`\n');
  } catch (error) { console.error(/^isolated_credential_[a-z_]+$/.test(error?.message) ? error.message : 'isolated_credential_gate_failed'); process.exitCode=1; }
}
