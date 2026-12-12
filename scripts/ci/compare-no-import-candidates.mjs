// Offline consistency check for projections from the existing protected review and
// provider collection. The caller verifies receipt provenance and freshness first.
// Give this tool public identifiers and digests only, never raw Worker bindings.
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { pathToFileURL } from 'node:url';
import { coordinatorRole, destinationConnectors, destinationRole, servingBindingManifest, servingPins } from './prepare-no-import-worker-set.mjs';
import { caId } from './new-core-admin-hyperdrive-inventory.mjs';
import { coordinatorServicePin } from './new-core-service-session-coordinator.mjs';

const config = name => JSON.parse(readFileSync(new URL(`../../infrastructure/cloudflare/${name}.json`, import.meta.url), 'utf8'));
const transition = config('production-database-transition');
const production = servingBindingManifest();
const sha = value => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value);
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const cfId = /^[a-f0-9]{32}$/;
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const id = value => typeof value === 'string' && (uuid.test(value) || cfId.test(value));
const roles = ['lythaus_admin','lythaus_jobs','lythaus_privacy','lythaus_runtime'];
const workers = ['lythaus-admin-api-development','lythaus-auth-acceptance-coordinator-development','lythaus-jobs-development','lythaus-public-api-development'];

function check(value, reason) {
  if (!value) throw new Error(`candidate_comparison_${reason}`);
}

function keys(value, names) {
  check(value && typeof value === 'object' && !Array.isArray(value)
    && isDeepStrictEqual(Object.keys(value).sort(), [...names].sort()), 'fields');
}

function compareConnector(actual, plane, role, login, ca, candidate = false) {
  keys(actual, ['id','databaseId','branchId','database','originSha256','username','tls','caId','cachingDisabled',
    ...(candidate ? ['originConnectionLimit'] : [])]);
  check(cfId.test(plane.connectors[role]) && actual.id === plane.connectors[role]
    && actual.databaseId === plane.databaseId && actual.branchId === plane.branchId && actual.database === 'postgres'
    && actual.originSha256 === plane.originSha256 && actual.username === `${login}.${plane.branchId}`
    && actual.tls === 'verify-full' && ca === caId && actual.caId === ca && actual.cachingDisabled === true
    && (!candidate || actual.originConnectionLimit === 5), 'connector');
}

function bindings(rows, labels, connectorIds) {
  check(Array.isArray(rows) && rows.length > 0, 'bindings');
  const byName = new Map();
  for (const row of rows) {
    const dbRole = labels.get(row.name);
    keys(row, dbRole ? ['name','type','descriptorSha256','id'] : ['name','type','descriptorSha256']);
    check(typeof row.name === 'string' && row.name.length > 0 && typeof row.type === 'string' && row.type.length > 0
      && !byName.has(row.name) && digest(row.descriptorSha256), 'binding');
    check(dbRole ? row.type === 'hyperdrive' && row.id === connectorIds[dbRole] : row.type !== 'hyperdrive', 'binding_target');
    // Hash the full provider binding descriptor upstream. Omit only the exact
    // connector id from Hyperdrive entries. Secret metadata stays opaque.
    byName.set(row.name,[row.type,row.descriptorSha256]);
  }
  check([...labels.keys()].every(name => byName.has(name)), 'missing_database_binding');
  return byName;
}

const versionFields = ['version','sourceSha','traffic','mode','moduleSha256','scriptRuntimeSha256','configurationSha256','schemaExpectation','bindings'];
const configDigests = ['scriptRuntimeSha256','configurationSha256'];
const coordinatorWorker = 'lythaus-auth-acceptance-coordinator-development';
const compatibilityPurposes = new Map([
  ['lythaus-admin-api-development','existing-host-signed-admin-and-response-provenance'],
  ['lythaus-jobs-development','monthly-policy-guard'],
  [coordinatorWorker,'existing-host-auth-acceptance-v3'],
]);

