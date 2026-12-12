import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { caId, check, CheckFailure, expectedOrigin } from './new-core-admin-hyperdrive-inventory.mjs';
import { transition } from './production-database-cutover.mjs';
import { RESTORE as sourceRolePins } from './planetscale-native-restore-contract.mjs';

const { destination, rollback } = transition;
const groupPins = JSON.parse(readFileSync(new URL('../../database/planetscale/verification/new-core-production-service-memberships.json', import.meta.url)));
const sourceBindings = JSON.parse(readFileSync(new URL('../../infrastructure/cloudflare/native-hyperdrive-production.json', import.meta.url))).bindings;
const fingerprint = ({scheme,host,port,database}) =>
  createHash('sha256').update(JSON.stringify({scheme,host,port,database})).digest('hex');

// Input is a complete, sanitized provider projection. This command has no network or secret inputs.
export function planServiceConnectors(observation, now = Date.now()) {
  const {configs, workers, capturedAt, servingCapturedAt} = observation;
  const fresh = value => Number.isFinite(Date.parse(value)) && now >= Date.parse(value) && now - Date.parse(value) <= 60 * 60 * 1000;
  check(observation.accountId === transition.accountId && fresh(capturedAt) && fresh(servingCapturedAt), 'wrong_account_or_stale_inventory');
  check(Array.isArray(configs) && configs.length === observation.total && configs.length > 0
    && configs.every(row => /^[0-9a-f]{32}$/.test(row.id) && typeof row.name === 'string'
      && typeof row.origin?.user === 'string' && !!row.origin.user && typeof row.origin?.host === 'string')
    && new Set(configs.map(row => row.id)).size === configs.length, 'incomplete_connector_inventory');
  const workerNames = Object.keys(rollback.servingVersionsAtInspection);
  check(Array.isArray(workers) && workers.length === workerNames.length, 'incomplete_serving_inventory');
  for (const name of workerNames) {
    const observations = workers.filter(worker => worker.name === name);
    const version = observations[0]?.versions?.[0];
    check(observations.length === 1 && observations[0].versions.length === 1 && version.percent === 100
      && version.id === rollback.servingVersionsAtInspection[name], 'serving_version_drift');
    const expected = sourceBindings.filter(row => row.worker === name);
    check(version.databases?.length === expected.length && expected.every(row => version.databases.some(binding =>
      binding.key === row.binding && binding.id === row.hyperdriveId)), 'serving_binding_drift');
    for (const row of expected) {
      const physical = configs.find(item => item.id === row.hyperdriveId);
      check(physical && fingerprint(physical.origin) === rollback.originSha256
        && physical.origin.user === sourceRolePins[row.expectedRoleKey.slice('lythaus_'.length)] + '.' + rollback.branchId
        && physical.tls === 'verify-full' && physical.ca === caId && physical.cachingDisabled === true, 'source_origin_drift');
    }
  }
  function verified(row, login, limit) {
    return row && fingerprint(row.origin) === destination.originSha256 && row.origin.user === login + '.' + destination.branchId
      && row.tls === 'verify-full' && row.ca === caId && row.clientCertificate === false
      && row.cachingDisabled === true && row.limit === limit;
  }
  const known = new Set([destination.isolatedAdminConnector, destination.connectors.lythaus_admin]);
  check(verified(configs.find(row => row.id === destination.isolatedAdminConnector), 'pscale_api_1rggg2c6gwtc', 10)
    && verified(configs.find(row => row.id === destination.connectors.lythaus_admin),
      'pscale_api_' + destination.managedProductionRoles.lythaus_admin.roleId, 5), 'existing_destination_pool_drift');
  check(fingerprint(expectedOrigin) === destination.originSha256, 'origin_pin_drift');
  const proposals = groupPins.map(({group,roleId}) => {
    const role = group.replace(/^lythaus_/, '');
    check(['runtime','jobs','privacy'].includes(role) && destination.managedProductionRoles[group]?.roleId === roleId, 'service_role_drift');
    const name = 'lythaus-new-core-production-' + role;
    const login = 'pscale_api_' + roleId;
    const matches = configs.filter(row => row.name.toLowerCase() === name || row.origin.user.split('.')[0] === login);
    check(matches.length <= 1 && matches.every(row => row.name === name && verified(row, login, 5)), 'existing_name_or_login_mismatch');
    const pinned = destination.connectors[group];
    check(pinned === null || (matches.length === 1 && matches[0].id === pinned), 'staged_connector_id_drift');
    if (matches.length) known.add(matches[0].id);
    return {name, login:login + '.' + destination.branchId, secret:'production/LYTHAUS_NEW_CORE_' + role.toUpperCase() + '_DATABASE_URL',
      id:matches[0]?.id ?? null, status:matches.length ? 'RECONCILE_EXISTING_BEFORE_ANY_WRITE' : 'ABSENT',
      originSha256:destination.originSha256, tls:'verify-full', ca:caId, cachingDisabled:true, originConnectionLimit:5};
  });
  check(proposals.length === 3 && new Set(proposals.map(p => p.name)).size === 3, 'service_set_drift');
  const coordinator = destination.authAcceptanceCoordinator;
  const name = 'lythaus-new-core-production-auth-acceptance';
  const roleId = coordinator.managedRoleId;
  const login = roleId === null ? null : 'pscale_api_' + roleId;
  check(roleId === null || (/^[a-z0-9]{12}$/.test(roleId) && !Object.values(destination.managedProductionRoles).some(p => p.roleId === roleId)
    && roleId !== '1rggg2c6gwtc'), 'coordinator_login_not_dedicated');
  const candidates = configs.filter(row => row.name.toLowerCase() === name || (login && row.origin.user.split('.')[0] === login));
  check(candidates.length <= 1 && candidates.every(row => login && row.name === name && verified(row,login,5)
    && !known.has(row.id)) && (coordinator.connectorId === null || candidates[0]?.id === coordinator.connectorId),
    'coordinator_name_or_login_mismatch');
  if (candidates.length) known.add(candidates[0].id);
  const coordinatorPlan = {name,group:'lythaus_auth_acceptance',login:login && login + '.' + destination.branchId,
    secret:'production/LYTHAUS_NEW_CORE_AUTH_ACCEPTANCE_DATABASE_URL',id:candidates[0]?.id ?? null,
    status:!login ? 'AWAITING_DEDICATED_LOGIN' : candidates.length ? 'RECONCILE_EXISTING_BEFORE_ANY_WRITE' : 'ABSENT',
    originSha256:destination.originSha256,tls:'verify-full',ca:caId,cachingDisabled:true,originConnectionLimit:5};
  for (const row of configs) {
    if (known.has(row.id)) continue;
    check(row.origin.user.endsWith('.' + rollback.branchId)
      && fingerprint(row.origin) === rollback.originSha256
      && (!row.providerDatabase || row.providerDatabase === rollback.database), 'unclassified_pool');
  }
  return {status:'READ_ONLY_PLAN', capturedAt, servingCapturedAt, databaseId:destination.databaseId,
    branchId:destination.branchId, database:transition.logicalDatabase, servingWorkers:workers.length,
    sourceBindings:sourceBindings.length, proposals, coordinatorPlan};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { console.log(JSON.stringify(planServiceConnectors(JSON.parse(readFileSync(0,'utf8'))),null,2)); }
  catch (error) {
    console.error(error instanceof CheckFailure ? error.message : 'invalid_inventory_input');
    process.exitCode = 1;
  }
}
