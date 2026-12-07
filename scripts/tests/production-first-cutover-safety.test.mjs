import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as cutover from '../ci/production-database-cutover.mjs';

const manifest = JSON.parse(readFileSync(new URL('../../infrastructure/cloudflare/native-hyperdrive-production.json', import.meta.url)));
const origin = {scheme:'postgres',host:'old.fixture.invalid',port:5432,database:'postgres'};
const source = {...cutover.transition.rollback, originSha256:createHash('sha256').update(JSON.stringify(origin)).digest('hex')};
const live = 'aaaaaaaa-1111-4111-8111-111111111111';
const minority = 'bbbbbbbb-1111-4111-8111-111111111111';
const prior = 'cccccccc-1111-4111-8111-111111111111';
const sha = 'a'.repeat(40), created = '2026-11-29T00:00:00Z';

function setup(drift) {
  const items = (id,percentage) => ({version_id:id,percentage,source_sha:sha,created_on:created});
  const snapshot = component => component === 'coordinator' && drift === 'deferred'
    ? {deployment:{status:'NOT_INSPECTED_OWNER_TEST'},versions:{status:'NOT_INSPECTED_OWNER_TEST'}}
    : {deployment:{versions:[items(prior,100)]}};
  const fetchImpl = async (url, options) => {
    assert.equal(options.method,'GET');
    const parts = new URL(url).pathname.split('/');
    let body;
    if (parts.at(-1) === 'routes') body = [
      {pattern:'admin.lythaus.co/api/admin/*',script:drift === 'route' ? 'other-worker' : 'lythaus-admin-api-development'},
      ...(drift === 'deferred' ? [] : [{pattern:'admin.lythaus.co/api/admin/production-auth-acceptance/*',script:'lythaus-auth-acceptance-coordinator-development'}]),
      ...(drift === 'shadow' ? [{pattern:'admin.lythaus.co/api/admin/moderation/*',script:'other-worker'}] : [])];
    else if (drift === 'deferred' && parts.at(-2) === 'lythaus-auth-acceptance-coordinator-development' && parts.at(-1) === 'deployments') {
      return new Response(null,{status:404});
    }
    else if (parts.at(-1) === 'deployments') body = {deployments:[{versions:[items(live,99),items(minority,1)]}]};
    else if (parts.at(-2) === 'versions') {
      const worker = parts.at(-3), id = parts.at(-1);
      const bindings = manifest.bindings.filter(entry => entry.worker === worker).map(entry => ({type:'hyperdrive',name:entry.binding,
        id:drift?.version === id && drift.worker === worker && drift.binding === entry.binding ? 'f'.repeat(32) : entry.hyperdriveId}));
      body = {id,metadata:{created_on:created,tag:sha},resources:{bindings}};
    } else if (parts.at(-2) === 'configs') {
      const role = manifest.bindings.find(entry=>entry.hyperdriveId === parts.at(-1)).expectedRoleKey;
      body = {id:parts.at(-1),origin:{...origin,host:drift === 'origin' ? 'other.fixture.invalid' : origin.host,user:role+'.'+source.branchId},
        caching:{disabled:true},mtls:{sslmode:'verify-full',ca_certificate_id:'fixture'}};
    } else throw Error('unexpected request');
    return Response.json({success:true,result:body});
  };
  return {manifest,source,token:'fixture',fetchImpl,snapshot};
}

test('ordinary rollback permits same-source predecessors and blocks both mixed serving and wrong rollback bindings', async () => {
  await cutover.verifyAutomaticSourceRollback(setup());
  await cutover.verifyAutomaticSourceRollback(setup('deferred'));
  for (const row of manifest.bindings) {
    for (const version of [minority, prior]) {
      await assert.rejects(cutover.verifyAutomaticSourceRollback(setup({version,worker:row.worker,binding:row.binding})), /rollback/);
    }
  }
  for (const drift of ['origin','route','shadow']) await assert.rejects(cutover.verifyAutomaticSourceRollback(setup(drift)), /rollback/);
});

test('the existing production hostname cannot activate the control-only isolated Worker', () => {
  assert.doesNotThrow(()=>cutover.requireOrdinaryReleaseTarget(cutover.transition.rollback));
  assert.throws(()=>cutover.requireOrdinaryReleaseTarget(cutover.transition.destination), /cutover executor/);
});

test('the rollback CLI cannot authorize a source repoint without a snapshot and provider evidence', () => {
  const result = spawnSync(process.execPath,['scripts/ci/verify-cloudflare-hyperdrive-targets.mjs','--rollback-database'],
    {env:{...process.env,RUNNER_TEMP:'missing-synthetic-snapshot',CLOUDFLARE_API_TOKEN:''},encoding:'utf8'});
  assert.notEqual(result.status,0);
  assert.equal(result.stdout,'');
});

test('production and owner activation workflows enforce the authority checks before each restore', () => {
  const read = file => readFileSync(new URL('../../.github/workflows/' + file,import.meta.url),'utf8').replaceAll('\r\n','\n');
  const release = read('production-release.yml'), workers = read('native-workers-deploy.yml'), owner = read('native-workers-owner-testing-activate.yml');
  assert.match(release,/inputs\.release_mode != 'app_only'\n\s+run: node scripts\/ci\/verify-cloudflare-hyperdrive-targets\.mjs --ordinary-release-target/);
  assert.ok(workers.indexOf('--ordinary-release-target') >= 0 && workers.indexOf('--ordinary-release-target') < workers.indexOf('wrangler@'));
  assert.match(release,/component_changed coordinator; then rollback_args\+=\(--restore-coordinator-route\); fi/);
  assert.match(workers,/COORDINATOR_ROUTE_TRIGGER_ATTEMPTED:-false.*rollback_args\+=\(--restore-coordinator-route\)/);
  assert.equal(owner.split('--rollback-database --approval-handoff').length - 1,2);
  assert.match(owner,/--approval-handoff \|\| block_rollback_without_verified_live_state[\s\S]+?versions deploy \$coordinator_specs/);
});
