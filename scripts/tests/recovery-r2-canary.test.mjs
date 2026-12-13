import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { runCanary } from '../cloudflare/recovery-r2-canary.mjs';

const now = Date.UTC(2026, 10, 30, 12);
const base = 'https://e5b7ae46e04698f507b7e4b3d4ef1af0.eu.r2.cloudflarestorage.com';
const key = 'routine/synthetic/018d5370-af41-451b-85a7-4f68403ee211.bin';
const path = '/lythaus-cutover-recovery-eu/' + key;
function signed(method) {
  const url = new URL(path, base);
  url.search = new URLSearchParams({
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256', 'X-Amz-Credential': 'fixture/20261130/auto/s3/aws4_request',
    'X-Amz-Date': '20261130T120000Z', 'X-Amz-Expires': '300',
    'X-Amz-SignedHeaders': method === 'PUT' ? 'host;if-none-match' : 'host',
    'X-Amz-Signature': (method === 'PUT' ? 'a' : 'b').repeat(64), 'x-id': method === 'PUT' ? 'PutObject' : 'GetObject',
  });
  return url.href;
}
const probe = { operation: 'probe', getUrl: signed('GET'), putUrl: signed('PUT') };

function fixture({ existing, loseAck = false, loseWrite = false, corrupt = false, anonymousStatus = 403,
  anonymousBody = null, anonymousType = 'application/xml' } = {}) {
  const state = { data: existing, calls: [], prepared: [] };
  const request = async (url, options) => {
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
    assert.equal(url.origin, base);
    assert.equal(url.pathname, path);
    state.calls.push(options.method);
    if (options.method === 'PUT') {
      assert.equal(url.href, probe.putUrl);
      assert.equal(options.headers['If-None-Match'], '*');
      assert.equal(state.prepared.length, 1);
      if (state.data) return new Response(null, { status: 412 });
      if (loseWrite) throw new Error('transport simulation');
      state.data = Buffer.from(options.body);
      if (loseAck) throw new Error('transport simulation');
      return new Response(null, { status: 200 });
    }
    assert.equal(options.method, 'GET');
    if (!url.search) return new Response(anonymousBody, { status: anonymousStatus, headers: { 'content-type': anonymousType } });
    assert.equal(url.href, probe.getUrl);
    if (!state.data) return new Response(null, { status: 404 });
    return new Response(corrupt ? Buffer.alloc(60) : state.data);
  };
  return { state, options: { request, now, emit: receipt => state.prepared.push(receipt) } };
}

test('a unique ciphertext is conditionally written once, verified, and denied anonymously', async () => {
  const receipts = [];
  for (let i = 0; i < 2; i++) {
    const { state, options } = fixture();
    const result = await runCanary(probe, options);
    assert.deepEqual(state.calls, ['PUT', 'GET', 'GET']);
    assert.equal(state.data.length, 60);
    assert.equal(result.sha256, createHash('sha256').update(state.data).digest('hex'));
    assert.equal(state.prepared[0].sha256, result.sha256);
    assert.equal(result.objectKey, key);
    assert.equal(result.anonymousGet, 403);
    assert.equal(result.lockEvidence, 'separate_provider_readback_required');
    assert.doesNotMatch(JSON.stringify([result, ...state.prepared]), /X-Amz-|fixture\/20261130/i);
    receipts.push(result);
  }
  assert.notEqual(receipts[0].sha256, receipts[1].sha256);
});

test('lost PUT acknowledgement is reconciled by digest, including across process restarts', async () => {
  const { options, state } = fixture({ loseAck: true });
  const result = await runCanary(probe, options);
  assert.equal(result.putStatus, null);
  assert.deepEqual(state.calls, ['PUT', 'GET', 'GET']);
  const next = fixture({ existing: state.data });
  const reconcile = { operation: 'reconcile', expectedSha256: result.sha256, getUrl: probe.getUrl };
  assert.equal((await runCanary(reconcile, next.options)).state, 'verified');
  assert.deepEqual(next.state.calls, ['GET', 'GET']);
  await assert.rejects(runCanary({ ...reconcile, expectedSha256: 'a'.repeat(64) }, next.options), /integrity/);
});

test('uncertain or denied outcomes never trigger a second write', async () => {
  for (const [setup, reason, expected] of [
    [{ loseWrite: true }, /read_unconfirmed/, ['PUT', 'GET']],
    [{ existing: Buffer.alloc(60) }, /already_exists/, ['PUT']],
    [{ corrupt: true }, /integrity_mismatch/, ['PUT', 'GET']],
    [{ anonymousStatus: 200 }, /denial_unconfirmed/, ['PUT', 'GET', 'GET']],
    [{ anonymousStatus: 404 }, /denial_unconfirmed/, ['PUT', 'GET', 'GET']],
  ]) {
    const { options, state } = fixture(setup);
    await assert.rejects(runCanary(probe, options), reason);
    assert.deepEqual(state.calls, expected);
  }
});

test('only the exact observed R2 authorization error qualifies a 400 as anonymous denial', async () => {
  const xml = '<?xml version="1.0" encoding="UTF-8"?><Error><Code>InvalidArgument</Code><Message>Authorization</Message></Error>';
  const probeWithError = (body, type = 'application/xml') =>
    runCanary(probe, fixture({ anonymousStatus: 400, anonymousBody: body, anonymousType: type }).options);
  assert.equal((await probeWithError(xml)).anonymousGet, 400);
  for (const body of ['', xml.replace('Authorization', 'BucketName'), xml.slice(0, -1), xml + 'unexpected']) {
    await assert.rejects(probeWithError(body), /anonymous_denial_unconfirmed/);
  }
  await assert.rejects(probeWithError(xml, 'text/html'), /anonymous_denial_unconfirmed/);
});

test('rejects an unsafe URL or request pair before any network activity', async () => {
  const changes = [
    raw => raw.replace('https:', 'http:'), raw => raw.replace('.eu.', '.'),
    raw => raw.replace('e5b7ae', 'e5b7af'), raw => raw.replace('lythaus-cutover', 'different-cutover'),
    raw => raw.replace('routine/synthetic', 'held/synthetic'), raw => raw.replace('routine/synthetic/', 'routine/synthetic/../synthetic/'),
    raw => raw.replace('-451b', '-151b'), raw => raw + '&delete=', raw => raw + '#other',
    raw => raw + '&X-Amz-Expires=1', raw => raw.replace('Expires=300', 'Expires=901'),
    raw => raw.replace('20261130T120000Z', '20261130T100000Z'), raw => raw.replace('20261130T120000Z', '20261130T130000Z'),
    raw => raw.replace('host%3Bif-none-match', 'host'), raw => raw.replace('auto%2Fs3', 'auto%2Fiam'),
    raw => raw.replace('018d5370', '018d5371'), raw => raw.replace('PutObject', 'GetObject'),
  ];
  for (const change of changes) {
    const { options, state } = fixture();
    const changed = change(probe.putUrl);
    assert.notEqual(changed, probe.putUrl);
    await assert.rejects(runCanary({ ...probe, putUrl: changed }, options));
    assert.deepEqual(state.calls, []);
  }
  await assert.rejects(runCanary({ ...probe, operation: 'reconcile' }, fixture().options), /invalid_input/);
});
