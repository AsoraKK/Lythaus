import YAML from 'yaml';
import { build } from 'esbuild';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { expectedOrigin } from '../ci/new-core-admin-hyperdrive-inventory.mjs';
import { capacityLogins } from '../ci/new-core-physical-capacity-budget.mjs';
import { assertClean, checkConfig, checkManifest, stagingConfigs, verifyResolvedVersions, verifyVersions } from '../ci/new-core-release-guard.mjs';

const worker = 'lythaus-public-api-development';
const coordinator = 'lythaus-auth-acceptance-coordinator-development';
const admin = 'lythaus-admin-api-development';
const env = { CLOUDFLARE_ACCOUNT_ID: 'e5b7ae46e04698f507b7e4b3d4ef1af0', CLOUDFLARE_API_TOKEN: 'fixture' };
const version = '00000000-0000-0000-0000-000000000001';
const good = { name: 'DB_APP_FRESH', type: 'hyperdrive', id: 'ef74d89767024f0db38d0e8f2d0f4fcf' };
const old = { ...good, id: '3e59f07db51345aa896333ca861d1adf' };
const jobs = 'lythaus-jobs-development';
const secretBindings = name => [
  'DATABASE_READINESS_TOKEN', 'CLOUDFLARE_ACCOUNT_ID',
  ...({
    [worker]: ['AUTH_PASSWORD_PEPPER_V1', 'PII_ENCRYPTION_KEY_V1', 'PII_HMAC_KEY_V1', 'TURNSTILE_SECRET_KEY',
      'JWT_KEY_ID', 'JWT_PUBLIC_JWKS', 'JWT_PRIVATE_KEY', 'TRANSACTIONAL_EMAIL_ENCRYPTION_KEY_V1'],
    [admin]: ['ACCESS_SUBJECT_HMAC_KEY', 'PII_ENCRYPTION_KEY_V1'],
    [jobs]: ['TRANSACTIONAL_EMAIL_ENCRYPTION_KEY_V1'],
    [coordinator]: ['AUTH_ACCEPTANCE_STATE_ENCRYPTION_KEY_V1', 'AUTH_ACCEPTANCE_EMAIL_BASE',
      'AUTH_ACCEPTANCE_SECONDARY_EMAIL_BASE'],
  })[name],
].map(key => ({ name: key, type: 'secret_text' }));
const reply = (bindings, id = version) => async () => ({
  ok: true, json: async () => ({ success: true, result: { id, resources: { bindings } } }),
});

test('all four serving bundles exclude retired database and recovery targets', async () => {
  const configs = stagingConfigs();
  assert.equal(configs.length, 4);
  for (const config of configs) {
    const directory = 'apps/' + config.name.replace(/-development$/, '');
    const result = await build({
      entryPoints: [directory + '/' + config.main], bundle: true, write: false,
      platform: 'node', format: 'esm', target: 'es2022', external: ['cloudflare:*'],
    });
    assert.ok(result.outputFiles.length > 0);
    for (const file of result.outputFiles) assertClean(file.text);
  }
});

test('destination identity includes only the six exact reviewed views and approved migration base', () => {
  for (const { vars } of stagingConfigs()) {
    assert.equal(vars.EXPECTED_DATABASE_RELATION_COUNT, '109');
    assert.equal(vars.EXPECTED_DATABASE_SCHEMA_FINGERPRINT, '4f715ee14f3335a1da14993fc1facdff0f63216e7900e0c37ecdee09a91f3607');
  }
  for (const [from,to] of [['acceptance_accounts','acceptance_changed'],
    ['REPLACE_WITH_POST_0021_RELATION_COUNT','103']]) {
    assert.throws(() => stagingConfigs(path => readFileSync(path,'utf8').replaceAll(from,to)),
      /unreviewed_input|unexpected_staging_identity/);
  }
});

test('offline staging projects all six destination bindings without enabling triggers', () => {
  const configs = stagingConfigs();
  assert.equal(configs.length, 4);
  assert.equal(configs.flatMap(c => c.hyperdrive).length, 6);
  for (const config of configs) {
    assert.deepEqual(config.routes, []);
    assert.deepEqual(config.triggers.crons, []);
    assert.deepEqual(config.queues?.consumers ?? [], []);
    assert.equal(config.workers_dev, false);
    assert.equal(config.preview_urls, false);
    assertClean(JSON.stringify(config));
  }
  for (const change of [{ workers_dev: true }, { preview_urls: true }, { env: { other: {} } },
    { hyperdrive: [] }, { extra: old.id }, { extra: 'DATABASE_URL' }]) {
    assert.throws(() => stagingConfigs(path => {
      const raw = readFileSync(path, 'utf8');
      return path.endsWith('wrangler.jsonc') ? JSON.stringify({ ...JSON.parse(raw), ...change }) : raw;
    }), /unexpected_staging_template|retired_database_target|unsupported_binding/);
  }
});

