import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { newCoreReleaseSchemaContract } from './product-integrity-schema-contract.mjs';
import { verifyVersionCredentials } from './verify-scoped-worker-secret-bindings.mjs';

const account = 'e5b7ae46e04698f507b7e4b3d4ef1af0';
const privacy = 'b24857faaf624f139d87ffdec0ab71d8';
const admin = 'lythaus-admin-api-development';
export const physicalWorker = logical => logical === admin ? 'lythaus-admin-api-new-core-test' : logical;
const approved = new Map([
  ['lythaus-public-api-development', { DB_APP_FRESH: 'ef74d89767024f0db38d0e8f2d0f4fcf' }],
  ['lythaus-admin-api-development', { DB_ADMIN_FRESH: '03fc521e96be4ec8a614745a48d09b0d', DB_PRIVACY_FRESH: privacy }],
  ['lythaus-jobs-development', { DB_JOBS_FRESH: '1b237e9640524e6b9fca71c5f1afb9aa', DB_PRIVACY_FRESH: privacy }],
  ['lythaus-auth-acceptance-coordinator-development', { DB_ADMIN_FRESH: '0744c22a3ddd49dab9eefa2a53e8c092' }],
]);
const manifestPath = 'infrastructure/cloudflare/new-core-serving-bindings.json';
const retired = [
  'lythaus-core', 'hzhe0cbn6rxi', 'vqa2g2xc9wsl',
  '1a6d36f2356945f571c13ad979e60bcd4b5203cd371f0d6e3e293da74c088f3a',
  'ce4167041c64442a8031cbae9d51f200', '6bfbb0eab42642e8ad294dbf59294ed3',
  '3e59f07db51345aa896333ca861d1adf', '442bb04b99004cb38c6974ec031d65ee',
  'bae909aa72e244bfa9b8ca8a948053b6',
  'lythaus-db-admin-dev', 'lythaus-db-app-dev', 'lythaus-db-jobs-dev', 'lythaus-db-privacy-dev',
];

