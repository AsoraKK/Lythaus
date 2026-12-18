import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const account = 'e5b7ae46e04698f507b7e4b3d4ef1af0';
const privacy = 'b24857faaf624f139d87ffdec0ab71d8';
const approved = new Map([
  ['lythaus-public-api-development', { DB_APP_FRESH: 'ef74d89767024f0db38d0e8f2d0f4fcf' }],
  ['lythaus-admin-api-development', { DB_ADMIN_FRESH: '03fc521e96be4ec8a614745a48d09b0d', DB_PRIVACY_FRESH: privacy }],
  ['lythaus-jobs-development', { DB_JOBS_FRESH: '1b237e9640524e6b9fca71c5f1afb9aa', DB_PRIVACY_FRESH: privacy }],
  ['lythaus-auth-acceptance-coordinator-development', null],
]);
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
  if (retired.some(id => normalized.includes(id))) throw new Error('retired_database_target');
}

export function checkConfig(read = path => readFileSync(path, 'utf8')) {
  const files = [
    'infrastructure/cloudflare/native-hyperdrive-production.json',
    'infrastructure/lythaus-resource-registry.json',
    ...Array.from(approved.keys(), name => 'apps/' + name.replace(/-development$/, '') + '/wrangler.jsonc'),
    ...['native-workers-deploy', 'native-workers-owner-testing-activate', 'native-admin-bootstrap-activation',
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
}

export async function verifyVersions(worker, specs, env = process.env, request = fetch) {
  const expected = approved.get(worker);
  if (!expected || !specs.length) throw new Error('unqualified_worker_or_version');
  if (env.CLOUDFLARE_ACCOUNT_ID !== account || !env.CLOUDFLARE_API_TOKEN) throw new Error('account_unverified');
  for (const spec of specs) {
    const match = /^([a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})@\d+(?:\.\d+)?$/.exec(spec);
    if (!match) throw new Error('invalid_version_spec');
    const id = match[1];
    const url = 'https://api.cloudflare.com/client/v4/accounts/' + account + '/workers/scripts/' + worker + '/versions/' + id;
    let envelope;
    try {
      const response = await request(url, {
        headers: { Authorization: 'Bearer ' + env.CLOUDFLARE_API_TOKEN },
        redirect: 'error', signal: AbortSignal.timeout(15000),
      });
      if (response.ok) envelope = await response.json();
    } catch {
      throw new Error('version_read_failed');
    }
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
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [mode, ...specs] = process.argv.slice(2);
  try {
    if (mode === 'config' && !specs.length) checkConfig();
    else await verifyVersions(mode, specs);
  } catch (error) {
    console.error('Production database guard stopped release.', error.message);
    process.exitCode = 1;
  }
}