test('release verification derives the reviewed logins before starting a client and refuses drift', () => {
  const url = new URL('postgresql://' + expectedOrigin.host + ':5432/postgres?sslmode=verify-full');
  url.username = 'lythaus_verifier.xwkb9quljkzd';
  url.password = 'synthetic-private-marker';
  const logins = capacityLogins();
  const roles = {
    lythaus_admin: logins.admin, lythaus_runtime: logins.runtime, lythaus_jobs: logins.jobs,
    lythaus_privacy: logins.privacy, lythaus_auth_acceptance: logins.coordinator,
  };
  const run = patch => spawnSync(process.execPath, [
    '--import', './scripts/ci/new-core-verifier-env.mjs', '-e',
    'require("node:assert/strict").deepEqual(JSON.parse(process.env.PSCALE_ROLE_IDENTIFIERS), ' + JSON.stringify(roles) + ')',
  ], {
    encoding: 'utf8',
    env: { PSCALE_BRANCH_NAME: 'main', PLANETSCALE_SCHEMA_READ_DATABASE_URL: url.toString(), ...patch },
  });
  for (const patch of [{}, { PSCALE_ROLE_IDENTIFIERS: '' }, { PSCALE_ROLE_IDENTIFIERS: JSON.stringify(roles) }]) {
    const result = run(patch);
    assert.equal(result.status, 0);
    assert.equal(result.stdout + result.stderr, '');
  }
  for (const patch of [
    { PSCALE_BRANCH_NAME: 'other' }, { PLANETSCALE_ORGANIZATION: 'wrong' }, { PLANETSCALE_DATABASE: 'other' },
    { PLANETSCALE_SCHEMA_READ_DATABASE_URL: '' },
    { PLANETSCALE_SCHEMA_READ_DATABASE_URL: url.toString().replace('verify-full', 'require') },
    { PLANETSCALE_SCHEMA_READ_DATABASE_URL: url.toString().replace('xwkb9quljkzd', 'wrong') },
    { PSCALE_ROLE_IDENTIFIERS: 'invalid' },
    { PSCALE_ROLE_IDENTIFIERS: JSON.stringify({ ...roles, lythaus_admin: logins.runtime }) },
    { PSCALE_ROLE_IDENTIFIERS: JSON.stringify({ ...roles, lythaus_auth_acceptance: logins.admin }) },
  ]) {
    const result = run(patch);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /new_core_verifier_target_invalid|requires the pinned verifier/);
    assert.doesNotMatch(result.stderr, /synthetic-private-marker|postgresql:\/\//);
  }
});

test('only archived manual workflows and the disposable cluster label retain historical targets', () => {
  const retired = new Set(['deploy-public-waitlist.yml', 'planetscale-cutover-identity-preflight.yml',
    'planetscale-native-restore-check.yml', 'planetscale-schema-verifier-grants.yml', 'planetscale-verifier-stats.yml',
    'product-privilege-grants.yml', 'product-privilege-preflight.yml']);
  for (const name of readdirSync('.github/workflows').filter(file => /\.ya?ml$/.test(file))) {
    const source = readFileSync('.github/workflows/' + name, 'utf8');
    if (retired.has(name)) {
      assert.deepEqual(Object.keys(YAML.parse(source).on), ['workflow_dispatch'], name);
      continue;
    }
    const fixture = "POSTGRES_INITDB_ARGS: '--set=cluster_name=fixture-vqa2g2xc9wsl'";
    assert.doesNotThrow(() => assertClean(name === 'ci.yml' ? source.replace(fixture, '') : source), name);
  }
});