function compareModule(worker, releaseSha, pin, record, coordinator) {
  const before = record.source.moduleSha256, after = record.candidate.moduleSha256;
  check(digest(before) && digest(after), 'module_digest');
  if (!Object.hasOwn(pin,'moduleCompatibility')) {
    check(worker !== 'lythaus-jobs-development','monthly_guard_missing');
    check(worker !== coordinatorWorker,'coordinator_v3_missing');
    check(before === after && !Object.hasOwn(record,'compatibilityReceipt'), 'module_drift');
    return;
  }
  // The existing review and evidence collector authenticate the receipt. Its
  // projection must identify the exact reviewed change and staged Worker.
  const change = pin.moduleCompatibility;
  keys(change,['purpose','sourceModuleSha256','candidateModuleSha256','runId','receiptSha256']);
  check(compatibilityPurposes.has(worker) && compatibilityPurposes.get(worker) === change.purpose
    && before !== after && before === change.sourceModuleSha256 && after === change.candidateModuleSha256
    && typeof change.runId === 'string' && /^[1-9][0-9]*$/.test(change.runId) && digest(change.receiptSha256), 'module_compatibility');
  if (worker===coordinatorWorker) {
    check(pin.candidateSha===releaseSha && before==='587c868cf0d296284dc6760c0e337dae2487822da13e9f3578d4f97b1ef005c6'
      && after==='513b7eefc74a8728e0ea4eb9211937ffecf7fcde6f99fa5813de3f2da2c8d9f0','coordinator_v3_module');
  }
  check(isDeepStrictEqual(record.compatibilityReceipt,{...change,releaseSha,worker,workerId:pin.workerId,
    ...(worker===coordinatorWorker?{coordinator}:{}),
    sourceVersion:pin.sourceVersion,sourceSha:pin.sourceSha,candidateVersion:pin.candidateVersion,candidateSha:pin.candidateSha,
    result:'passed'}), 'module_receipt');
}
const surfaceDigests = ['routesSha256','customDomainsSha256','pagesSha256','accessSha256','triggersSha256'];
const adminRoutes = {'admin.lythaus.co/api/admin/*':'lythaus-admin-api-development',
  'admin.lythaus.co/api/admin/production-auth-acceptance/*':'lythaus-auth-acceptance-coordinator-development'};

