import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assertClean, checkConfig, verifyVersions } from '../ci/new-core-release-guard.mjs';

const worker = 'lythaus-public-api-development';
const env = { CLOUDFLARE_ACCOUNT_ID: 'e5b7ae46e04698f507b7e4b3d4ef1af0', CLOUDFLARE_API_TOKEN: 'fixture' };
const version = '00000000-0000-0000-0000-000000000001';
const good = { name: 'DB_APP_FRESH', type: 'hyperdrive', id: 'ef74d89767024f0db38d0e8f2d0f4fcf' };
const old = { ...good, id: '3e59f07db51345aa896333ca861d1adf' };
const reply = (bindings, id = version) => async () => ({
  ok: true, json: async () => ({ success: true, result: { id, resources: { bindings } } }),
});

test('active inputs reject historical identities even when copied from receipts', () => {
  const pins = JSON.parse(readFileSync('infrastructure/cloudflare/new-core-unbound-service-pins.json')).rollback;
  for (const id of [pins.database, pins.databaseId, pins.branchId, pins.originSha256, ...Object.values(pins.connectors),
    'ce4167041c64442a8031cbae9d51f200', 'lythaus-db-app-dev']) {
    assert.throws(() => assertClean(id.toUpperCase()), /retired_database_target/);
  }
  checkConfig(path => path.startsWith('docs/') || path.includes('unbound-service-pins') ? pins.database : 'lythaus-new-core');
  assert.throws(() => checkConfig(path => path.includes('wrangler') ? pins.database : ''), /wrangler/);
  assert.throws(() => checkConfig(() => { throw new Error('private'); }), /retired_or_unreadable/);
});

test('only exact New-Core bindings on the requested Worker version are allowed', async () => {
  const verify = (read, name = worker) => verifyVersions(name, [version + '@100'], env, read);
  await verify(reply([good]));
  for (const bindings of [[], [old], [good, old], [good, good], [{ ...good, id: 'unknown' }],
    [good, { name: 'DATABASE_URL', type: 'secret_text' }], [good, { name: 'EXTRA', type: 'hyperdrive' }]]) {
    await assert.rejects(verify(reply(bindings)));
  }
  await assert.rejects(verify(reply([good], 'different')), /identity/);
  await assert.rejects(verify(reply([good]), 'lythaus-auth-acceptance-coordinator-development'), /unqualified/);
  await assert.rejects(verify(async () => { throw new Error('private'); }), { message: 'version_read_failed' });
  await assert.rejects(verifyVersions(worker, [version + '@100'], {}, reply([good])), /account/);
});

test('the entire serving set including zero-weight versions must qualify', async () => {
  const second = version.slice(0, -1) + '2';
  await assert.rejects(verifyVersions(worker, [version + '@100', second + '@0'], env,
    url => url.endsWith(second) ? reply([old], second)() : reply([good])()), /retired_database_target/);
});

test('release workflows guard every activation and rollback with the same arguments', () => {
  for (const name of ['production-release', 'native-workers-deploy', 'native-admin-bootstrap-activation',
    'native-workers-owner-testing-activate', 'canonical-app-only-release', 'planetscale-production-migrations']) {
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
