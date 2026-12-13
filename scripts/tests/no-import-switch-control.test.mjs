import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { transition, verifyAutomaticSourceRollback } from '../ci/production-database-cutover.mjs';
import { parseProductionDeploymentState } from '../ci/resolve-production-version-state.mjs';
import { coordinatorRole, destinationConnectors, destinationRole } from '../ci/prepare-no-import-worker-set.mjs';

// Disposable control double only. There is no production adapter or dispatch entry point.
const readConfig = path => JSON.parse(readFileSync(new URL('../../' + path, import.meta.url), 'utf8')
  .replace(/^\s*\/\/.*$/gm, '').replace(/,\s*([}\]])/g, '$1'));
const manifest = readConfig('infrastructure/cloudflare/native-hyperdrive-production.json');
const workers = Object.keys(transition.rollback.servingVersionsAtInspection);
const [publicApi, admin, jobs, coordinator] = workers;
const origin = {scheme:'postgres', host:'source.fixture.invalid', port:5432, database:'postgres'};
const source = {...transition.rollback, originSha256:createHash('sha256').update(JSON.stringify(origin)).digest('hex')};
const syntheticConnectors = {lythaus_runtime:'a'.repeat(32), lythaus_jobs:'b'.repeat(32), lythaus_privacy:'c'.repeat(32),
  [coordinatorRole]:'e'.repeat(32)};
const destination = Object.fromEntries(Object.entries(destinationConnectors(transition.destination))
  .map(([role, id]) => [role, id ?? syntheticConnectors[role]]));
const sourceIds = source.servingVersionsAtInspection;
const destinationIds = Object.fromEntries(workers.map((worker, index) => [worker, '00000000-0000-4000-8000-00000000000' + index]));
const sourceTag = worker => worker === coordinator ? '7f87794ba454f270bda5257b8af76b1f6c4a7013' : '2961ad91f9ad62ff3276f87195b0a7a821b559e1';
const candidateTag = 'd'.repeat(40);
const deployment = id => ({versions:[{version_id:id, percentage:100}]});
const refs = worker => manifest.bindings.filter(row => row.worker === worker);
function expectedBindings(worker, connectors) {
  return refs(worker).map(row => [row.binding, connectors[connectors === destination
    ? destinationRole(worker,row.expectedRoleKey) : row.expectedRoleKey]]).sort();
}

function control(inject = () => {}) {
  const live = new Map(), metadata = new Map(), events = [];
  const routes = [{pattern:'admin.lythaus.co/api/admin/*',script:admin},
    {pattern:'admin.lythaus.co/api/admin/production-auth-acceptance/*',script:coordinator}];
  for (const worker of workers) {
    live.set(worker, deployment(sourceIds[worker]));
    const config = readConfig(refs(worker)[0].configPath);
    assert.equal(config.name, worker);
    assert.deepEqual(config.hyperdrive.map(row => [row.binding,row.id]).sort(), expectedBindings(worker, source.connectors));
    for (const [id, tag, bindings] of [[sourceIds[worker], sourceTag(worker), config.hyperdrive.map(row => [row.binding,row.id])],
      [destinationIds[worker], candidateTag, expectedBindings(worker, destination)]]) {
      metadata.set(id, {id,metadata:{tag,created_on:'2026-12-08T20:03:24Z'},
        resources:{bindings:bindings.map(([name,connector]) => ({type:'hyperdrive',name,id:connector}))}});
    }
  }
  const state = {fence:true, sourceOpen:false, effect:'none', sourceOwnsAcknowledgements:true, live, metadata, routes, events,
    signal(point,worker) { events.push([point,worker]); inject(point,worker,state); },
    deploy(worker, plane) {
      state.signal('attempt-' + plane,worker);
      live.set(worker, deployment((plane === 'source' ? sourceIds : destinationIds)[worker]));
      state.signal('applied-' + plane,worker);
    },
    get(path) {
      const parts = path.split('/');
      if (parts.at(-1) === 'routes') return structuredClone(routes);
      if (parts.at(-1) === 'deployments') return {deployments:[structuredClone(live.get(parts.at(-2)))]};
      if (parts.at(-2) === 'versions') return structuredClone(metadata.get(parts.at(-1)));
      if (parts.at(-2) === 'configs') {
        const id = parts.at(-1), role = manifest.bindings.find(row => row.hyperdriveId === id).expectedRoleKey;
        return {id,origin:{...origin,user:role + '.' + source.branchId},caching:{disabled:true},
          mtls:{sslmode:'verify-full',ca_certificate_id:'fixture'}};
      }
      throw Error('unexpected control request');
    }};
  return state;
}