export function assertClean(value) {
  const normalized = value.toLowerCase();
  if (/secrets\s*(?:\.\s*|\[\s*['"])(?:planetscale_(?:admin(?:_rebind)?|(?:development_)?schema_read)_database_url|pscale_role_identifiers)\b/.test(normalized)) {
    throw new Error('retired_database_secret');
  }
  if (retired.some(id => normalized.includes(id))) throw new Error('retired_database_target');
}

export function checkManifest(read = path => readFileSync(path, 'utf8')) {
  let manifest;
  try {
    const raw = read(manifestPath);
    manifest = JSON.parse(raw);
    if (JSON.stringify(manifest) !== raw.replace(/\s/g, '')) throw new Error();
  } catch {
    throw new Error('unreadable_or_ambiguous_serving_manifest');
  }
  if (!isDeepStrictEqual(manifest, {
    accountId: account,
    databaseId: '87dbkhprjh30',
    branchId: 'xwkb9quljkzd',
    database: 'lythaus-new-core',
    logicalDatabase: 'postgres',
    workers: Object.fromEntries(approved),
    activationAuthorized: false,
  })) throw new Error('unexpected_serving_manifest');
  return manifest;
}

export function newCoreStagingSchema(read = path => readFileSync(path, 'utf8')) {
  const { fingerprint, relationCount } = newCoreReleaseSchemaContract({ read, committedOnly: true });
  return { fingerprint, count: relationCount };
}

export function stagingConfigs(read = path => readFileSync(path, 'utf8')) {
  const { workers } = checkManifest(read);
  const schema = newCoreStagingSchema(read);
  return Object.entries(workers).map(([name, bindings]) => {
    const path = 'apps/' + name.replace(/-development$/, '') + '/wrangler.jsonc';
    const config = JSON.parse(read(path));
    if (config.name !== name || config.workers_dev !== false || config.preview_urls !== false
      || config.keep_vars !== false || config.route || Object.keys(config.env ?? {}).length
      || config.vars?.EXPECTED_DATABASE_TARGET !== 'main' || config.vars.HYPERDRIVE_QUERY_CACHE_MODE !== 'disabled'
      || !isDeepStrictEqual(config.hyperdrive?.map(item => item.binding).sort(), Object.keys(bindings).sort())) {
      throw new Error('unexpected_staging_template');
    }
    if (config.hyperdrive.some(item => item.id !== bindings[item.binding])) {
      throw new Error('unexpected_staging_binding');
    }
    config.routes = [];
    config.triggers = { crons: [] };
    if (config.queues) config.queues.consumers = [];
    const encoded = JSON.stringify(config);
    assertClean(encoded);
    const expected = config.vars;
    if (expected.EXPECTED_DATABASE_RELATION_COUNT !== 'REPLACE_WITH_POST_0021_RELATION_COUNT'
      || expected.EXPECTED_DATABASE_SCHEMA_FINGERPRINT !== 'REPLACE_WITH_POST_0021_SCHEMA_FINGERPRINT') {
      throw new Error('unexpected_staging_identity');
    }
    expected.EXPECTED_DATABASE_RELATION_COUNT = String(schema.count);
    expected.EXPECTED_DATABASE_SCHEMA_FINGERPRINT = schema.fingerprint;
    if (/DATABASE_URL|POSTGRES_URL|PGHOST/i.test(encoded)) throw new Error('unsupported_binding');
    return config;
  });
}

export function checkInputs(read = path => readFileSync(path, 'utf8')) {
  const files = [
    'AGENTS.md',
    'scripts/ci/new-core-verifier-env.mjs',
    'scripts/ci/prepare-scoped-worker-secrets.mjs',
    'scripts/ci/verify-scoped-worker-secret-bindings.mjs',
    'scripts/ci/prepare-subject-diagnostic-policy.mjs',
    'infrastructure/cloudflare/native-hyperdrive-production.json',
    'infrastructure/cloudflare/new-core-forward-parent.json',
    'scripts/ci/new-core-forward-stage.mjs',
    '.github/workflows/new-core-forward-stage.yml',
    'infrastructure/lythaus-resource-registry.json',
    'scripts/ci/verify-production-recovery-readiness.mjs',
    'scripts/ci/new-core-recovery-reader.mjs',
    'scripts/owner-check/provider.mjs',
    'scripts/owner-check/run.mjs',
    'apps/lythaus-admin-api/src/owner-check.ts',
    '.github/workflows/new-core-private-admin.yml',
    '.github/workflows/planetscale-account-audit.yml',
    'scripts/planetscale/audit-account.mjs',
    'scripts/planetscale/new-core-audit-production-contract.mjs',
    ...Array.from(approved.keys(), name => 'apps/' + name.replace(/-development$/, '') + '/wrangler.jsonc'),
    ...['native-workers-deploy', 'native-workers-owner-testing-activate', 'native-admin-bootstrap-activation',
      'native-adr003-acceptance', 'native-budget-acceptance', 'native-worker-readiness-diagnostic',
      'admin-runtime-target-pass-fail', 'production-auth-incident-audit',
      'production-release', 'canonical-app-only-release', 'planetscale-production-migrations']
      .map(name => '.github/workflows/' + name + '.yml'),
  ];
  const blocked = [];
  for (const path of files) {
    try {
      assertClean(read(path));
    } catch {
      blocked.push(path);
    }
  }
  if (blocked.length) throw new Error('retired_or_unreadable_release_inputs ' + blocked.join(' '));
  return checkManifest(read);
}

export function checkConfig(read = path => readFileSync(path, 'utf8')) {
  checkInputs(read);
  if (!checkManifest(read).activationAuthorized) throw new Error('activation_not_authorized');
}

async function readCloudflare(url, env, request) {
  try {
    const response = await request(url, {
      headers: { Authorization: 'Bearer ' + env.CLOUDFLARE_API_TOKEN },
      redirect: 'error', signal: AbortSignal.timeout(15000),
    });
    if (response.ok) return await response.json();
  } catch {
    throw new Error('version_read_failed');
  }
  throw new Error('version_read_failed');
}

async function verifyAdminLineage(worker, id, bindings, env, request) {
  const { RECORDED_WORKER_ID } = await import('./new-core-isolated-cloudflare.mjs');
  const root = 'https://api.cloudflare.com/client/v4/accounts/' + account + '/workers/workers/' + RECORDED_WORKER_ID;
  const parent = '21cb95cb-2240-40c1-b454-121a89184918';
  const current = await readCloudflare(root, env, request);
  if (current.success !== true || current.result?.id !== RECORDED_WORKER_ID || current.result.name !== worker
    || current.result.subdomain?.enabled !== false || current.result.subdomain?.previews_enabled !== false) {
    throw new Error('admin_worker_identity');
  }
  const hasSecret = (bindings, name) => {
    const matches = bindings?.filter(binding => binding.name === name);
    return matches?.length === 1 && matches[0].type === 'secret_text';
  };
  const anchor = await readCloudflare(root + '/versions/' + parent, env, request);
  if (anchor.success !== true || anchor.result?.id !== parent
    || anchor.result.annotations?.['workers/tag'] !== 'ca37dfd71a44017267ef385bf6b0c9595fc79adf'
    || !hasSecret(anchor.result.bindings, 'ACCESS_SUBJECT_HMAC_KEY')) throw new Error('admin_enrolled_parent');
  const candidate = await readCloudflare(root + '/versions/' + id, env, request);
  const relevant = list => list?.filter(b => ['secret_text','hyperdrive'].includes(b.type))
    .map(({name,type,id}) => [name,type,id]).sort();
  if (candidate.success !== true || candidate.result?.id !== id || id === parent
    || !isDeepStrictEqual(relevant(candidate.result.bindings), relevant(bindings))
    || !hasSecret(candidate.result.bindings, 'ACCESS_SUBJECT_HMAC_KEY')
    || !hasSecret(candidate.result.bindings, 'PII_ENCRYPTION_KEY_V1')) throw new Error('admin_candidate_secrets');
}

export async function verifyVersions(worker, specs, env = process.env, request = fetch) {
  const ids = specs.map(spec => {
    const match = /^([a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})@\d+(?:\.\d+)?$/.exec(spec);
    if (!match) throw new Error('invalid_version_spec');
    return match[1];
  });
  await verifyImmutableVersions(worker === physicalWorker(admin) ? admin : worker, ids, env, request);
}

async function verifyImmutableVersions(worker, ids, env, request) {
  const expected = approved.get(worker);
  if (!expected || !ids.length) throw new Error('unqualified_worker_or_version');
  if (env.CLOUDFLARE_ACCOUNT_ID !== account || !env.CLOUDFLARE_API_TOKEN) throw new Error('account_unverified');
  for (const id of ids) {
    if (typeof id !== 'string' || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id)) throw new Error('invalid_version_spec');
    const physical = physicalWorker(worker);
    const url = 'https://api.cloudflare.com/client/v4/accounts/' + account + '/workers/scripts/' + physical + '/versions/' + id;
    const envelope = await readCloudflare(url, env, request);
    const bindings = envelope?.result?.resources?.bindings;
    if (envelope?.success !== true || envelope.result?.id !== id || !Array.isArray(bindings)) {
      throw new Error('version_identity_unverified');
    }
    assertClean(JSON.stringify(bindings));
    const remaining = new Map(Object.entries(expected));
    for (const binding of bindings) {
      if (!binding?.type || !binding.name || /(?:DATABASE_URL|POSTGRES_URL|PGHOST)/i.test(binding.name)) {
        throw new Error('unsupported_binding');
      }
      if (binding.type !== 'hyperdrive' && !binding.name.startsWith('DB_')) continue;
      if (binding.type !== 'hyperdrive' || !remaining.has(binding.name) || remaining.get(binding.name) !== binding.id) {
        throw new Error('unexpected_database_binding');
      }
      remaining.delete(binding.name);
    }
    if (remaining.size) throw new Error('missing_database_binding');
    verifyVersionCredentials(worker, bindings);
    if (worker === admin) await verifyAdminLineage(physical, id, bindings, env, request);
  }
}

export async function verifyResolvedVersions(env = process.env, request = fetch) {
  const workers = {
    PUBLIC: 'lythaus-public-api-development',
    ADMIN: 'lythaus-admin-api-development',
    JOBS: 'lythaus-jobs-development',
    COORDINATOR: 'lythaus-auth-acceptance-coordinator-development',
  };
  for (const [prefix, worker] of Object.entries(workers)) {
    const status = env[prefix + '_WORKER_STATUS'];
    const id = env[prefix + '_WORKER_VERSION_ID'];
    if (prefix === 'COORDINATOR' && env.OWNER_TESTING_DEPLOYMENT === 'true'
      && env.OWNER_TESTING_SUBJECT_DIAGNOSTIC === 'false') {
      if (status !== 'DEFERRED_OWNER_TEST' || id !== '') throw new Error('unexpected_owner_coordinator');
      continue;
    }
    let ids;
    if (status === 'NEW_CANDIDATE') ids = [id];
    else if (status === 'REUSED_PRODUCTION') {
      try { ids = JSON.parse(env[prefix + '_REUSED_PRODUCTION_VERSION_IDS_JSON']); }
      catch { throw new Error('invalid_reused_versions'); }
      if (!Array.isArray(ids) || !ids.includes(id) || new Set(ids).size !== ids.length
        || ids.some(value => typeof value !== 'string')) throw new Error('invalid_reused_versions');
    } else throw new Error('unresolved_worker_status');
    await verifyImmutableVersions(worker, ids, env, request);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [mode, ...specs] = process.argv.slice(2);
  try {
    if (mode === 'manifest' && !specs.length) checkManifest();
    else if (mode === 'resolved' && !specs.length) await verifyResolvedVersions();
    else if (mode === 'staging' && !specs.length) {
      for (const config of stagingConfigs()) {
        console.log(JSON.stringify({ worker: config.name, bindings: config.hyperdrive, activationAuthorized: false }));
      }
    }
    else if (mode === 'config' && !specs.length) checkConfig();
    else await verifyVersions(mode, specs);
  } catch (error) {
    console.error('Production database guard stopped release.', error.message);
    process.exitCode = 1;
  }
}
