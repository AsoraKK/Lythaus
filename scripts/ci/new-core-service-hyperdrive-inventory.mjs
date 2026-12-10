import { connectorInventory, check } from './new-core-admin-hyperdrive-inventory.mjs';
import { planServiceConnectors } from './plan-new-core-service-connectors.mjs';
import { transition } from './production-database-cutover.mjs';

// Build the planner's public projection directly from fresh provider reads.
// The planner enforces complete connector classification and all six serving bindings.
export async function observeServicePlan(api, now = Date.now) {
  const started = now();
  const rows = await connectorInventory(api);
  const configs = rows.map(row => ({id:row.id,name:row.name,origin:row.origin,
    tls:row.mtls?.sslmode,ca:row.mtls?.ca_certificate_id,
    clientCertificate:!!row.mtls?.mtls_certificate_id,cachingDisabled:row.caching?.disabled === true,
    limit:row.origin_connection_limit,providerDatabase:row.integration_database_name || null}));
  const workers = [];
  for (const name of Object.keys(transition.rollback.servingVersionsAtInspection)) {
    const base = '/workers/scripts/'+encodeURIComponent(name);
    const deployment = (await api.get(base+'/deployments')).result?.deployments?.[0];
    check(Array.isArray(deployment?.versions) && deployment.versions.length === 1,'serving_deployment_unknown');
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
  return {rows,plan:planServiceConnectors({accountId:transition.accountId,capturedAt,servingCapturedAt:capturedAt,
    configs,total:rows.length,workers},finished)};
}