test('protected acceptance and diagnostic jobs reject retired selectors and keep probes gated', () => {
  for (const name of ['native-adr003-acceptance', 'native-budget-acceptance',
    'native-worker-readiness-diagnostic', 'admin-runtime-target-pass-fail', 'production-auth-incident-audit']) {
    const file = '.github/workflows/' + name + '.yml';
    const raw = readFileSync(file, 'utf8');
    const [job, lifecycle] = Object.values(YAML.parse(raw).jobs);
    assert.equal(job.environment, 'production');
    const protectedMain = "github.ref == 'refs/heads/main' && github.ref_protected";
    if (name === 'production-auth-incident-audit') {
      assert.equal(job.if, protectedMain + ' && !inputs.lifecycle_only');
      assert.equal(lifecycle.if, protectedMain + ' && inputs.lifecycle_only');
      assert.equal(lifecycle.environment, 'production');
      assert.equal(lifecycle.steps[0].if, 'inputs.send_probe');
      assert.equal(lifecycle.steps[0].run, 'exit 1');
      assert.deepEqual(JSON.stringify(lifecycle).match(/secrets\.\w+/g), ['secrets.CLOUDFLARE_API_TOKEN']);
      assert.match(lifecycle.steps.at(-1).run, /await lifecycleSubscription\(process.env\)/);
      assert.doesNotMatch(JSON.stringify(lifecycle), /send\/|npm ci|database_url|acceptance_run_id/i);
    } else {
      assert.equal(job.if, protectedMain);
    }
    assert.match(raw, /secrets\.LYTHAUS_NEW_CORE_VERIFIER_DATABASE_URL/);
    assert.throws(() => checkConfig(path => path === file ? 'secrets.PSCALE_ROLE_IDENTIFIERS' : readFileSync(path, 'utf8')),
      new RegExp(name));
    if (name.endsWith('acceptance')) {
      assert.match(raw, /--import \.\/scripts\/ci\/new-core-verifier-env\.mjs scripts\/ci\/verify-planetscale-production-schema/);
      const guard = job.steps.findIndex(step => step.run?.includes('new-core-release-guard.mjs config'));
      assert.ok(guard >= 0 && guard < job.steps.findIndex(step => step.env?.DATABASE_READINESS_TOKEN));
      assert.match(job.steps[guard].run, /test "\$PROBE_URL" = "https:\/\//);
    }
  }
});

test('release inputs contain no retired secrets or substituted connectors', () => {
  assert.throws(() => checkConfig(), /activation_not_authorized/);
  for (const key of ['PLANETSCALE_ADMIN_DATABASE_URL', 'PLANETSCALE_ADMIN_REBIND_DATABASE_URL',
    'PLANETSCALE_SCHEMA_READ_DATABASE_URL', 'PLANETSCALE_DEVELOPMENT_SCHEMA_READ_DATABASE_URL', 'PSCALE_ROLE_IDENTIFIERS']) {
    for (const expression of ['secrets.' + key, "secrets['" + key + "']"]) {
      assert.throws(() => assertClean(expression), /retired_database_secret/);
    }
  }
  assert.throws(() => stagingConfigs(path => readFileSync(path, 'utf8').replace(
    path.endsWith('wrangler.jsonc') ? good.id : 'no-replacement', old.id)), /unexpected_staging_binding/);
});

test('active inputs reject historical identities even when copied from receipts', () => {
  const pins = JSON.parse(readFileSync('infrastructure/cloudflare/new-core-unbound-service-pins.json')).rollback;
  for (const id of [pins.database, pins.databaseId, pins.branchId, pins.originSha256, ...Object.values(pins.connectors),
    'ce4167041c64442a8031cbae9d51f200', 'lythaus-db-app-dev']) {
    assert.throws(() => assertClean(id.toUpperCase()), /retired_database_target/);
  }
  assert.throws(() => checkConfig(path => {
    if (path.endsWith('new-core-serving-bindings.json')) return readFileSync(path, 'utf8');
    return path.startsWith('docs/') || path.includes('unbound-service-pins') ? pins.database : 'lythaus-new-core';
  }), /activation_not_authorized/);
  assert.throws(() => checkConfig(path => path.includes('wrangler') ? pins.database : ''), /wrangler/);
  for (const file of ['scripts/ci/verify-production-recovery-readiness.mjs','scripts/ci/new-core-recovery-reader.mjs']) {
    assert.throws(() => checkConfig(path => path === file ? pins.database : readFileSync(path, 'utf8')), new RegExp(file));
  }
  assert.throws(() => checkConfig(() => { throw new Error('private'); }), /retired_or_unreadable/);
});

test('only exact New-Core bindings on the requested Worker version are allowed', async () => {
  const verify = (read, name = worker) => verifyVersions(name, [version + '@100'], env, read);
  await verify(reply([good, ...secretBindings(worker)]));
  for (const bindings of [[], [old], [good, old], [good, good], [{ ...good, id: 'unknown' }],
    [good, { name: 'DATABASE_URL', type: 'secret_text' }], [good, { name: 'EXTRA', type: 'hyperdrive' }]]) {
    await assert.rejects(verify(reply(bindings)));
  }
  await assert.rejects(verify(reply([good], 'different')), /identity/);
  await assert.rejects(verify(reply([good]), coordinator), /unexpected_database_binding/);
  await assert.rejects(verify(reply([good]), 'unknown-worker'), /unqualified/);
  await assert.rejects(verify(async () => { throw new Error('private'); }), { message: 'version_read_failed' });
  await assert.rejects(verifyVersions(worker, [version + '@100'], {}, reply([good])), /account/);
});

const enrolledName = 'lythaus-admin-api-new-core-test';
function enrolledAdmin(bindings, change = () => {}) {
  const physical = '89391a349e454b3994bd43299c6386ed';
  const parent = '21cb95cb-2240-40c1-b454-121a89184918';
  const key = {name:'ACCESS_SUBJECT_HMAC_KEY',type:'secret_text'};
  const current = {name:enrolledName,id:physical,subdomain:{enabled:false,previews_enabled:false}};
  const anchor = {id:parent,annotations:{'workers/tag':'ca37dfd71a44017267ef385bf6b0c9595fc79adf'},bindings:[key]};
  const candidate = {id:version,bindings:[...structuredClone(bindings),...secretBindings(admin)]};
  change(current,anchor,candidate);
  return async url => {
    if (url.includes('/workers/scripts/')) {
      assert.ok(url.endsWith('/workers/scripts/'+enrolledName+'/versions/'+version));
      return reply([...bindings, ...secretBindings(admin)])();
    }
    const root = 'https://api.cloudflare.com/client/v4/accounts/' + env.CLOUDFLARE_ACCOUNT_ID + '/workers/workers/' + physical;
    const result = new Map([[root,current],[root+'/versions/'+parent,anchor],[root+'/versions/'+version,candidate]]).get(url);
    return {ok:true,json:async()=>({success:true,result})};
  };
}

test('Admin names cannot substitute for the enrolled physical Worker and its accepted parent', async () => {
  const bindings = Object.entries(checkManifest().workers[admin]).map(([name,id])=>({name,id,type:'hyperdrive'}));
  for (const change of [
    worker=>{worker.id='c8cf659212be4915a78ec7f861e8ad81';},
    worker=>{worker.name=admin;},
    (_,anchor,candidate)=>{candidate.bindings[0].id='0'.repeat(32);},
    worker=>{worker.subdomain.previews_enabled=true;},
    (_,anchor)=>{anchor.annotations={};},
    (_,anchor)=>{anchor.bindings=[];},
    (_,anchor,candidate)=>{candidate.id=anchor.id;},
    (_,anchor,candidate)=>{candidate.bindings.pop();},
    (_,anchor,candidate)=>{candidate.bindings.push(...anchor.bindings);},
  ]) await assert.rejects(verifyVersions(admin,[version+'@100'],env,enrolledAdmin(bindings,change)), /admin_/);
});

test('the proposed destination matches all six immutable binding assignments', async () => {
  const { workers, activationAuthorized } = checkManifest();
  assert.equal(activationAuthorized, false);
  assert.equal(Object.keys(workers).length, 4);
  const ids = Object.values(workers).flatMap(Object.values);
  assert.equal(ids.length, 6);
  assert.equal(new Set(ids).size, 5);
  assert.equal(workers[admin].DB_PRIVACY_FRESH, workers['lythaus-jobs-development'].DB_PRIVACY_FRESH);
  assert.notEqual(workers[admin].DB_ADMIN_FRESH, workers[coordinator].DB_ADMIN_FRESH);
  for (const [name, assignments] of Object.entries(workers)) {
    const bindings = Object.entries(assignments).map(([name, id]) => ({ name, id, type: 'hyperdrive' }));
    await verifyVersions(name, [version + '@100'], env, name === admin ? enrolledAdmin(bindings) : reply([...bindings, ...secretBindings(name)]));
    for (const binding of bindings) {
      const incomplete = bindings.filter(item => item !== binding);
      await assert.rejects(verifyVersions(name, [version + '@100'], env, reply(incomplete)), /missing_database_binding/);
      const changed = structuredClone(workers);
      delete changed[name][binding.name];
      assert.throws(() => checkManifest(() => JSON.stringify({ ...checkManifest(), workers: changed })), /unexpected_serving_manifest/);
    }
  }
  await assert.rejects(verifyVersions(coordinator, [version + '@100'], env, reply([
    { name: 'DB_ADMIN_FRESH', type: 'hyperdrive', id: workers[admin].DB_ADMIN_FRESH },
  ])), /unexpected_database_binding/);
});

test('candidate credentials are checked on the requested immutable version even at zero traffic', async () => {
  for (const [name, assignments] of Object.entries(checkManifest().workers)) {
    const db = Object.entries(assignments).map(([binding, id]) => ({ name: binding, id, type: 'hyperdrive' }));
    const credentials = secretBindings(name);
    const check = async list => {
      const read = async url => url.includes('/workers/scripts/')
        ? reply([...db, ...list])() : enrolledAdmin(db)(url);
      return verifyVersions(name, [version + '@0'], env, read);
    };
    await check(credentials);
    for (const key of credentials) {
      const partial = credentials.filter(entry => entry !== key);
      await assert.rejects(check(partial), /missing_worker_credentials/);
      await assert.rejects(check([...partial, { ...key, type: 'plain_text' }]), /invalid_worker_credential_scope/);
      await assert.rejects(check([...credentials, key]), /invalid_worker_credential_scope/);
    }
    const other = [worker, admin, jobs, coordinator].flatMap(secretBindings)
      .filter(item => !credentials.some(entry => entry.name === item.name));
    for (const key of [...other, ...['CLOUDFLARE_API_TOKEN', 'PLANETSCALE_API_TOKEN', 'CLOUDFLARE_EMAIL_LIFECYCLE_READ_TOKEN', 'OWNER_PIN', 'GOOGLE_CLIENT_SECRET']
      .map(key => ({ name: key, type: 'secret_text' }))]) {
      await assert.rejects(check([...credentials, key]), /invalid_worker_credential_scope/);
    }
  }
  await assert.rejects(verifyVersions(worker, [version + '@100'], env, reply([good, ...secretBindings(worker),
    { name: 'EMAIL_PROVIDER_TOKEN', type: 'secret_text' }])), /obsolete_public_mail_credential/);
});

test('resuming verifies candidates and every reused version before any probe', async () => {
  const second = version.slice(0, -1) + '2';
  const candidate = { ...env, OWNER_TESTING_DEPLOYMENT: 'false', OWNER_TESTING_SUBJECT_DIAGNOSTIC: 'false' };
  for (const prefix of ['PUBLIC', 'ADMIN', 'JOBS', 'COORDINATOR']) {
    candidate[prefix + '_WORKER_VERSION_ID'] = version;
    candidate[prefix + '_WORKER_STATUS'] = 'NEW_CANDIDATE';
  }
  candidate.JOBS_WORKER_STATUS = 'REUSED_PRODUCTION';
  candidate.JOBS_REUSED_PRODUCTION_VERSION_IDS_JSON = JSON.stringify([version, second]);
  const calls = [];
  const assignments = checkManifest().workers;
  const db = name => Object.entries(assignments[name]).map(([name, id]) => ({ name, id, type: 'hyperdrive' }));
  const read = async url => {
    const match = url.match(/\/workers\/scripts\/([^/]+)\/versions\/([^/]+)$/);
    if (!match) return enrolledAdmin(db(admin))(url);
    const [, name, id] = match;
    calls.push(name + '/' + id);
    const logical = name === enrolledName ? admin : name;
    return reply([...db(logical), ...secretBindings(logical)], id)();
  };
  await verifyResolvedVersions(candidate, read);
  assert.deepEqual(calls, [worker, enrolledName, jobs, jobs, coordinator].map((name, i) => name + '/' + (i === 3 ? second : version)));
  await assert.rejects(verifyResolvedVersions(candidate, url => url.endsWith(second)
    ? reply(db(jobs), second)() : read(url)), /missing_worker_credentials/);
  for (const raw of ['bad', '[]', JSON.stringify([second]), JSON.stringify([version, version])]) {
    await assert.rejects(verifyResolvedVersions({ ...candidate, JOBS_REUSED_PRODUCTION_VERSION_IDS_JSON: raw }, read),
      { message: 'invalid_reused_versions' });
  }
  const deferred = { ...candidate, COORDINATOR_WORKER_STATUS: 'DEFERRED_OWNER_TEST', COORDINATOR_WORKER_VERSION_ID: '' };
  await assert.rejects(verifyResolvedVersions(deferred, read), /unresolved_worker_status/);
  await assert.rejects(verifyResolvedVersions({ ...candidate, OWNER_TESTING_DEPLOYMENT: 'true' }, read), /unexpected_owner_coordinator/);
  calls.length = 0;
  await verifyResolvedVersions({ ...deferred, OWNER_TESTING_DEPLOYMENT: 'true' }, read);
  assert.equal(calls.some(call => call.startsWith(coordinator)), false);
  const jobsConfig = YAML.parse(readFileSync('.github/workflows/native-workers-deploy.yml', 'utf8')).jobs;
  const steps = Object.values(jobsConfig).flatMap(job => job.steps ?? []);
  const gate = steps.findIndex(step => step.run === 'node scripts/ci/new-core-release-guard.mjs resolved');
  assert.ok(gate > 0);
  assert.match(steps[gate - 1].name, /Resolve changed candidates/);
  assert.match(steps[gate + 1].name, /Stage candidate/);
  assert.equal(steps[gate].if, undefined);
});

test('manifest rejects drift, additional targets, role substitution and activation', () => {
  const manifest = checkManifest();
  const reject = changes => assert.throws(() => checkManifest(() => JSON.stringify({ ...manifest, ...changes })),
    /unexpected_serving_manifest/);
  for (const key of ['accountId', 'databaseId', 'branchId', 'database', 'logicalDatabase']) reject({ [key]: 'changed' });
  reject({ activationAuthorized: true });
  reject({ fallback: old.id });
  reject({ workers: { ...manifest.workers, extra: {} } });
  reject({ workers: { ...manifest.workers, [worker]: { DB_APP_FRESH: old.id } } });
  reject({ workers: { ...manifest.workers, [coordinator]: { DB_ADMIN_FRESH: manifest.workers[admin].DB_ADMIN_FRESH } } });
  const duplicate = '{"activationAuthorized":true,' + JSON.stringify(manifest).slice(1);
  assert.throws(() => checkManifest(() => duplicate), /ambiguous_serving_manifest/);
  assert.throws(() => checkManifest(() => '{invalid'), /ambiguous_serving_manifest/);
});

test('the entire serving set including zero-weight versions must qualify', async () => {
  const second = version.slice(0, -1) + '2';
  await assert.rejects(verifyVersions(worker, [version + '@100', second + '@0'], env,
    url => url.endsWith(second) ? reply([old], second)() : reply([good, ...secretBindings(worker)])()), /retired_database_target/);
});

test('the retired migration workflow can only refuse dispatch without credentials', () => {
  const source = readFileSync('.github/workflows/planetscale-production-migrations.yml', 'utf8');
  assert.deepEqual(YAML.parse(source), {
    name: 'Retired production migration entrypoint',
    on: { workflow_dispatch: null },
    permissions: {},
    jobs: { refuse: { 'runs-on': 'ubuntu-latest', steps: [{
      name: 'Require a reviewed destination-only migration',
      run: 'echo "::error::This migration procedure is retired. Keep writers fenced."\nexit 1\n',
    }] } },
  });
});

test('release workflows guard every activation and rollback with the same arguments', () => {
  for (const name of ['production-release', 'native-workers-deploy', 'native-admin-bootstrap-activation',
    'native-workers-owner-testing-activate', 'canonical-app-only-release']) {
    const source = readFileSync('.github/workflows/' + name + '.yml', 'utf8').replace(/\\\r?\n\s*/g, ' ');
    assert.match(source, /run: node scripts\/ci\/new-core-release-guard\.mjs config/);
    const lines = source.split(/\r?\n/);
    for (const [i, line] of lines.entries()) {
      if (!line.includes('versions deploy')) continue;
      const [, specs, target] = line.match(/versions deploy\s+(.+?)\s+--name (\S+)/);
      assert.equal(lines[i - 1].trim().split(' || ')[0], 'node scripts/ci/new-core-release-guard.mjs ' + target + ' ' + specs);
      assert.match(lines[i - 1], /\|\| (exit|return) 1$/);
    }
  }
});
