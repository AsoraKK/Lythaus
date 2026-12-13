import assert from 'node:assert/strict';
import test from 'node:test';
import source from '../../infrastructure/cloudflare/native-hyperdrive-production.json' with {type:'json'};
import database from '../../infrastructure/cloudflare/production-database-transition.json' with {type:'json'};
import pins from '../../infrastructure/cloudflare/new-core-unbound-service-pins.json' with {type:'json'};
import {servingPins,stagingRoles,transition,verifyStagingSource} from '../ci/new-core-unbound-source.mjs';
import {servicePin} from '../ci/new-core-service-hyperdrive-create.mjs';
import {receipt} from '../ci/new-core-coordinator-view-control.mjs';
import {servingPins as releaseWorker,destinationRole} from '../ci/prepare-no-import-worker-set.mjs';

test('the release and unbound connector reviews must identify the same workers, source pools and destination roles',()=>{
  for (const key of ['accountId','logicalDatabase','rollback']) assert.deepEqual(pins[key],database[key]);
  for (const key of ['isolatedAdminConnector','connectors','authAcceptanceCoordinator']) {
    assert.deepEqual(pins.destination[key],database.destination[key]);
  }
  for (const [role,login] of Object.entries(pins.destination.serviceLogins)) {
    assert.deepEqual(login,database.destination.managedProductionRoles[role]);
  }
  assert.equal(source.bindings.length,6);
  const roles = [];
  for (const {worker,expectedRoleKey} of source.bindings) {
    assert.equal(servingPins(worker).workerId,releaseWorker(worker).workerId);
    roles.push(destinationRole(worker,expectedRoleKey));
  }
  assert.deepEqual(roles.sort(),['lythaus_admin','lythaus_auth_acceptance','lythaus_jobs','lythaus_privacy','lythaus_privacy','lythaus_runtime']);
});

test('live pin set always includes six references without changing release configuration',()=>{
  const original=structuredClone(source);
  verifyStagingSource(source,pins);
  assert.equal(transition.bindings.length,6);
  const name='lythaus-auth-acceptance-coordinator-development';
  const c=transition.bindings.filter(b=>b.worker===name);
  assert.equal(c.length,1);
  assert.equal(c[0].binding,'DB_ADMIN_FRESH');
  assert.equal(c[0].hyperdriveId,transition.rollback.connectors.lythaus_admin);
  assert.equal(servingPins(name).workerId,'5c402d402de54f1194156f24f8a70a56');
  assert.throws(()=>servingPins('unrelated-worker'),/unknown_serving_worker/);
  const six={...source,bindings:pins.bindings};
  verifyStagingSource(six,pins);
  assert.deepEqual(source,original);
  for (const mutate of [
    s=>s.bindings.splice(0,1),s=>s.bindings.push(s.bindings[0]),
    s=>s.bindings[0].hyperdriveId='1'.repeat(32),
    s=>s.productionTargetBranch='other',s=>s.accountId='2'.repeat(32),
    s=>s.bindings.find(b=>b.worker===name).expectedRoleKey='lythaus_auth_acceptance',
  ]) {
    const modified=structuredClone(six);
    mutate(modified);
    assert.throws(()=>verifyStagingSource(modified,pins),/unbound_staging_source_drift/);
  }
});

test('staging requires the dedicated coordinator and its exact membership projection',()=>{
  const original=database.destination.managedProductionRoles;
  const candidate=structuredClone(pins.destination.serviceLogins);
  const roles=stagingRoles(original,candidate);
  for (const role of ['jobs','privacy','runtime']) {
    assert.equal(servicePin(role).user,'pscale_api_'+roles['lythaus_'+role].roleId+'.'+transition.destination.branchId);
  }
  assert.deepEqual(pins.destination.authAcceptanceCoordinator,{
    connectorId:null,managedRoleId:receipt.roleId,classAclSha256:receipt.roles.coordinator.projected,
    forecastGraphSha256:receipt.roles.coordinator.separateMembershipForecast,
  });
  assert.equal(servicePin('coordinator').user,'pscale_api_'+receipt.roleId+'.'+transition.destination.branchId);
  assert.throws(()=>stagingRoles({...original,lythaus_jobs:roles.lythaus_admin},candidate),/unbound_service_login_drift/);
  candidate.lythaus_jobs.roleId=roles.lythaus_admin.roleId;
  assert.throws(()=>stagingRoles(original,candidate),/unbound_service_login_drift/);
});
