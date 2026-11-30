import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { after, mock, test } from 'node:test';
import { DRIVE, RECORDED_WORKER, RECORDED_WORKER_ID, ROUTED_BINDING_ID,
  ROUTED_CHILD_ID, ROUTED_PARENT_ID, ROUTED_REPAIR_ID, SCRIPT } from '../ci/new-core-isolated-cloudflare.mjs';
import { TARGET } from '../ci/lythaus-new-core-isolation-review.mjs';
import { REPAIR_PINS } from '../ci/new-core-isolated-repair-pins.mjs';
import { managedAdminPin } from '../ci/isolated-managed-admin-role.mjs';

const parentId = '260d15e3-dd61-47db-bbf4-5dd3839141a5';
const candidateId = 'aadb1c18-b40b-4b02-b9ad-b12345678901';
const deploymentId = '9a2ebdb2-33e2-4c8c-8315-010140aeb6c0';
const controlSha = 'd'.repeat(40);
const runId = '123';
const managedAdmin = managedAdminPin({id:'fixture00001',name:'lythaus-isolated-admin',base_username:'pscale_api_fixture00001',
  username:'pscale_api_fixture00001.' + TARGET.branch,database_name:'postgres',branch:{id:TARGET.branch,name:'main'},ready:true,default:false,
  expired:false,with_replication:false,ttl:0,expires_at:null,deleted_at:null,disabled_at:null,dropped_at:null,drop_failed:null,inherited_roles:[]},'fixture00001');
const restartAt = '2026-11-29T01:10:03.077Z';
const switchReceipt = restartAt + ' 2026-11-29T01:15:02.000Z 1cfbb442-5a21-43c8-a9ae-80afc3ee154a';
const worker = Buffer.alloc(648761, 'w');
const parentModule = Buffer.alloc(REPAIR_PINS.workerBytes, 'p');
const headers = await readFile(new URL('../../apps/control-panel/public/_headers', import.meta.url));
const origin = {scheme:'postgres', host:'example.invalid', port:5432, database:'postgres'};
const realHash = crypto.createHash.bind(crypto);
const hash = bytes => realHash('sha256').update(bytes).digest('hex');
const fixtureDigests = new Map([
  [hash(worker), 'd2b52cde8e65b21ee54ecd69f178dbfaeba23dd48588cecc10f0fe51d8baf044'],
  [hash(parentModule), REPAIR_PINS.workerSha],
  [hash(JSON.stringify(origin)), TARGET.origin],
]);
mock.method(crypto, 'createHash', (...args) => {
  const hasher = realHash(...args);
  const digest = hasher.digest.bind(hasher);
  hasher.digest = encoding => {
    const value = digest(encoding);
    return fixtureDigests.get(value) ?? value;
  };
  return hasher;
});
syncBuiltinESMExports();
after(() => { mock.restoreAll(); syncBuiltinESMExports(); });
const { stageIsolatedEnrollmentWitness, verifyIsolatedEnrollmentWitness } = await import('../ci/isolated-enrollment-stage.mjs');

