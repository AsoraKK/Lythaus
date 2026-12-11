import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { consumers, transition } from './production-database-cutover.mjs';
import { coordinatorServicePin } from './new-core-service-session-coordinator.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = path => JSON.parse(readFileSync(new URL('../../' + path, import.meta.url), 'utf8'));
const inventory = read('docs/evidence/production-cutover-bindings-2026-11-30.json');
const releaseSource = '2961ad91f9ad62ff3276f87195b0a7a821b559e1';
const coordinatorSource = '7f87794ba454f270bda5257b8af76b1f6c4a7013';
const sourceManifestBlob = 'de9de6c68e61c21db60de9b7b4521e8142c2032f';
const deployedSchema = {version:'0021_media_quarantine_cleanup.sql',relations:103,
  fingerprint:'7fdff3474c152317336d2201626b3b69aac79387264e6481576e103f82e8342d'};
const coordinatorSchema = {version:'0016_transactional_email_envelope_boundary.sql',relations:97,
  fingerprint:'6bb63d99dfe7ff8da6885e1a578b2128c3df65777ffe1bdbd1219ec796aa5099'};
const physicalWorkers = {
  'lythaus-public-api-development':'f939c50929804735ac7800394619058d',
  'lythaus-admin-api-development':'c8cf659212be4915a78ec7f861e8ad81',
  'lythaus-jobs-development':'ad2eb5a5bffe42779b3eb358eb8b08c7',
  'lythaus-auth-acceptance-coordinator-development':'5c402d402de54f1194156f24f8a70a56',
};
const validId = value => typeof value === 'string' && /^[a-f0-9]{32}$/.test(value);
export const coordinatorRole = 'lythaus_auth_acceptance';
export function destinationRole(worker, sourceRole) {
  return worker === 'lythaus-auth-acceptance-coordinator-development' ? coordinatorRole : sourceRole;
}
export function destinationConnectors(destination) {
  return {...destination.connectors,[coordinatorRole]:destination.authAcceptanceCoordinator?.connectorId};
}
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const git = (...args) => execFileSync('git', ['-C',root,...args], {stdio:['ignore','pipe','pipe']});
const requireMatch = (condition, message) => { if (!condition) throw Error('worker_set_' + message); };

export function servingPins(worker) {
  requireMatch(Object.hasOwn(physicalWorkers,worker),'unknown_worker');
  const coordinator = worker === 'lythaus-auth-acceptance-coordinator-development';
  return {workerId:physicalWorkers[worker], sourceSha:coordinator ? coordinatorSource : releaseSource,
    schemaExpectation:{...(coordinator ? coordinatorSchema : deployedSchema)}};
}

export function servingBindingManifest() {
  return JSON.parse(git('cat-file','blob',sourceManifestBlob));
}

