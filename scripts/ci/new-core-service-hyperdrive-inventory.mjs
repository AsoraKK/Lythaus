import { connectorInventory, check } from './new-core-admin-hyperdrive-inventory.mjs';
import { planServiceConnectors } from './plan-new-core-service-connectors.mjs';
import { transition } from './production-database-cutover.mjs';
import { servingPins } from './prepare-no-import-worker-set.mjs';

export async function readServingExposure(api, name) {
  const {workerId} = servingPins(name);
  const base = '/workers/scripts/'+encodeURIComponent(name);
  const [deployments, subdomain, previews] = await Promise.all([
    api.get(base+'/deployments'), api.get(base+'/subdomain'),
    api.get('/workers/workers/'+workerId+'/previews?per_page=1&page=1'),
  ]);
  const latest = deployments.result?.deployments?.[0], settings = subdomain.result;
  const info = previews.result_info;
  check(typeof latest?.id === 'string' && Array.isArray(latest.versions) && latest.versions.length > 0
    && latest.versions.every(v => typeof v?.version_id === 'string' && Number.isFinite(v.percentage)),
  'serving_deployment_unknown');
  check(typeof settings?.enabled === 'boolean' && typeof settings?.previews_enabled === 'boolean','subdomain_unknown');
  check(info?.page === 1 && Number.isSafeInteger(info.total_count) && info.total_count >= 0
    && Array.isArray(previews.result) && info.count === previews.result.length
    && info.count === Math.min(1,info.total_count),'preview_inventory_incomplete');
  return {deploymentId:latest.id,versions:latest.versions.map(({version_id,percentage}) => ({version_id,percentage})),
    workersDev:settings.enabled,previewsEnabled:settings.previews_enabled,namedPreviewCount:info.total_count};
}

// Build the planner's public projection directly from fresh provider reads.
// The planner enforces complete connector classification and all six serving bindings.
export async function observeServicePlan(api, now = Date.now) {
  const started = now();
  const rows = await connectorInventory(api);
  const configs = rows.map(row => ({id:row.id,name:row.name,origin:row.origin,
    tls:row.mtls?.sslmode,ca:row.mtls?.ca_certificate_id,
    clientCertificate:!!row.mtls?.mtls_certificate_id,cachingDisabled:row.caching?.disabled === true,
    limit:row.origin_connection_limit,providerDatabase:row.integration_database_name || null}));
  const workers = [], servingExposure = {};
  for (const name of Object.keys(transition.rollback.servingVersionsAtInspection)) {
    const base = '/workers/scripts/'+encodeURIComponent(name);
    const deployment = await readServingExposure(api,name);
    servingExposure[name] = deployment;
    check(deployment.versions.length === 1,'serving_deployment_unknown');
    const version = deployment.versions[0];
    const detail = (await api.get(base+'/versions/'+encodeURIComponent(version.version_id))).result;
    check(detail?.id === version.version_id && Array.isArray(detail.resources?.bindings),'serving_bindings_unknown');
    workers.push({name,versions:[{id:version.version_id,percent:version.percentage,
      databases:detail.resources.bindings.filter(b => b.type === 'hyperdrive').map(b => ({key:b.name,id:b.id}))}]});
  }
  const finished = now();
  check(Number.isFinite(started) && Number.isFinite(finished) && finished >= started && finished-started <= 60000,
    'provider_observation_too_slow');
  const capturedAt = new Date(started).toISOString();
  return {rows,servingExposure,plan:planServiceConnectors({accountId:transition.accountId,capturedAt,servingCapturedAt:capturedAt,
    configs,total:rows.length,workers},finished)};
}
