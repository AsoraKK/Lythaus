import { createHash } from 'node:crypto';
import { lstat, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { parseSwitchReceipt } from './isolated-enrollment-gate.mjs';
import { hyperdriveEvidence, TARGET } from './lythaus-new-core-isolation-review.mjs';
import { createSetupClient, DRIVE, RECORDED_WORKER, RECORDED_WORKER_ID, ROUTED_BINDING_ID,
  ROUTED_CHILD_ID, ROUTED_PARENT_ID, ROUTED_REPAIR_ID, SCRIPT } from './new-core-isolated-cloudflare.mjs';
import { REPAIR_PINS } from './new-core-isolated-repair-pins.mjs';
import { uuid } from './new-core-isolated-repair-state.mjs';
import { scriptLoggingEvidence, workerBoundaryEvidence } from './new-core-isolated-worker-boundary.mjs';

const moduleName = 'control-worker.js';
const fullSourceSha = '796be6129e0da2dbccd3f285aa7c34c2f201433a';
const moduleSha256 = 'd2b52cde8e65b21ee54ecd69f178dbfaeba23dd48588cecc10f0fe51d8baf044';
const moduleBytes = 648761;
const parentVersionId = '260d15e3-dd61-47db-bbf4-5dd3839141a5';
const servingDeploymentId = '9a2ebdb2-33e2-4c8c-8315-010140aeb6c0';
const parentEntry = Buffer.from("export { default } from './new-core-test-worker.js';\n");
const previousVersions = [ROUTED_PARENT_ID, ROUTED_CHILD_ID, ROUTED_REPAIR_ID, ROUTED_BINDING_ID, parentVersionId];
const versionsPath = RECORDED_WORKER + '/versions';
const compatibility = {compatibility_date:'2026-07-27', compatibility_flags:['nodejs_compat']};
const keyBinding = {name:'ACCESS_SUBJECT_HMAC_KEY', type:'secret_text'};
const scopedBindings = [
  {name:'EXPECTED_HOSTNAMES', type:'plain_text', text:TARGET.hostname},
  {name:'CORS_ALLOWED_ORIGINS', type:'plain_text', text:'https://' + TARGET.hostname},
  {name:'DB_ADMIN_FRESH', type:'hyperdrive', id:TARGET.hyperdrive},
  {name:'WORKER_VERSION', type:'version_metadata'},
];

function requireStage(value, code) {
  if (!value) throw new Error('isolated_enrollment_' + code);
}

function digest(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

export function checkEnrollmentModule(worker) {
  requireStage(Buffer.isBuffer(worker) && worker.length === moduleBytes && digest(worker) === moduleSha256, 'module_pin');
}

function makeReceipt(runId, controlSha, versionId, switchReceipt, managedAdmin) {
  requireStage(typeof runId === 'string' && /^[1-9][0-9]{0,17}$/.test(runId) &&
    typeof controlSha === 'string' && /^[a-f0-9]{40}$/.test(controlSha), 'control_identity');
  requireStage(typeof versionId === 'string' && uuid.test(versionId) && !previousVersions.includes(versionId), 'version_id');
  requireStage(/^[a-z0-9]{12}$/.test(managedAdmin?.id ?? ''),'managed_role_required');
  return {schema:'lythaus-isolated-enrollment-stage-v1', runId, controlSha, managedRoleId:managedAdmin.id, ...parseSwitchReceipt(switchReceipt), fullSourceSha, moduleSha256,
    workerId:RECORDED_WORKER_ID, parentVersionId, servingDeploymentId, versionId};
}

function annotations(runId, controlSha) {
  return {'workers/tag':fullSourceSha, 'workers/message':'isolated-enrollment-stage ' + runId + ' ' + controlSha};
}

function exactModule(module, name, byteCount, sha256) {
  if (module?.name !== name || module.content_type !== 'application/javascript+module' ||
    typeof module.content_base64 !== 'string' || module.content_base64.length !== 4 * Math.ceil(byteCount / 3)) return false;
  const bytes = Buffer.from(module.content_base64, 'base64');
  return bytes.length === byteCount && bytes.toString('base64') === module.content_base64 && digest(bytes) === sha256;
}

function verifyCandidate(candidate, parent, receipt) {
  const bindings = [...scopedBindings, keyBinding];
  const tags = annotations(receipt.runId, receipt.controlSha);
  requireStage(candidate?.id === receipt.versionId && Number.isSafeInteger(candidate.number) && candidate.number > parent.number &&
    candidate.main_module === moduleName && candidate.annotations?.['workers/tag'] === tags['workers/tag'] &&
    candidate.annotations?.['workers/message'] === tags['workers/message'] &&
    candidate.compatibility_date === compatibility.compatibility_date &&
    isDeepStrictEqual(candidate.compatibility_flags, compatibility.compatibility_flags) &&
    isDeepStrictEqual(candidate.urls, []) && candidate.assets == null &&
    candidate.modules?.length === 1 && exactModule(candidate.modules[0], moduleName, moduleBytes, moduleSha256) &&
    Array.isArray(candidate.bindings) && candidate.bindings.length === bindings.length &&
    bindings.every(expected => candidate.bindings.some(actual => isDeepStrictEqual(actual, expected))), 'candidate_readback');
}

async function inspect(api, restartAt, managedAdmin, receipt) {
  const worker = await api.request(RECORDED_WORKER);
  const boundary = workerBoundaryEvidence(worker, RECORDED_WORKER_ID, TARGET.worker);
  requireStage(Object.values(boundary.checks).every(Boolean) &&
    scriptLoggingEvidence(await api.request(SCRIPT + '/script-settings'), boundary).disabled, 'worker_boundary');
  const liveDrive = await api.request(DRIVE);
  requireStage(liveDrive?.restarted_on === restartAt, 'pool_restart_changed');
  const drive = hyperdriveEvidence(liveDrive,managedAdmin);
  requireStage(drive.idMatches && drive.branchMatches && drive.originMatches && drive.logicalDatabaseMatches &&
    drive.scopedAdminLogin && drive.cacheDisabled && drive.verifyFullAndCaConfigured, 'isolated_connector');
  const inventory = await api.list(versionsPath);
  const ids = receipt ? [...previousVersions, receipt.versionId] : previousVersions;
  requireStage(inventory.length === ids.length && ids.every(id => inventory.some(row => row.id === id)), 'inventory_reconcile');
  const readVersion = id => api.request(versionsPath + '/' + id + '?include=modules');
  const parent = await readVersion(parentVersionId);
  requireStage(parent?.id === parentVersionId && Number.isSafeInteger(parent.number) && parent.number > 0 &&
    parent.annotations?.['workers/tag'] === REPAIR_PINS.sourceSha && parent.annotations?.['workers/message'] ===
    'lythaus-isolated f0a8c80e-b953-45ea-95f2-989d2b54baf8 ' + ROUTED_BINDING_ID &&
    parent.main_module === 'isolated-entry.js' && isDeepStrictEqual(parent.urls, []) && parent.modules?.length === 3 &&
    parent.modules.some(mod => exactModule(mod, 'isolated-entry.js', parentEntry.length, digest(parentEntry))) &&
    parent.modules.some(mod => mod.name === '_headers' && mod.content_type === 'text/plain' &&
      typeof mod.content_base64 === 'string' &&
      digest(Buffer.from(mod.content_base64, 'base64')) === '7ac87b1130bcb67b1a6c6a8064e0b64b73ef5f561af7fe474c9bab7575b427b1') &&
    parent.modules?.some(mod => exactModule(mod, 'new-core-test-worker.js', REPAIR_PINS.workerBytes, REPAIR_PINS.workerSha)) &&
    parent.bindings?.some(binding => isDeepStrictEqual(binding, keyBinding)) &&
    parent.bindings?.some(binding => binding.type === 'hyperdrive' && binding.name === 'DB_ADMIN_FRESH' &&
      binding.id === TARGET.hyperdrive), 'serving_version');
  if (receipt) verifyCandidate(await readVersion(receipt.versionId), parent, receipt);
  const deployments = await api.request(SCRIPT + '/deployments');
  const serving = (Array.isArray(deployments) ? deployments : deployments?.deployments)?.[0];
  requireStage(serving?.id === servingDeploymentId && serving.versions?.length === 1 &&
    serving.versions[0].version_id === parentVersionId && serving.versions[0].percentage === 100, 'deployment_changed');
}

const setupClient = (token, fetchImpl) => createSetupClient({token, fetchImpl, resumeWorker:true, singleStage:true,
  record:async () => {}});

export async function verifyIsolatedEnrollmentWitness({token, receipt, runId, controlSha, switchReceipt, managedAdmin, fetchImpl = fetch}) {
  requireStage(isDeepStrictEqual(receipt, makeReceipt(runId, controlSha, receipt?.versionId, switchReceipt,managedAdmin)), 'receipt_identity');
  await inspect(setupClient(token, fetchImpl), receipt.restartAt, managedAdmin, receipt);
  return receipt;
}

export async function stageIsolatedEnrollmentWitness({token, worker, runId, controlSha, switchReceipt, managedAdmin, beforeWrite, fetchImpl = fetch}) {
  checkEnrollmentModule(worker);
  const {restartAt} = parseSwitchReceipt(switchReceipt);
  requireStage(/^[a-z0-9]{12}$/.test(managedAdmin?.id ?? '') && typeof beforeWrite === 'function' && typeof runId === 'string' && /^[1-9][0-9]{0,17}$/.test(runId) &&
    typeof controlSha === 'string' && /^[a-f0-9]{40}$/.test(controlSha), 'stage_inputs');
  const api = setupClient(token, fetchImpl);
  await inspect(api, restartAt, managedAdmin);
  api.selectRecordedWorker();
  api.selectLineage(parentVersionId);
  await beforeWrite();
  await inspect(api, restartAt, managedAdmin);
  const response = await api.request(versionsPath + '?deploy=false', {method:'POST', body:{
    annotations:annotations(runId, controlSha), ...compatibility, main_module:moduleName,
    modules:[{name:moduleName, content_type:'application/javascript+module', content_base64:worker.toString('base64')}],
    bindings:[...scopedBindings, {name:keyBinding.name, type:'inherit', version_id:parentVersionId}],
  }});
  const receipt = makeReceipt(runId, controlSha, response?.id, switchReceipt,managedAdmin);
  return await verifyIsolatedEnrollmentWitness({token, receipt, runId, controlSha, switchReceipt, managedAdmin, fetchImpl});
}

async function cli([action, file, outputOrRun, sha], env) {
  const info = await lstat(file);
  requireStage(info.isFile() && info.size > 0 && info.size <= (action === 'verify' ? 4096 : moduleBytes), 'input_file');
  const bytes = await readFile(file);
  const readRole = async () => {
    requireStage(/^[a-z0-9]{12}$/.test(env.MANAGED_ROLE_ID ?? ''),'managed_role_required');
    const {readManagedRole} = await import('./isolated-credential-provider.mjs');
    return readManagedRole({token:env.PLANETSCALE_API_TOKEN,roleId:env.MANAGED_ROLE_ID});
  };
  if (action === 'check-module' && !outputOrRun && !sha) {
    checkEnrollmentModule(bytes);
    console.log(JSON.stringify({fullSourceSha, moduleSha256, moduleBytes}));
  } else if (action === 'verify' && outputOrRun && sha) {
    const receipt = await verifyIsolatedEnrollmentWitness({token:env.CLOUDFLARE_API_TOKEN,
      receipt:JSON.parse(bytes.toString('utf8')), runId:outputOrRun, controlSha:sha, switchReceipt:env.SWITCH_RECEIPT, managedAdmin:await readRole()});
    console.log(JSON.stringify(receipt));
  } else if (action === 'stage' && outputOrRun && !sha && env.REQUESTED_OPERATION === 'stage') {
    const { authorizeIsolatedEnrollment } = await import('./isolated-enrollment-gate.mjs');
    const receipt = await stageIsolatedEnrollmentWitness({token:env.CLOUDFLARE_API_TOKEN, worker:bytes,
      runId:env.GITHUB_RUN_ID, controlSha:env.GITHUB_SHA, switchReceipt:env.SWITCH_RECEIPT, managedAdmin:await readRole(), beforeWrite:async () => {
        await authorizeIsolatedEnrollment();
        console.log(JSON.stringify({status:'stage_requested', runId:env.GITHUB_RUN_ID, controlSha:env.GITHUB_SHA,
          fullSourceSha, moduleSha256, workerId:RECORDED_WORKER_ID, parentVersionId, servingDeploymentId}));
      }});
    await writeFile(outputOrRun, JSON.stringify(receipt) + '\n', {flag:'wx', mode:0o600});
    console.log(JSON.stringify(receipt));
  } else requireStage(false, 'invalid_command');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    requireStage(process.argv.length >= 4 && process.argv.length <= 6, 'invalid_command');
    await cli(process.argv.slice(2), process.env);
  } catch (error) {
    console.error(/^(?:isolated_enrollment_|setup_)[a-z0-9_]+$/.test(error?.message) ?
      error.message : 'isolated_enrollment_stage_unverified');
    process.exitCode = 1;
  }
}
