import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import * as age from 'age-encryption';
import { runScopedFixture } from './scoped-hosted-fixture.mjs';

const now = Date.UTC(2026, 10, 30, 12);

async function fixture({ loseAck = false, putError, getError, denialCode = 'SignatureDoesNotMatch',
  denialStatus = 403, corrupt = false } = {}) {
  const endpoint = 'https://e5b7ae46e04698f507b7e4b3d4ef1af0.eu.r2.cloudflarestorage.com';
  const object = '/lythaus-cutover-recovery-eu/routine/synthetic/' + randomUUID() + '.bin';
  function capability(method, signer, signature) {
    const url = new URL(object, endpoint);
    url.search = new URLSearchParams({ 'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
      'X-Amz-Credential': signer + '/20261130/auto/s3/aws4_request',
      'X-Amz-Date': '20261130T120000Z', 'X-Amz-Expires': '300', 'X-Amz-Signature': signature.repeat(64),
      'X-Amz-SignedHeaders': method === 'PUT' ? 'host;if-none-match' : 'host', 'x-id': method === 'PUT' ? 'PutObject' : 'GetObject' });
    return url.href;
  }
  const putUrl = capability('PUT', 'fixture-upload-signer', '1');
  const getUrl = capability('GET', 'fixture-read-signer', '2');
  const identity = await age.generateIdentity();
  const recipient = await age.identityToRecipient(identity);
  const upload = { operation: 'upload', putUrl, recipient };
  const state = { emitted: [], requests: [], objectWrites: 0 };
  const request = async (url, options) => {
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
    if (!url.search) {
      assert.equal(url.href, endpoint + object);
      assert.equal(options.method, 'GET');
      state.requests.push('anonymous:GET');
      return new Response(null, { status: 403 });
    }
    const client = url.href === putUrl ? 'uploader' : 'reader';
    assert.equal(url.href, client === 'uploader' ? putUrl : getUrl);
    state.requests.push(client + ':' + options.method);
    if (client === 'uploader' && options.method === 'PUT') {
      assert.equal(state.emitted[0].state, 'prepared');
      assert.equal(options.headers['If-None-Match'], '*');
      if (putError) return new Response(null, { status: putError });
      state.bytes = Buffer.from(options.body);
      state.objectWrites++;
      if (loseAck) throw Error('lost acknowledgement');
      return new Response(null, { status: 200 });
    }
    if (client === 'reader' && options.method === 'GET') {
      if (getError) return new Response(null, { status: getError });
      const bytes = Buffer.from(state.bytes);
      if (corrupt) bytes[bytes.length - 1] ^= 1;
      return new Response(bytes);
    }
    assert.equal(options.headers['If-None-Match'], '*');
    if (client === 'reader') assert.deepEqual(Buffer.from(options.body), state.bytes);
    return new Response('<Error><Code>' + denialCode + '</Code></Error>',
      { status: denialStatus, headers: { 'content-type': 'application/xml' } });
  };
  const options = { now, request, emit: row => state.emitted.push(row) };
  return { upload, options, state, reader: manifest => ({ operation: 'recover', identity, getUrl, manifest }) };
}

test('distinct client inputs round-trip a real age envelope and reject reciprocal methods', async () => {
  const f = await fixture();
  const writer = await runScopedFixture(f.upload, f.options);
  const reader = await runScopedFixture(f.reader(writer.manifest), f.options);
  assert.equal(writer.state, 'uploaded');
  assert.equal(writer.uploaderGetDenied, 403);
  assert.equal(reader.readerPutDenied, 403);
  assert.equal(reader.decryptedAndMatched, true);
  assert.equal(reader.anonymousGet, 403);
  assert.equal(f.state.objectWrites, 1);
  assert.deepEqual(f.state.requests, ['uploader:PUT', 'uploader:GET', 'reader:GET', 'reader:PUT', 'anonymous:GET']);
  assert.match(f.state.bytes.toString('ascii', 0, 22), /age-encryption.org\/v1/);
  assert.doesNotMatch(JSON.stringify([writer, reader, ...f.state.emitted]), /AGE-SECRET-KEY|X-Amz-|fixture-(upload|read)-signer/);
});

test('recovery reconciles a lost acknowledgement without a second uploader PUT', async () => {
  const f = await fixture({ loseAck: true });
  const writer = await runScopedFixture(f.upload, f.options);
  assert.equal(writer.state, 'read_reconciliation_required');
  assert.equal(writer.putStatus, null);
  const reader = await runScopedFixture(f.reader(f.state.emitted[0].manifest), f.options);
  assert.equal(reader.decryptedAndMatched, true);
  assert.equal(f.state.objectWrites, 1);
});

test('rejects mixed capabilities, wrong identities, digests and object paths', async () => {
  const f = await fixture();
  const writer = await runScopedFixture(f.upload, f.options);
  const reader = f.reader(writer.manifest);
  await assert.rejects(runScopedFixture({ ...f.upload, identity: reader.identity }, f.options), /invalid_input/);
  await assert.rejects(runScopedFixture({ ...reader, putUrl: f.upload.putUrl }, f.options), /invalid_input/);
  await assert.rejects(runScopedFixture({ ...reader, identity: await age.generateIdentity() }, f.options), /recipient_mismatch/);
  for (const [changes, reason] of [
    [{ objectPath: '/a-different-key' }, /invalid_receipt/], [{ bytes: 4097 }, /invalid_receipt/],
    [{ ciphertextSha256: '0'.repeat(64) }, /ciphertext_integrity_mismatch/],
    [{ plaintextSha256: '0'.repeat(64) }, /plaintext_mismatch/],
  ]) await assert.rejects(runScopedFixture({ ...reader, manifest: { ...reader.manifest, ...changes } }, f.options), reason);
  assert.ok(!f.state.requests.includes('reader:PUT'));
});

test('a denied write, missed read, altered ciphertext or ambiguous role denial cannot pass', async () => {
  for (const setting of [{ putError: 412 }, { denialStatus: 200 }, { denialStatus: 412 },
    { denialCode: 'AccessDenied' }, { denialCode: 'ExpiredToken' }]) {
    const f = await fixture(setting);
    await assert.rejects(runScopedFixture(f.upload, f.options), setting.putError ? /put_refused/ : /capability_denial_unconfirmed/);
  }
  for (const setting of [{ getError: 404 }, { corrupt: true }]) {
    const f = await fixture(setting);
    const writer = await runScopedFixture(f.upload, f.options);
    await assert.rejects(runScopedFixture(f.reader(writer.manifest), f.options),
      setting.corrupt ? /ciphertext_integrity_mismatch/ : /authenticated_read_unconfirmed/);
    assert.ok(!f.state.requests.includes('reader:PUT'));
  }
});