function verifyFence(state) {
  if (!state.fence || state.effect !== 'none' || state.sourceOwnsAcknowledgements !== true) throw Error('hold writers');
}

function readPlane(state, worker) {
  const current = state.get(worker + '/deployments').deployments[0];
  const versions = current.versions.map(row => state.get(worker + '/versions/' + row.version_id));
  const {serving} = parseProductionDeploymentState(current, versions);
  assert.equal(serving.length, 1);
  assert.equal(serving[0].percentage, 100);
  const {versionId,sourceSha} = serving[0];
  const plane = versionId === sourceIds[worker] ? 'source' : 'destination';
  assert.equal(versionId, (plane === 'source' ? sourceIds : destinationIds)[worker]);
  assert.equal(sourceSha, plane === 'source' ? sourceTag(worker) : candidateTag);
  const version = versions.find(row => row.id === versionId);
  assert.deepEqual(version.resources.bindings.filter(row => row.type === 'hyperdrive').map(row => [row.name,row.id]).sort(),
    expectedBindings(worker,plane === 'source' ? source.connectors : destination));
  return plane;
}

function inventory(state) {
  verifyFence(state);
  return new Map(workers.map(worker => [worker,readPlane(state,worker)]));
}

async function abortBeforeEffects(state) {
  state.signal('reconcile');
  const planes = inventory(state);
  for (const worker of [...workers].reverse()) {
    if (planes.get(worker) === 'source') continue;
    verifyFence(state);
    if (readPlane(state,worker) !== 'destination') throw Error('drift before restoration');
    try { state.deploy(worker,'source'); } catch { /* Independent readback resolves a lost acknowledgement. */ }
    verifyFence(state);
    if (readPlane(state,worker) !== 'source') throw Error('restore unverified');
  }
  state.signal('final-source-readback');
  assert.deepEqual([...inventory(state).values()], workers.map(() => 'source'));
  assert.deepEqual(state.get('routes'), [{pattern:'admin.lythaus.co/api/admin/*',script:admin},
    {pattern:'admin.lythaus.co/api/admin/production-auth-acceptance/*',script:coordinator}]);
  await verifyAutomaticSourceRollback({
    manifest,source,token:'fixture',snapshot:component => ({deployment:deployment(sourceIds[{public:publicApi,admin,jobs,coordinator}[component]])}),
    fetchImpl:async (url,options) => {
      assert.equal(options.method,'GET');
      return Response.json({success:true,result:state.get(new URL(url).pathname)});
    },
  });
  state.signal('verified-all-six-source');
  verifyFence(state);
  state.signal('reopen-source');
  state.sourceOpen = true;
  state.fence = false;
  return 'SOURCE_REOPENED';
}

async function rehearse(state) {
  try {
    assert.deepEqual([...inventory(state).values()], workers.map(() => 'source'));
  } catch { return 'HOLD'; }
  try {
    for (const worker of workers) {
      verifyFence(state);
      state.deploy(worker,'destination');
      verifyFence(state);
      assert.equal(readPlane(state,worker), 'destination');
    }
    assert.deepEqual([...inventory(state).values()], workers.map(() => 'destination'));
    return 'DESTINATION_VERIFIED_FENCED';
  } catch {
    try { return await abortBeforeEffects(state); }
    catch { return 'HOLD'; }
  }
}

test('switches four declared Workers and verifies all six references with admissions still fenced', async () => {
  assert.equal(workers.length,4);
  assert.equal(manifest.bindings.length,6);
  assert.deepEqual(workers, ['lythaus-public-api-development','lythaus-admin-api-development','lythaus-jobs-development',
    'lythaus-auth-acceptance-coordinator-development']);
  const s = control();
  assert.equal(await rehearse(s),'DESTINATION_VERIFIED_FENCED');
  assert.equal(new Set(workers.flatMap(worker=>expectedBindings(worker,destination).map(([,id])=>id))).size,5);
  assert.notEqual(expectedBindings(coordinator,destination)[0][1],destination.lythaus_admin);
  assert.equal(s.fence,true);
  assert.equal(s.sourceOpen,false);
  assert.equal(s.events.filter(([event]) => event === 'attempt-destination').length,4);
  assert.equal(s.events.some(([event]) => event === 'reopen-source'),false);
});