// Produce a reviewable set of binding edits. The historical configs contain
// deployment placeholders and are never emitted or passed to a deployer.
export function prepareNoImportWorkerSet(plan = transition) {
  const manifest = servingBindingManifest();
  const {rollback, destination} = plan;
  requireMatch(plan.accountId === manifest.accountId && plan.organization === 'lythaus'
    && plan.branch === 'main' && plan.logicalDatabase === 'postgres'
    && rollback.database === 'lythaus-core' && rollback.databaseId === 'hzhe0cbn6rxi' && rollback.branchId === 'vqa2g2xc9wsl'
    && destination.database === 'lythaus-new-core' && destination.databaseId === '87dbkhprjh30'
    && destination.branchId === 'xwkb9quljkzd'
    && destination.originSha256 === '30458dae9a257fc30c567ae95f44975fc766233fb11fc15d2542399bbdcd3558'
    && rollback.originSha256 === manifest.expectedMainOriginFingerprint, 'target');
  const roles = Object.keys(rollback.connectors).sort();
  requireMatch(isDeepStrictEqual(roles,['lythaus_admin','lythaus_jobs','lythaus_privacy','lythaus_runtime'])
    && isDeepStrictEqual(Object.keys(destination.connectors).sort(),roles)
    && destination.connectors.lythaus_admin === '03fc521e96be4ec8a614745a48d09b0d', 'connector_pins');
  const occupied = new Set([...Object.values(rollback.connectors), destination.isolatedAdminConnector]);
  const missingRoles = [];
  const connectors = destinationConnectors(destination);
  for (const [role,id] of Object.entries(connectors)) {
    if (id === null) { missingRoles.push(role); continue; }
    requireMatch(validId(id) && !occupied.has(id), 'connector_alias');
    occupied.add(id);
  }
  if (connectors[coordinatorRole] !== null) {
    const id = destination.authAcceptanceCoordinator.managedRoleId;
    requireMatch(typeof id === 'string' && /^[a-z0-9]{12}$/.test(id) && id !== '1rggg2c6gwtc'
      && Object.values(destination.managedProductionRoles).every(other => other?.roleId !== id),'coordinator_login');
    try { coordinatorServicePin(destination.authAcceptanceCoordinator); }
    catch { throw Error('worker_set_coordinator_permissions'); }
  }
  const workers = [];
  for (const [app, bindings] of Object.entries(consumers)) {
    const worker = app + '-development';
    const {workerId,sourceSha,schemaExpectation} = servingPins(worker);
    const path = 'apps/' + app + '/wrangler.jsonc';
    const blob = git('rev-parse',sourceSha + ':' + path).toString().trim();
    const config = JSON.parse(git('cat-file','blob',blob));
    const recorded = inventory.productionBindings.filter(row => row.worker === worker);
    const version = rollback.servingVersionsAtInspection[worker];
    requireMatch(recorded.length === 1 && recorded[0].percent === 100 && recorded[0].version === version
      && config.name === worker && config.vars?.ENVIRONMENT === 'production', 'source_worker');
    const sourceBindings = Object.fromEntries(Object.entries(bindings).map(([key,role]) => [key,rollback.connectors[role]]));
    requireMatch(isDeepStrictEqual(sourceBindings,recorded[0].bindings)
      && config.hyperdrive.length === Object.keys(bindings).length
      && isDeepStrictEqual(Object.fromEntries(config.hyperdrive.map(({binding,id}) => [binding,id])),sourceBindings), 'source_bindings');
    const rows = manifest.bindings.filter(row => row.worker === worker);
    requireMatch(rows.length === Object.keys(bindings).length
      && Object.entries(bindings).every(([name,role]) => rows.some(row => row.binding === name
        && row.expectedRoleKey === role && row.hyperdriveId === sourceBindings[name] && row.configPath === path)), 'manifest');
    const candidate = structuredClone(config);
    const changes = candidate.hyperdrive.map((item,index) => {
      const role = destinationRole(worker,bindings[item.binding]);
      const from = item.id;
      item.id = connectors[role];
      return {binding:item.binding,role,from,to:item.id,configPointer:'/hyperdrive/' + index + '/id'};
    });
    workers.push({worker,workerId,sourceVersion:version,sourceSha,path,sourceConfigBlob:blob,schemaExpectation,changes,
      candidateConfigSha256:missingRoles.length ? null : sha256(JSON.stringify(candidate))});
  }
  requireMatch(workers.length === 4 && manifest.bindings.length === 6 && inventory.productionBindings.length === 4
    && workers.reduce((count,w) => count + w.changes.length,0) === 6, 'incomplete_map');
  const candidateManifest = missingRoles.length ? null : {...manifest,
    planetScaleDatabase:destination.database,planetScaleDatabaseId:destination.databaseId,
    productionBranchId:destination.branchId,expectedMainOriginFingerprint:destination.originSha256,
    originFingerprintSource:'LYTHAUS_NEW_CORE_VERIFIER_DATABASE_URL',
    bindings:manifest.bindings.map(row => {
      const expectedRoleKey = destinationRole(row.worker,row.expectedRoleKey);
      return {...row,expectedRoleKey,hyperdriveId:connectors[expectedRoleKey],
        expectedConfigName:'lythaus-new-core-production-' + expectedRoleKey.slice('lythaus_'.length).replaceAll('_','-')};
    })};
  return {status:missingRoles.length ? 'WAITING_FOR_CONNECTOR_IDS' : 'BINDING_SET_PREPARED',
    accountId:plan.accountId,controlSha:git('rev-parse','HEAD').toString().trim(),
    sourceDatabaseId:rollback.databaseId,sourceBranchId:rollback.branchId,destinationDatabaseId:destination.databaseId,
    destinationBranchId:destination.branchId,logicalDatabase:plan.logicalDatabase,missingRoles,workers,candidateManifest};
}

export function checkExistingHostRecoveryTransition(manifest, configs, plan) {
  const candidate = prepareNoImportWorkerSet(plan);
  requireMatch(candidate.status === 'BINDING_SET_PREPARED'
    && isDeepStrictEqual(candidate.candidateManifest,manifest),'destination_manifest');
  for (const worker of candidate.workers) {
    const config = configs.get(worker.path);
    requireMatch(config && sha256(JSON.stringify(config)) === worker.candidateConfigSha256,'destination_config');
  }
  for (const [path,config] of configs) {
    requireMatch(candidate.workers.some(w => w.path === path) || !config.hyperdrive?.length,'unmapped_consumer');
    requireMatch(!Object.values(config.env ?? {}).some(env => env.hyperdrive?.length),'database_override');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const packet = prepareNoImportWorkerSet();
    console.log(JSON.stringify(packet,null,2));
    if (packet.missingRoles.length) process.exitCode = 2;
  } catch (error) {
    console.error(/^worker_set_[a-z_]+$/.test(error.message) ? error.message : 'worker_set_source_unavailable');
    process.exitCode = 1;
  }
}
