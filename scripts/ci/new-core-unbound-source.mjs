import pins from '../../infrastructure/cloudflare/new-core-unbound-service-pins.json' with {type:'json'};
import current from '../../docs/evidence/production-cutover/historical-prechange/native-hyperdrive-production.json' with {type:'json'};
import database from '../../infrastructure/cloudflare/production-database-transition.json' with {type:'json'};
import memberships from '../../database/planetscale/verification/new-core-production-service-memberships.json' with {type:'json'};
import {check} from './new-core-admin-hyperdrive-inventory.mjs';
import {TARGET} from './lythaus-new-core-isolation-review.mjs';

// Keep this inventory separate from the production release manifest. The
// serving coordinator also uses DB_ADMIN_FRESH on old-core. Never infer
// permission to reuse the Admin pool from that existing attachment.
export function verifyStagingSource(source, expected) {
  const workers = Object.keys(expected.workers);
  const key = b=>b.worker+'/'+b.binding;
  const name = 'lythaus-auth-acceptance-coordinator-development';
  const matches = (a,b)=>key(a)===key(b) && a.hyperdriveId===b.hyperdriveId && a.expectedRoleKey===b.expectedRoleKey;
  const bindings=expected.bindings;
  check(source.accountId===TARGET.account && expected.accountId===TARGET.account
    && source.planetScaleDatabase===expected.rollback.database && source.productionTargetBranch==='main'
    && source.expectedMainOriginFingerprint===expected.rollback.originSha256
    && (!Object.hasOwn(source,'productionBranchId') || source.productionBranchId===expected.rollback.branchId)
    && (!Object.hasOwn(source,'planetScaleDatabaseId') || source.planetScaleDatabaseId===expected.rollback.databaseId)
    && workers.length===4 && new Set(Object.values(expected.workers)).size===4
    && Object.keys(expected.rollback.servingVersionsAtInspection).length===4
    && workers.every(w=>Object.hasOwn(expected.rollback.servingVersionsAtInspection,w)
      && /^[0-9a-f]{32}$/.test(expected.workers[w]) && bindings.some(b=>b.worker===w))
    && bindings.length===6 && new Set(bindings.map(key)).size===6
    && bindings.every(b=>workers.includes(b.worker) && b.hyperdriveId===expected.rollback.connectors[b.expectedRoleKey])
    && bindings.some(b=>b.worker===name && b.binding==='DB_ADMIN_FRESH' && b.expectedRoleKey==='lythaus_admin')
    && [5,6].includes(source.bindings.length) && new Set(source.bindings.map(key)).size===source.bindings.length
    && source.bindings.every(a=>bindings.some(b=>matches(a,b)))
    && bindings.every(b=>b.worker===name || source.bindings.some(a=>matches(a,b))),
  'unbound_staging_source_drift');
}

verifyStagingSource(current,pins);
check(database.destination.database==='lythaus-new-core' && database.destination.databaseId==='87dbkhprjh30'
  && database.destination.branchId===TARGET.branch && database.destination.originSha256===TARGET.origin
  && pins.destination.isolatedAdminConnector===TARGET.hyperdrive
  && pins.destination.connectors.lythaus_admin==='03fc521e96be4ec8a614745a48d09b0d',
'unbound_staging_destination_drift');
export function stagingRoles(original,services) {
  const groups = ['lythaus_runtime','lythaus_jobs','lythaus_privacy'];
  check(Object.keys(services).length===3 && memberships.length===3
    && original.lythaus_admin.roleId==='llz7lfnin3rf'
    && new Set([original.lythaus_admin.roleId,'1rggg2c6gwtc',...groups.map(g=>services[g]?.roleId)]).size===5
    && groups.every(group=>{
      const service=services[group], currentPin=original[group];
      return service && /^[a-z0-9]{12}$/.test(service.roleId)
        && service.providerName==='lythaus-production-'+group.slice(8)
        && memberships.some(m=>m.group===group && m.roleId===service.roleId)
        && (currentPin===null || (currentPin?.roleId===service.roleId && currentPin.providerName===service.providerName));
    }),'unbound_service_login_drift');
  return {...original,...services};
}
const {isolatedAdminConnector,connectors,authAcceptanceCoordinator,serviceLogins} = pins.destination;
export const transition = {...pins,destination:{...database.destination,isolatedAdminConnector,connectors,
  authAcceptanceCoordinator,managedProductionRoles:stagingRoles(database.destination.managedProductionRoles,serviceLogins)}};
export function servingPins(name) {
  check(Object.hasOwn(pins.workers,name),'unknown_serving_worker');
  return {workerId:pins.workers[name]};
}