function provider() {
  const versionPath = RECORDED_WORKER + '/versions';
  const ids = [ROUTED_PARENT_ID, ROUTED_CHILD_ID, ROUTED_REPAIR_ID, ROUTED_BINDING_ID, parentId];
  const parent = {id:parentId, number:5, main_module:'isolated-entry.js', urls:[],
    annotations:{'workers/tag':REPAIR_PINS.sourceSha,
      'workers/message':'lythaus-isolated f0a8c80e-b953-45ea-95f2-989d2b54baf8 ' + ROUTED_BINDING_ID},
    modules:[{name:'new-core-test-worker.js', content_type:'application/javascript+module', content_base64:parentModule.toString('base64')},
      {name:'isolated-entry.js', content_type:'application/javascript+module',
        content_base64:Buffer.from("export { default } from './new-core-test-worker.js';\n").toString('base64')},
      {name:'_headers', content_type:'text/plain', content_base64:Buffer.from(headers.toString().replaceAll('\r\n', '\n')).toString('base64')}],
    bindings:[{name:'ACCESS_SUBJECT_HMAC_KEY', type:'secret_text'},{name:'DB_ADMIN_FRESH', type:'hyperdrive', id:TARGET.hyperdrive}]};
  const state = {posts:0, loseAck:false, ids, parent, restartAt, serving:parentId, candidate:null};
  async function fetchImpl(url, {method, body}) {
    const path = url.slice('https://api.cloudflare.com/client/v4'.length);
    let result;
    if (method === 'POST') {
      assert.equal(path, versionPath + '?deploy=false');
      state.posts++;
      const upload = JSON.parse(body);
      const key = upload.bindings.find(binding => binding.name === 'ACCESS_SUBJECT_HMAC_KEY');
      assert.deepEqual(key, {name:'ACCESS_SUBJECT_HMAC_KEY', type:'inherit', version_id:parentId});
      assert.deepEqual(upload.bindings.map(binding => binding.name).sort(),
        ['ACCESS_SUBJECT_HMAC_KEY','CORS_ALLOWED_ORIGINS','DB_ADMIN_FRESH','EXPECTED_HOSTNAMES','WORKER_VERSION']);
      assert.equal(upload.bindings.find(binding => binding.name === 'EXPECTED_HOSTNAMES').text, TARGET.hostname);
      assert.equal(upload.bindings.find(binding => binding.name === 'DB_ADMIN_FRESH').id, TARGET.hyperdrive);
      assert.equal(upload.assets, undefined);
      state.candidate = {...upload, id:candidateId, number:6, urls:[], bindings:upload.bindings.map(binding =>
        binding.type === 'inherit' ? {type:'secret_text', name:binding.name} : binding)};
      ids.push(candidateId);
      if (state.loseAck) throw new Error('fixture acknowledgement unavailable');
      result = {id:candidateId};
    } else {
      assert.equal(method, 'GET');
      if (path === RECORDED_WORKER) result = {id:RECORDED_WORKER_ID, name:TARGET.worker, logpush:false,
        subdomain:{enabled:false, previews_enabled:false}, tail_consumers:[], references:{domains:[]},
        observability:{enabled:false, logs:{enabled:false}}};
      else if (path === SCRIPT + '/script-settings') result = {logpush:false};
      else if (path === DRIVE) result = {id:TARGET.hyperdrive, restarted_on:state.restartAt, origin:{...origin, user:managedAdmin.username + '.' + TARGET.branch},
        mtls:{sslmode:'verify-full', ca_certificate_id:'fixture'}, caching:{disabled:true}};
      else if (path === versionPath + '?per_page=100&page=1') result = ids.map(id => ({id}));
      else if (path === versionPath + '/' + parentId + '?include=modules') result = parent;
      else if (path === versionPath + '/' + candidateId + '?include=modules') result = state.candidate;
      else if (path === SCRIPT + '/deployments') result = [{id:deploymentId, versions:[{version_id:state.serving, percentage:100}]}];
      else assert.fail('unexpected provider path');
    }
    return Response.json({success:true, result});
  }
  const options = {token:'local-test', controlSha, runId, switchReceipt, managedAdmin, fetchImpl};
  return {state, stage:(beforeWrite = async () => {}) => stageIsolatedEnrollmentWitness({...options, worker, beforeWrite}),
    verify:receipt => verifyIsolatedEnrollmentWitness({...options, receipt})};
}

test('one nonserving module inherits the existing key and verifies with independent GETs', async () => {
  const {state, stage, verify} = provider();
  let reviews = 0;
  const receipt = await stage(async () => { reviews++; });
  assert.equal(reviews, 1);
  assert.equal(receipt.parentVersionId, parentId);
  assert.equal(receipt.versionId, candidateId);
  assert.equal(receipt.restartAt, restartAt);
  assert.deepEqual(await verify(receipt), receipt);
  await assert.rejects(stage, /inventory_reconcile/);
  await assert.rejects(() => verify({...receipt, runId:'456'}), /receipt_identity/);
  assert.equal(state.posts, 1);
});

test('no upload after failed approval, changed inventory, or a serving deployment switch', async () => {
  const denied = provider();
  await assert.rejects(() => denied.stage(async () => { throw new Error('approval_denied'); }), /approval_denied/);
  assert.equal(denied.state.posts, 0);
  const changed = provider();
  await assert.rejects(() => changed.stage(async () => { changed.state.ids.push(candidateId); }), /inventory_reconcile/);
  assert.equal(changed.state.posts, 0);
  const switched = provider();
  switched.state.serving = candidateId;
  await assert.rejects(switched.stage, /deployment_changed/);
  assert.equal(switched.state.posts, 0);
  const restarted = provider();
  await assert.rejects(() => restarted.stage(async () => { restarted.state.restartAt = '2026-11-29T02:00:00Z'; }),
    /pool_restart_changed/);
  assert.equal(restarted.state.posts, 0);
});

test('lost upload acknowledgment prevents replay and requires reconciliation', async () => {
  const {state, stage} = provider();
  state.loseAck = true;
  await assert.rejects(stage, /stage_version_response_unavailable/);
  await assert.rejects(stage, /inventory_reconcile/);
  assert.equal(state.posts, 1);
});

test('readback rejects altered bytes, extra bindings, exposed previews and wrong serving version', async () => {
  const {state, stage, verify} = provider();
  const receipt = await stage();
  const clean = structuredClone(state.candidate);
  for (const mutate of [c => { c.modules[0].content_base64 = ''; },
    c => { c.bindings.push({type:'service', name:'UNAPPROVED'}); },
    c => { c.urls.push('https://fixture.invalid'); },
    c => { c.annotations['workers/tag'] = controlSha; }]) {
    state.candidate = structuredClone(clean);
    mutate(state.candidate);
    await assert.rejects(() => verify(receipt), /candidate_readback/);
  }
  state.candidate = clean;
  state.serving = candidateId;
  await assert.rejects(() => verify(receipt), /deployment_changed/);
  assert.equal(state.posts, 1);
});
