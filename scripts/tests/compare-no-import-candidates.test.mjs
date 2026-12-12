import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { compareNoImportCandidates } from '../ci/compare-no-import-candidates.mjs';
import { servingPins } from '../ci/prepare-no-import-worker-set.mjs';
import { caId } from '../ci/new-core-admin-hyperdrive-inventory.mjs';

const read = file => JSON.parse(readFileSync(new URL(`../../infrastructure/cloudflare/${file}.json`, import.meta.url)));
const hash = label => createHash('sha256').update(label).digest('hex');
const uuid = value => `019b0000-0000-7000-8000-${String(value).padStart(12,'0')}`;
const admin = 'lythaus-admin-api-development';
const coordinator = 'lythaus-auth-acceptance-coordinator-development';

function fixture() {
  const plan = read('production-database-transition'), manifest = read('native-hyperdrive-production');
  const review = {releaseSha:'a'.repeat(40),accountId:plan.accountId,workers:{},roles:{},surfaces:{}};
  const observed = {releaseSha:review.releaseSha,accountId:plan.accountId,workers:{},connectors:{}};
  for (const field of ['routesSha256','customDomainsSha256','pagesSha256','accessSha256','triggersSha256']) review.surfaces[field] = hash(field);
  review.surfaces.pagesHost = 'admin.lythaus.co';
  review.surfaces.adminRoutes = {'admin.lythaus.co/api/admin/*':admin,
    'admin.lythaus.co/api/admin/production-auth-acceptance/*':'lythaus-auth-acceptance-coordinator-development'};
  observed.beforeSurfaces = structuredClone(review.surfaces);
  observed.afterSurfaces = structuredClone(review.surfaces);

  let i = 0;
  for (const role of Object.keys(plan.rollback.connectors)) {
    i++;
    const roleId = 'd' + String(i).padStart(11,'0');
    plan.destination.managedProductionRoles[role] = {roleId};
    if (role === 'lythaus_admin') plan.destination.productionAdminDiagnostic.managedRoleId = roleId;
    plan.destination.connectors[role] = 'c'.repeat(31) + i;
    review.roles[role] = {sourceLogin:role,sourceCa:caId,candidateCa:caId};
    const descriptor = (plane,login,caId) => ({id:plane.connectors[role],databaseId:plane.databaseId,branchId:plane.branchId,
      database:'postgres',originSha256:plane.originSha256,username:`${login}.${plane.branchId}`,tls:'verify-full',caId,cachingDisabled:true});
    observed.connectors[role] = {source:descriptor(plan.rollback,role,caId),
      candidate:{...descriptor(plan.destination,'pscale_api_'+roleId,caId),originConnectionLimit:5}};
  }
  const coordPin=plan.destination.authAcceptanceCoordinator={connectorId:'b'.repeat(32),managedRoleId:'c00000000001',
    classAclSha256:hash('coordinator ACL'),forecastGraphSha256:hash('coordinator graph')};
  review.roles.lythaus_auth_acceptance={candidateCa:caId};
  observed.connectors.lythaus_auth_acceptance={candidate:{...observed.connectors.lythaus_admin.candidate,
    id:coordPin.connectorId,username:'pscale_api_'+coordPin.managedRoleId+'.'+plan.destination.branchId}};
  for (const worker of new Set(manifest.bindings.map(row => row.worker))) {
    i++;
    const {sourceSha,workerId,schemaExpectation} = servingPins(worker);
    const pin = {sourceSha,workerId,sourceDeploymentId:uuid(i+400),sourceVersion:plan.rollback.servingVersionsAtInspection[worker],
      candidateVersion:uuid(i+300),candidateSha:review.releaseSha};
    review.workers[worker] = pin;
    const backends = plane => manifest.bindings.filter(row=>row.worker===worker).map(row=>({name:row.binding,type:'hyperdrive',
      descriptorSha256:hash('hyperdrive:'+row.binding),id:plane===plan.destination && worker.includes('coordinator')
        ? coordPin.connectorId : plane.connectors[row.expectedRoleKey]}));
    const stable = {mode:'modules',moduleSha256:hash('bundle'+worker),scriptRuntimeSha256:hash('runtime'+worker),
      configurationSha256:hash('configuration'+worker),schemaExpectation};
    const opaque = {type:'secret_text',name:'PRIVATE_BINDING',descriptorSha256:hash('secret-metadata')};
    const exposure = {deploymentId:pin.sourceDeploymentId,versions:[{version_id:pin.sourceVersion,percentage:100}],
      workersDev:false,previewsEnabled:false,namedPreviewCount:0};
    observed.workers[worker] = {workerId:pin.workerId,beforeExposure:exposure,afterExposure:structuredClone(exposure),
      source:{...stable,sourceSha:pin.sourceSha,version:pin.sourceVersion,traffic:100,bindings:[opaque,...backends(plan.rollback)]},
      candidate:{...stable,sourceSha:pin.candidateSha,version:pin.candidateVersion,traffic:0,bindings:[...backends(plan.destination),{...opaque}]}};
  }
  const candidate = {plan,review,observed};
  reviewedChange(candidate,jobs,'monthly-policy-guard');
  reviewedChange(candidate,coordinator,'existing-host-auth-acceptance-v3');
  return candidate;
}

