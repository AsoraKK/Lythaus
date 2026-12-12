import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { transition } from '../ci/production-database-cutover.mjs';
import { checkExistingHostRecoveryTransition, prepareNoImportWorkerSet } from '../ci/prepare-no-import-worker-set.mjs';

const missing = ['lythaus_jobs','lythaus_privacy','lythaus_runtime','lythaus_auth_acceptance'];
function completeFixture() {
  const plan = structuredClone(transition);
  missing.slice(0,3).forEach((role,index) => {plan.destination.connectors[role] = String(index + 1).repeat(32);});
  plan.destination.authAcceptanceCoordinator={connectorId:'5'.repeat(32),managedRoleId:'c00000000001',
    classAclSha256:'a'.repeat(64),forecastGraphSha256:'b'.repeat(64)};
  return plan;
}

test('the five known destinations leave the coordinator unassigned and the full release withheld', () => {
  const packet = prepareNoImportWorkerSet();
  assert.deepEqual(packet.missingRoles,['lythaus_auth_acceptance']);
  assert.equal(packet.status,'WAITING_FOR_CONNECTOR_IDS');
  assert.equal(packet.candidateManifest,null);
  assert.equal(packet.workers.length,4);
  assert.ok(packet.workers.every(w=>w.candidateConfigSha256===null));
  const edits = packet.workers.flatMap(w=>w.changes);
  assert.equal(edits.length,6);
  const pending = edits.filter(row=>row.to===null);
  assert.equal(pending.length,1);
  assert.equal(pending[0].binding,'DB_ADMIN_FRESH');
  assert.equal(pending[0].role,'lythaus_auth_acceptance');
  for (const row of edits.filter(e=>e.to!==null)) {
    assert.equal(row.to,transition.destination.connectors[row.role]);
    assert.ok(!Object.values(transition.rollback.connectors).includes(row.to));
    assert.notEqual(row.to,transition.destination.isolatedAdminConnector);
  }
  assert.equal(edits.filter(row=>row.to===transition.destination.connectors.lythaus_admin).length,1);
});

test('withholds the entire candidate set while even one service has no reviewed connector', () => {
  for (const role of missing) {
    const plan = completeFixture();
    if (role === 'lythaus_auth_acceptance') plan.destination.authAcceptanceCoordinator.connectorId=null;
    else plan.destination.connectors[role] = null;
    const packet = prepareNoImportWorkerSet(plan);
    assert.deepEqual(packet.missingRoles,[role]);
    assert.equal(packet.status,'WAITING_FOR_CONNECTOR_IDS');
    assert.equal(packet.candidateManifest,null);
    assert.equal(packet.workers.length,4);
    assert.equal(packet.workers.flatMap(w => w.changes).length,6);
    assert.ok(packet.workers.every(w => w.candidateConfigSha256 === null));
  }
});

test('reconstructs and reverses the six edits from the four exact serving configs without changing other fields', () => {
  const plan = completeFixture();
  const packet = prepareNoImportWorkerSet(plan);
  assert.equal(packet.status,'BINDING_SET_PREPARED');
  assert.deepEqual(packet.missingRoles,[]);
  const uses = [];
  const configs = new Map();
  for (const w of packet.workers) {
    const source = JSON.parse(execFileSync('git',['show',w.sourceSha + ':' + w.path]));
    const candidate = structuredClone(source);
    for (const edit of w.changes) {
      const match = /^\/hyperdrive\/(\d+)\/id$/.exec(edit.configPointer);
      const binding = candidate.hyperdrive[Number(match[1])];
      assert.equal(binding.binding,edit.binding);
      assert.equal(binding.id,edit.from);
      assert.equal(edit.to,edit.role === 'lythaus_auth_acceptance' ? plan.destination.authAcceptanceCoordinator.connectorId : plan.destination.connectors[edit.role]);
      binding.id = edit.to;
      uses.push(edit.role);
    }
    assert.equal(createHash('sha256').update(JSON.stringify(candidate)).digest('hex'),w.candidateConfigSha256);
    configs.set(w.path,structuredClone(candidate));
    for (const edit of w.changes) candidate.hyperdrive.find(b => b.binding === edit.binding).id = edit.from;
    assert.deepEqual(candidate,source);
  }
  assert.deepEqual(uses.sort(),['lythaus_admin','lythaus_auth_acceptance','lythaus_jobs','lythaus_privacy','lythaus_privacy','lythaus_runtime']);
  const manifest = packet.candidateManifest;
  assert.equal(manifest.bindings.find(row=>row.worker.includes('coordinator')).expectedRoleKey,'lythaus_auth_acceptance');
  assert.doesNotThrow(() => checkExistingHostRecoveryTransition(manifest,configs,plan));
  const old = {...manifest,planetScaleDatabase:'lythaus-core'};
  assert.throws(() => checkExistingHostRecoveryTransition(old,configs,plan),/destination_manifest/);
  const wrong = structuredClone(manifest);
  wrong.bindings.find(row => row.worker.includes('coordinator')).hyperdriveId = plan.rollback.connectors.lythaus_admin;
  assert.throws(() => checkExistingHostRecoveryTransition(wrong,configs,plan),/destination_manifest/);
  const extra = new Map(configs).set('other/config.json',{hyperdrive:[{binding:'DB'}]});
  assert.throws(() => checkExistingHostRecoveryTransition(manifest,extra,plan),/unmapped_consumer/);
  const override = new Map(configs).set('other/config.json',{env:{shadow:{hyperdrive:[{binding:'DB'}]}}});
  assert.throws(() => checkExistingHostRecoveryTransition(manifest,override,plan),/database_override/);
  const coord = packet.workers.find(row => row.worker.includes('coordinator'));
  assert.equal(coord.schemaExpectation.relations,97);
  assert.ok(packet.workers.filter(row => row !== coord).every(row => row.schemaExpectation.relations === 103));
  configs.get(coord.path).vars.EXPECTED_DATABASE_SCHEMA_VERSION = '0021_media_quarantine_cleanup.sql';
  assert.throws(() => checkExistingHostRecoveryTransition(manifest,configs,plan),/destination_config/);
});

test('rejects a substituted Admin, source or isolated connector, shared roles and a changed source version', () => {
  for (const mutate of [
    p => {p.destination.authAcceptanceCoordinator.connectorId=p.destination.connectors.lythaus_admin;},
    p => {p.destination.authAcceptanceCoordinator.managedRoleId=p.destination.managedProductionRoles.lythaus_admin.roleId;},
    p => {delete p.destination.authAcceptanceCoordinator.forecastGraphSha256;},
    p => {p.destination.authAcceptanceCoordinator.classAclSha256=null;},
    p => {p.destination.connectors.lythaus_admin = '4'.repeat(32);},
    p => {p.destination.connectors.lythaus_jobs = p.rollback.connectors.lythaus_runtime;},
    p => {p.destination.connectors.lythaus_jobs = p.destination.isolatedAdminConnector;},
    p => {p.destination.connectors.lythaus_jobs = p.destination.connectors.lythaus_runtime;},
    p => {p.rollback.servingVersionsAtInspection['lythaus-jobs-development'] = 'wrong';},
    p => {p.destination.branchId = p.rollback.branchId;},
  ]) {
    const plan = completeFixture(); mutate(plan);
    assert.throws(() => prepareNoImportWorkerSet(plan),/worker_set_/);
  }
});