// `review` pins the release, immutable Worker IDs and reviewed before/after
// version and source SHAs. `observed` comes from the independently verified
// provider receipt at zero traffic. Supply the complete canonical script_runtime
// and complete non-binding configuration digests (including assets/modules),
// plus separate complete route, domain, Pages, Access and cron/queue digests.
export function compareNoImportCandidates(review, observed, plan = transition) {
  keys(review, ['releaseSha','accountId','workers','roles','surfaces']);
  keys(observed, ['releaseSha','accountId','workers','connectors','beforeSurfaces','afterSurfaces']);
  check(sha(review.releaseSha) && observed.releaseSha === review.releaseSha && review.accountId === plan.accountId
    && observed.accountId === plan.accountId && plan.accountId === production.accountId, 'release');
  check(plan.rollback.databaseId === production.planetScaleDatabaseId && plan.rollback.branchId === production.productionBranchId
    && plan.rollback.originSha256 === production.expectedMainOriginFingerprint && plan.destination.databaseId === '87dbkhprjh30'
    && plan.destination.branchId === 'xwkb9quljkzd' && plan.logicalDatabase === 'postgres', 'target');
  const destinations = destinationConnectors(plan.destination);
  keys(review.roles,[...roles,coordinatorRole]); keys(observed.connectors,[...roles,coordinatorRole]);
  const connectorIds = new Set(), managedIds = new Set(), sourceLogins = new Set();
  for (const role of roles) {
    const pin = plan.destination.managedProductionRoles[role];
    check(typeof pin?.roleId === 'string' && /^[a-z0-9]{12}$/.test(pin.roleId) && pin.roleId !== '1rggg2c6gwtc'
      && !managedIds.has(pin.roleId) && (role !== 'lythaus_admin' || pin.roleId === plan.destination.productionAdminDiagnostic.managedRoleId), 'managed_role_pin');
    managedIds.add(pin.roleId);
    const expected = review.roles[role], actual = observed.connectors[role];
    keys(expected,['sourceLogin','sourceCa','candidateCa']); keys(actual,['source','candidate']);
    check((expected.sourceLogin === role || /^pscale_api_[a-z0-9]{12}$/.test(expected.sourceLogin))
      && !sourceLogins.has(expected.sourceLogin), 'source_role');
    sourceLogins.add(expected.sourceLogin);
    compareConnector(actual.source,plan.rollback,role,expected.sourceLogin,expected.sourceCa);
    compareConnector(actual.candidate,plan.destination,role,`pscale_api_${pin.roleId}`,expected.candidateCa,true);
    for (const row of [actual.source,actual.candidate]) {
      check(!connectorIds.has(row.id) && row.id !== plan.destination.isolatedAdminConnector, 'reused_connector');
      connectorIds.add(row.id);
    }
  }
  const coordinator = plan.destination.authAcceptanceCoordinator;
  keys(coordinator,['connectorId','managedRoleId','classAclSha256','forecastGraphSha256']);
  coordinatorServicePin(coordinator);
  check(/^[a-z0-9]{12}$/.test(coordinator?.managedRoleId ?? '') && coordinator.managedRoleId !== '1rggg2c6gwtc'
    && !managedIds.has(coordinator.managedRoleId) && cfId.test(coordinator.connectorId)
    && coordinator.connectorId !== plan.destination.isolatedAdminConnector && !connectorIds.has(coordinator.connectorId),'coordinator_pin');
  keys(review.roles[coordinatorRole],['candidateCa']);
  keys(observed.connectors[coordinatorRole],['candidate']);
  compareConnector(observed.connectors[coordinatorRole].candidate,{...plan.destination,connectors:destinations},coordinatorRole,
    'pscale_api_'+coordinator.managedRoleId,review.roles[coordinatorRole].candidateCa,true);
  keys(review.surfaces,[...surfaceDigests,'pagesHost','adminRoutes']);
  check(review.surfaces.pagesHost === 'admin.lythaus.co' && isDeepStrictEqual(review.surfaces.adminRoutes,adminRoutes)
    && surfaceDigests.every(name => digest(review.surfaces[name]))
    && isDeepStrictEqual(observed.beforeSurfaces,review.surfaces) && isDeepStrictEqual(observed.afterSurfaces,review.surfaces), 'surface_drift');
  keys(review.workers,workers); keys(observed.workers,workers);
  const scriptIds = new Set(), versionIds = new Set(), deploymentIds = new Set();
  for (const worker of workers) {
    const pin = review.workers[worker], record = observed.workers[worker];
    const moduleChange = Object.hasOwn(pin,'moduleCompatibility');
    keys(pin,['workerId','sourceDeploymentId','sourceVersion','sourceSha','candidateVersion','candidateSha',...(moduleChange ? ['moduleCompatibility'] : [])]);
    keys(record,['workerId','beforeExposure','afterExposure','source','candidate',...(moduleChange ? ['compatibilityReceipt'] : [])]);
    const {source,candidate} = record;
    keys(source,versionFields); keys(candidate,versionFields);
    const baseline = servingPins(worker);
    check(pin.sourceVersion === plan.rollback.servingVersionsAtInspection[worker]
      && pin.sourceSha === baseline.sourceSha && pin.workerId === baseline.workerId, 'source_baseline');
    const exposure = {deploymentId:pin.sourceDeploymentId,versions:[{version_id:pin.sourceVersion,percentage:100}],
      workersDev:false,previewsEnabled:false,namedPreviewCount:0};
    check(uuid.test(pin.sourceDeploymentId) && !deploymentIds.has(pin.sourceDeploymentId)
      && isDeepStrictEqual(record.beforeExposure,exposure) && isDeepStrictEqual(record.afterExposure,exposure),
    'stage_exposure');
    deploymentIds.add(pin.sourceDeploymentId);
    check(isDeepStrictEqual(source.schemaExpectation,baseline.schemaExpectation)
      && isDeepStrictEqual(candidate.schemaExpectation,baseline.schemaExpectation),'schema_expectation');
    check(id(pin.workerId) && pin.workerId === record.workerId && !scriptIds.has(pin.workerId)
      && pin.workerId !== plan.destination.isolatedAdminVersions.workerId, 'worker');
    scriptIds.add(pin.workerId);
    for (const [v,version,tag] of [[source,pin.sourceVersion,pin.sourceSha],[candidate,pin.candidateVersion,pin.candidateSha]]) {
      check(typeof version === 'string' && uuid.test(version) && v.version === version && !versionIds.has(version) && sha(tag) && v.sourceSha === tag, 'version');
      versionIds.add(version);
    }
    check(source.traffic === 100 && candidate.traffic === 0 && ['modules','service-worker'].includes(source.mode)
      && source.mode === candidate.mode && configDigests.every(k => digest(source[k]) && source[k] === candidate[k]), 'worker_drift');
    compareModule(worker,review.releaseSha,pin,record,coordinator);
    const rows = production.bindings.filter(row => row.worker === worker);
    check(rows.length > 0 && rows.every(row => row.hyperdriveId === plan.rollback.connectors[row.expectedRoleKey]), 'source_manifest');
    const labels = new Map(rows.map(row => [row.binding,row.expectedRoleKey]));
    const destinationLabels = new Map(rows.map(row => [row.binding,destinationRole(worker,row.expectedRoleKey)]));
    check(labels.size === rows.length && isDeepStrictEqual(bindings(source.bindings,labels,plan.rollback.connectors),
      bindings(candidate.bindings,destinationLabels,destinations)), 'binding_drift');
  }
  check(production.bindings.length === 6 && production.bindings.every(row => workers.includes(row.worker)), 'binding_manifest');
  return {status:'CANDIDATE_PROJECTIONS_CONSISTENT',workers:workers.length,databaseBindings:production.bindings.length,
    secretValuesCompared:false};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const packet = JSON.parse(readFileSync(0,'utf8'));
    keys(packet,['review','observed']);
    console.log(JSON.stringify(compareNoImportCandidates(packet.review,packet.observed)));
  } catch (error) {
    console.error(/^candidate_comparison_[a-z_]+$/.test(error?.message) ? error.message : 'candidate_comparison_invalid');
    process.exitCode=1;
  }
}