test('compares six role-specific replacements only and reports secret values outside evidence scope', () => {
  const {plan,review,observed} = fixture();
  assert.deepEqual(compareNoImportCandidates(review,observed,plan),{
    status:'CANDIDATE_PROJECTIONS_CONSISTENT', workers:4, databaseBindings:6, secretValuesCompared:false});
  plan.destination.managedProductionRoles.lythaus_runtime = null;
  assert.throws(()=>compareNoImportCandidates(review,observed,plan),/managed_role_pin/);
});

const jobs = 'lythaus-jobs-development';
function reviewedChange(f, worker, purpose) {
  const pin = f.review.workers[worker], record = f.observed.workers[worker];
  record.candidate.moduleSha256 = hash('new-module-' + worker);
  if (worker===coordinator) {
    record.source.moduleSha256='587c868cf0d296284dc6760c0e337dae2487822da13e9f3578d4f97b1ef005c6';
    record.candidate.moduleSha256='513b7eefc74a8728e0ea4eb9211937ffecf7fcde6f99fa5813de3f2da2c8d9f0';
  }
  pin.moduleCompatibility = {purpose,sourceModuleSha256:record.source.moduleSha256,
    candidateModuleSha256:record.candidate.moduleSha256,runId:'1234',receiptSha256:hash('receipt-' + worker)};
  record.compatibilityReceipt = {...pin.moduleCompatibility,releaseSha:f.review.releaseSha,worker,workerId:pin.workerId,
    sourceVersion:pin.sourceVersion,sourceSha:pin.sourceSha,candidateVersion:pin.candidateVersion,candidateSha:pin.candidateSha,result:'passed'};
  if (worker===coordinator) record.compatibilityReceipt.coordinator={...f.plan.destination.authAcceptanceCoordinator};
}

test('compares the three explicitly reviewed compatible module changes in one candidate set', () => {
  const f = fixture();
  reviewedChange(f, admin, 'existing-host-signed-admin-and-response-provenance');
  assert.equal(compareNoImportCandidates(f.review,f.observed,f.plan).status,'CANDIDATE_PROJECTIONS_CONSISTENT');
});

test('a binding-only Jobs change cannot ship with the optional monthly schema absent', () => {
  const f = fixture();
  const record = f.observed.workers[jobs];
  delete f.review.workers[jobs].moduleCompatibility;
  delete record.compatibilityReceipt;
  record.candidate.moduleSha256 = record.source.moduleSha256;
  assert.throws(()=>compareNoImportCandidates(f.review,f.observed,f.plan),/monthly_guard_missing/);
});