test('a coordinator serving the human Admin pool holds all writers for reconciliation', async () => {
  const s=control((event,worker,state)=>{
    if(event==='applied-destination' && worker===coordinator)
      state.metadata.get(destinationIds[coordinator]).resources.bindings[0].id=destination.lythaus_admin;
  });
  assert.equal(await rehearse(s),'HOLD');
  assert.equal(s.fence,true);
  assert.equal(s.sourceOpen,false);
  assert.equal(s.events.some(([event])=>event==='attempt-source'),false);
});

for (const worker of workers) {
  for (const point of ['attempt-destination','applied-destination']) {
    test(worker + ' rejected write or lost acknowledgement at ' + point + ' reconciles before restoration', async () => {
      const s = control((event,w) => { if (event === point && w === worker) throw Error('injected interruption'); });
      assert.equal(await rehearse(s),'SOURCE_REOPENED');
      const attempts = s.events.filter(([event]) => event === 'attempt-destination').map(([,w]) => w);
      assert.deepEqual(attempts,workers.slice(0,workers.indexOf(worker) + 1));
      const applied = s.events.filter(([event]) => event === 'applied-destination').map(([,w]) => w);
      assert.deepEqual(s.events.filter(([event]) => event === 'attempt-source').map(([,w]) => w),applied.reverse());
      assert.deepEqual(s.events.slice(-2).map(([event]) => event),['verified-all-six-source','reopen-source']);
      assert.equal(s.sourceOpen,true);
      assert.deepEqual(workers.map(w => readPlane(s,w)), workers.map(() => 'source'));
    });
  }
  for (const fault of ['accepted','uncertain','fence-lost','source-acknowledgements-unknown']) {
    test(worker + ' interrupted after ' + fault + ' keeps writers stopped without repointing', async () => {
      const s = control((event,w,state) => {
        if (event !== 'applied-destination' || w !== worker) return;
        if (fault === 'fence-lost') state.fence = false;
        else if (fault === 'source-acknowledgements-unknown') state.sourceOwnsAcknowledgements = false;
        else state.effect = fault;
        throw Error('acknowledgement lost');
      });
      assert.equal(await rehearse(s),'HOLD');
      assert.equal(s.sourceOpen,false);
      assert.equal(s.events.some(([event]) => ['attempt-source','reopen-source'].includes(event)),false);
    });
  }
}

for (const fault of ['mixed-serving','missing-coordinator-binding','shadow-route','route-removed','read-unavailable',
  'restore-before-apply','restore-after-apply','during-restore-effect','late-fence-loss','late-effect-uncertain']) {
  test('abort handles ' + fault, async () => {
    const s = control((event,w,state) => {
      if (event === 'applied-destination' && w === coordinator) throw Error('coordinator acknowledgement lost');
      if (event === 'reconcile' && fault === 'mixed-serving') {
        state.live.set(admin,{versions:[{version_id:sourceIds[admin],percentage:1},{version_id:destinationIds[admin],percentage:99}]});
      }
      if (w === jobs && ((event === 'attempt-source' && fault === 'restore-before-apply') ||
          (event === 'applied-source' && fault === 'restore-after-apply'))) throw Error('restore interrupted');
      if (event === 'applied-source' && w === coordinator && fault === 'during-restore-effect') state.effect = 'uncertain';
      if (event === 'final-source-readback') {
        if (fault === 'missing-coordinator-binding') state.metadata.get(sourceIds[coordinator]).resources.bindings = [];
        if (fault === 'shadow-route') state.routes.push({pattern:'admin.lythaus.co/api/admin/moderation/*',script:'other'});
        if (fault === 'route-removed') state.routes.pop();
        if (fault === 'read-unavailable') state.get = () => { throw Error('read unavailable'); };
      }
      if (event === 'verified-all-six-source') {
        if (fault === 'late-fence-loss') state.fence = false;
        if (fault === 'late-effect-uncertain') state.effect = 'uncertain';
      }
    });
    const recovered = fault === 'restore-after-apply';
    assert.equal(await rehearse(s),recovered ? 'SOURCE_REOPENED' : 'HOLD');
    assert.equal(s.events.some(([event]) => event === 'reopen-source'),recovered);
    assert.equal(s.sourceOpen,recovered);
    assert.ok(s.events.filter(([event,w]) => event === 'attempt-source' && w === jobs).length <= 1);
    if (fault === 'mixed-serving') assert.equal(s.events.some(([event]) => event === 'attempt-source'),false);
    if (fault === 'during-restore-effect') assert.deepEqual(s.events.filter(([event]) => event === 'attempt-source').map(([,w]) => w),[coordinator]);
  });
}
