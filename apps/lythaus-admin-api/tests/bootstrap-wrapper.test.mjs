import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import test from 'node:test';
import bootstrapWorker from '../src/bootstrap-wrapper.ts';
import ordinaryWorker from '../src/index.ts';

const env = {
  EXPECTED_HOSTNAMES: 'admin.lythaus.co',
  CORS_ALLOWED_ORIGINS: 'https://admin.lythaus.co',
};

function request(method, body, origin = 'https://admin.lythaus.co') {
  const headers = new Headers({ origin });
  if (body !== undefined) headers.set('content-type', 'application/json');
  return new Request('https://admin.lythaus.co/api/admin/bootstrap/first-administrator', {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

test('bootstrap route is POST-only and no-store', async () => {
  const response = await bootstrapWorker.fetch(request('GET'), env);
  assert.equal(response.status, 404);
  assert.match(response.headers.get('cache-control') ?? '', /no-store/);
});

test('bootstrap rejects cross-origin mutation before Access or database work', async () => {
  const response = await bootstrapWorker.fetch(
    request('POST', { confirmation: 'BOOTSTRAP FIRST ADMINISTRATOR' }, 'https://example.invalid'),
    env,
  );
  assert.equal(response.status, 403);
  assert.equal((await response.json()).error, 'admin_mutation_origin_invalid');
});

test('bootstrap requires the explicit confirmation phrase before Access verification', async () => {
  const response = await bootstrapWorker.fetch(request('POST', { confirmation: 'NO' }), env);
  assert.equal(response.status, 409);
  assert.equal((await response.json()).error, 'confirmation_required');
});

test('bootstrap rejects unknown request fields', async () => {
  const response = await bootstrapWorker.fetch(request('POST', {
    confirmation: 'BOOTSTRAP FIRST ADMINISTRATOR',
    userId: 'client-controlled-id',
  }), env);
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error, 'unknown_field');
});

test('bootstrap wrapper binds the existing Access verifier and subject HMAC without personal constants', async () => {
  const source = await fs.readFile('apps/lythaus-admin-api/src/bootstrap-wrapper.ts', 'utf8');
  const wrangler = await fs.readFile('apps/lythaus-admin-api/wrangler.jsonc', 'utf8');
  assert.match(source, /assertExpectedHostname/);
  assert.match(source, /assertAdminMutationRequest/);
  assert.match(source, /verifiedAccessSubject/);
  assert.match(source, /ACCESS_SUBJECT_HMAC_KEY/);
  assert.match(source, /hmacLookup/);
  assert.match(source, /FIRST_ADMIN_BOOTSTRAP_CONFIRMATION/);
  assert.match(source, /adminWorker\.fetch/);
  assert.doesNotMatch(source, /@[a-z0-9.-]+\.[a-z]{2,}/i);
  assert.doesNotMatch(source, /FIRST_ADMIN_(?:EMAIL|ACCESS_SUBJECT)/);
  assert.match(wrangler, /"main": "src\/bootstrap-wrapper\.ts"/);
});

test('the comparison has no route from ordinary, rebind, or bootstrap requests to new-core', async () => {
  let reads = 0;
  const bindings = { ...env, get DB_ADMIN_NEW_CORE_DIAGNOSTIC() { reads++; throw new Error('unexpected_new_core_binding'); } };
  for (const path of ['/health', '/api/admin/health', '/api/admin/moderation/cases', '/api/admin/recovery/subject-rebind']) {
    const req = new Request('https://admin.lythaus.co' + path, { headers: { 'x-correlation-id': '01900000-0000-7000-8000-000000000011' } });
    const actual = await bootstrapWorker.fetch(req, bindings);
    const baseline = await ordinaryWorker.fetch(req, bindings);
    assert.equal(actual.status, baseline.status, path);
    assert.deepEqual([...actual.headers], [...baseline.headers], path);
    assert.deepEqual(await actual.json(), await baseline.json(), path);
  }
  const invalid = await bootstrapWorker.fetch(request('POST', { confirmation: 'NO' }), bindings);
  assert.equal(invalid.status, 409);
  assert.equal((await invalid.json()).error, 'confirmation_required');
  const disabled = await bootstrapWorker.fetch(new Request('https://admin.lythaus.co/api/admin/recovery/subject-diagnostic'), bindings);
  assert.equal(disabled.status, 404);
  assert.match(disabled.headers.get('cache-control'), /no-store/);
  assert.equal(reads, 0);
});