for (const [label, mutate] of Object.entries({
  'serving v2 coordinator cannot emit v3 evidence': f=>{
    const r=f.observed.workers[coordinator];
    delete f.review.workers[coordinator].moduleCompatibility;
    delete r.compatibilityReceipt;
    r.candidate.moduleSha256=r.source.moduleSha256;
  },
  'matching but unreviewed coordinator source bytes': f=>{
    const r=f.observed.workers[coordinator];
    r.source.moduleSha256=r.compatibilityReceipt.sourceModuleSha256=f.review.workers[coordinator].moduleCompatibility.sourceModuleSha256=hash('drift');
  },
  'matching but unreviewed coordinator candidate bytes': f=>{
    const r=f.observed.workers[coordinator];
    r.candidate.moduleSha256=r.compatibilityReceipt.candidateModuleSha256=f.review.workers[coordinator].moduleCompatibility.candidateModuleSha256=hash('drift');
  },
  'coordinator missing ACL pin': f=>{delete f.plan.destination.authAcceptanceCoordinator.classAclSha256;},
  'coordinator receipt from a different connector': f=>{f.observed.workers[coordinator].compatibilityReceipt.coordinator.connectorId='1'.repeat(32);},
  'coordinator receipt from a different role graph': f=>{f.observed.workers[coordinator].compatibilityReceipt.coordinator.forecastGraphSha256=hash('other');},
  'matching coordinator receipt from a different release tag': f=>{
    const r=f.observed.workers[coordinator];
    r.candidate.sourceSha=r.compatibilityReceipt.candidateSha=f.review.workers[coordinator].candidateSha='4'.repeat(40);
  },
  'missing reviewed change': f=>{delete f.review.workers[jobs].moduleCompatibility;},
  'missing upstream receipt': f=>{delete f.observed.workers[jobs].compatibilityReceipt;},
  'wrong worker': f=>{f.observed.workers[jobs].compatibilityReceipt.worker = admin;},
  'wrong reviewed before digest': f=>{f.review.workers[jobs].moduleCompatibility.sourceModuleSha256 = hash('other');},
  'changed staged bytes': f=>{f.observed.workers[jobs].candidate.moduleSha256 = hash('other');},
  'unrelated receipt purpose': f=>{reviewedChange(f,jobs,'unrelated-release');},
  'public Worker exception': f=>{reviewedChange(f,'lythaus-public-api-development','monthly-policy-guard');},
  'coordinator exception': f=>{reviewedChange(f,'lythaus-auth-acceptance-coordinator-development','existing-host-signed-admin-and-response-provenance');},
  'mismatched receipt digest': f=>{f.observed.workers[jobs].compatibilityReceipt.receiptSha256 = hash('other');},
  'failed compatibility': f=>{f.observed.workers[jobs].compatibilityReceipt.result = 'failed';},
  'prior release': f=>{f.observed.workers[jobs].compatibilityReceipt.releaseSha = '0'.repeat(40);},
  'another immutable candidate': f=>{f.observed.workers[jobs].compatibilityReceipt.candidateVersion = uuid(90);},
  'unexpected runtime change alongside approved bytes': f=>{f.observed.workers[jobs].candidate.scriptRuntimeSha256 = hash('other');},
  'unexpected binding change alongside approved bytes': f=>{f.observed.workers[jobs].candidate.bindings.at(-1).descriptorSha256 = hash('other');},
})) {
  test(`rejects module change with ${label}`, () => {
    const f = fixture();
    mutate(f);
    assert.throws(()=>compareNoImportCandidates(f.review,f.observed,f.plan),/candidate_comparison_/);
  });
}

for (const [label,mutate] of Object.entries({
  'wrong stage release': f=>{f.observed.releaseSha = '0'.repeat(40);},
  'replaced immutable Worker': f=>{f.observed.workers[admin].workerId = uuid(9);},
  'two matching projections of another physical Worker': f=>{f.observed.workers[admin].workerId = f.review.workers[admin].workerId = uuid(9);},
  'stale reviewed source': f=>{f.review.workers[admin].sourceVersion = uuid(9);},
  'two matching projections of the wrong original version': f=>{f.observed.workers[admin].source.version = f.review.workers[admin].sourceVersion = uuid(9);},
  'two matching projections of the wrong serving source': f=>{f.observed.workers[admin].source.sourceSha = f.review.workers[admin].sourceSha = 'b'.repeat(40);},
  'wrong candidate source': f=>{f.observed.workers[admin].candidate.sourceSha = '1'.repeat(40);},
  'serving candidate': f=>{f.observed.workers[admin].candidate.traffic = 1;},
  'overridable zero-percent candidate': f=>{const r=f.observed.workers[admin];r.afterExposure.versions.push({version_id:r.candidate.version,percentage:0});},
  'third version in source deployment': f=>{f.observed.workers[admin].beforeExposure.versions.push({version_id:uuid(90),percentage:0});},
  'same serving version redeployed': f=>{f.observed.workers[admin].afterExposure.deploymentId=uuid(90);},
  'separately routable Preview': f=>{f.observed.workers[admin].afterExposure.namedPreviewCount=1;},
  'missing Preview count': f=>{delete f.observed.workers[admin].beforeExposure.namedPreviewCount;},
  'another Worker deployment reused': f=>{const shared=f.review.workers[jobs].sourceDeploymentId;f.review.workers[admin].sourceDeploymentId=shared;
    for(const when of ['beforeExposure','afterExposure']) f.observed.workers[admin][when].deploymentId=shared;},
  'preview URLs enabled after upload': f=>{f.observed.workers[admin].afterExposure.previewsEnabled=true;},
  'workers.dev ingress enabled before upload': f=>{f.observed.workers[jobs].beforeExposure.workersDev=true;},
  'unobserved preview configuration': f=>{delete f.observed.workers[admin].afterExposure.previewsEnabled;},
  'split source traffic': f=>{f.observed.workers[admin].source.traffic = 99;},
  'different runtime': f=>{f.observed.workers[admin].candidate.scriptRuntimeSha256 = hash('runtime drift');},
  'different mode': f=>{f.observed.workers[admin].candidate.mode = 'service-worker';},
  'different module': f=>{f.observed.workers[admin].candidate.moduleSha256 = hash('module drift');},
  'different configuration': f=>{f.observed.workers[admin].candidate.configurationSha256 = hash('config drift');},
  'coordinator silently uses the other Workers schema': f=>{
    f.observed.workers['lythaus-auth-acceptance-coordinator-development'].candidate.schemaExpectation = f.observed.workers[admin].source.schemaExpectation;
  },
  'unexpected Hyperdrive': f=>{f.observed.workers[admin].candidate.bindings.push({name:'EXTRA',type:'hyperdrive',descriptorSha256:hash('extra')});},
  'changed secret metadata': f=>{f.observed.workers[admin].candidate.bindings.at(-1).descriptorSha256 = hash('changed metadata');},
  'unexpected secret payload field': f=>{f.observed.workers[admin].candidate.bindings.at(-1).value = 'fixture';},
  'lost database binding': f=>{f.observed.workers[admin].candidate.bindings.shift();},
  'changed Hyperdrive options': f=>{f.observed.workers[admin].candidate.bindings[0].descriptorSha256 = hash('drift');},
  'changed public Pages': f=>{f.observed.afterSurfaces.pagesSha256 = hash('other build');},
  'changed coordinator route': f=>{f.observed.afterSurfaces.adminRoutes['admin.lythaus.co/api/admin/production-auth-acceptance/*'] = admin;},
  'coordinator using human Admin pool': f=>{f.observed.workers['lythaus-auth-acceptance-coordinator-development'].candidate.bindings[0].id=f.plan.destination.connectors.lythaus_admin;},
  'coordinator using human Admin login': f=>{f.plan.destination.authAcceptanceCoordinator.managedRoleId=f.plan.destination.productionAdminDiagnostic.managedRoleId;},
  'missing coordinator origin readback': f=>{delete f.observed.connectors.lythaus_auth_acceptance;},
  'control-only hostname in all receipts': f=>{for (const surface of [f.review.surfaces,f.observed.beforeSurfaces,f.observed.afterSurfaces]) surface.pagesHost = 'control.lythaus.co';},
  'changed privacy primary': f=>{f.observed.connectors.lythaus_privacy.candidate.originSha256 = hash('other primary');},
  'changed Jobs CA': f=>{f.observed.connectors.lythaus_jobs.candidate.caId = uuid(1);},
  'unapproved CA in both projections': f=>{f.review.roles.lythaus_jobs.candidateCa = f.observed.connectors.lythaus_jobs.candidate.caId = uuid(1);},
  'unmeasured destination pool limit': f=>{delete f.observed.connectors.lythaus_jobs.candidate.originConnectionLimit;},
  'larger privacy pool': f=>{f.observed.connectors.lythaus_privacy.candidate.originConnectionLimit = 10;},
  'weak TLS': f=>{f.observed.connectors.lythaus_runtime.candidate.tls = 'require';},
  'cached result': f=>{f.observed.connectors.lythaus_admin.candidate.cachingDisabled = false;},
  'source connector reused': f=>{f.plan.destination.connectors.lythaus_jobs = f.observed.connectors.lythaus_jobs.candidate.id = f.plan.rollback.connectors.lythaus_jobs;},
  'reserved isolated connector': f=>{f.plan.destination.connectors.lythaus_admin = f.observed.connectors.lythaus_admin.candidate.id = f.plan.destination.isolatedAdminConnector;},
  'role substituted': f=>{f.observed.connectors.lythaus_runtime.candidate.username = f.observed.connectors.lythaus_jobs.candidate.username;},
  'unset candidate connector': f=>{f.plan.destination.connectors.lythaus_admin = null;},
})) {
  test(`rejects ${label}`, () => {
    const f = fixture(); mutate(f);
    assert.throws(()=>compareNoImportCandidates(f.review,f.observed,f.plan),/candidate_comparison_/);
  });
}
