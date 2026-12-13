import { createHash, randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import * as age from 'age-encryption';
import { readVerified, signedRequest, verifyAnonymousDenial } from '../../cloudflare/recovery-r2-canary.mjs';

const sha256 = value => createHash('sha256').update(value).digest('hex');
const schema = 'lythaus-r2-disposable-age-v1';
const maxCiphertextBytes = 4096;
const plaintextPrefix = Buffer.from('Lythaus disposable R2 fixture v1\n');
const errors = new Set([
  'private_stdin_required', 'invalid_input', 'invalid_receipt', 'recipient_mismatch',
  'put_refused', 'capability_denial_unconfirmed', 'plaintext_mismatch', 'age_decrypt_failed',
  'authenticated_read_unconfirmed', 'anonymous_denial_unconfirmed', 'ciphertext_length_mismatch', 'ciphertext_integrity_mismatch',
]);

function checkFields(value, names) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).sort().join() !== names.slice().sort().join()) throw Error('invalid_input');
}

function send(request, url, options) {
  return request(url, { ...options, redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(10000) });
}

async function verifyWrongMethod(response) {
  // Only a rejected signature proves a method-scoped URL. A lock or a failed
  // conditional request could also prevent a write using a broader capability.
  if (response.status !== 403 || !response.body ||
      response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/xml') {
    await response.body?.cancel();
    throw Error('capability_denial_unconfirmed');
  }
  let received = 0;
  const chunks = [];
  for await (const chunk of response.body) {
    received += chunk.length;
    if (received > 16384) throw Error('capability_denial_unconfirmed');
    chunks.push(chunk);
  }
  const xml = Buffer.concat(chunks).toString('utf8');
  if (!/^\s*(?:<\?xml[^?]*\?>\s*)?<Error>\s*<Code>SignatureDoesNotMatch<\/Code>/.test(xml)
    || !/<\/Error>\s*$/.test(xml)) throw Error('capability_denial_unconfirmed');
  return response.status;
}

// Invoke the two operations in separate clients with disjoint private stdin.
// The uploader has only a public age recipient and conditional PUT capability.
export async function runScopedFixture(input, { request = fetch, now = Date.now(), emit = () => {} } = {}) {
  if (input?.operation === 'upload') {
    checkFields(input, ['operation', 'putUrl', 'recipient']);
    const put = signedRequest(input.putUrl, 'PutObject', now);
    const encrypt = new age.Encrypter();
    encrypt.addRecipient(input.recipient);
    const plaintext = Buffer.concat([plaintextPrefix, randomBytes(64)]);
    const ciphertext = Buffer.from(await encrypt.encrypt(plaintext));
    const manifest = { schema, objectPath: put.pathname, bytes: ciphertext.length,
      ciphertextSha256: sha256(ciphertext), plaintextSha256: sha256(plaintext), recipientSha256: sha256(input.recipient) };
    if (ciphertext.length > maxCiphertextBytes) throw Error('invalid_input');
    await emit({ state: 'prepared', manifest });
    const headers = { 'If-None-Match': '*' };
    let putStatus = null;
    try {
      const result = await send(request, put, { method: 'PUT', headers, body: ciphertext });
      putStatus = result.status;
      await result.body?.cancel();
    } catch {
      // Reconcile using the reader and prepared manifest. Never retry a PUT.
    }
    if (putStatus !== null && putStatus !== 200 && putStatus !== 408 && putStatus !== 429 && putStatus < 500) {
      throw Error('put_refused');
    }
    const denied = await verifyWrongMethod(await send(request, put, { method: 'GET', headers }));
    return { state: putStatus === 200 ? 'uploaded' : 'read_reconciliation_required',
      manifest, putStatus, uploaderGetDenied: denied };
  }

  checkFields(input, ['operation', 'getUrl', 'identity', 'manifest']);
  if (input.operation !== 'recover') throw Error('invalid_input');
  const get = signedRequest(input.getUrl, 'GetObject', now);
  const m = input.manifest;
  checkFields(m, ['schema', 'objectPath', 'bytes', 'ciphertextSha256', 'plaintextSha256', 'recipientSha256']);
  if (m.schema !== schema || get.pathname !== m.objectPath || !Number.isInteger(m.bytes)
    || m.bytes <= 0 || m.bytes > maxCiphertextBytes
    || ![m.ciphertextSha256, m.plaintextSha256, m.recipientSha256].every(d => typeof d === 'string' && /^[0-9a-f]{64}$/.test(d))) {
    throw Error('invalid_receipt');
  }
  if (sha256(await age.identityToRecipient(input.identity)) !== m.recipientSha256) throw Error('recipient_mismatch');
  const recovered = await readVerified(await send(request, get, { method: 'GET' }), m.ciphertextSha256, m.bytes);
  const decrypt = new age.Decrypter();
  decrypt.addIdentity(input.identity);
  let clear;
  try { clear = Buffer.from(await decrypt.decrypt(recovered)); } catch { throw Error('age_decrypt_failed'); }
  if (clear.length !== plaintextPrefix.length + 64 || !clear.subarray(0, plaintextPrefix.length).equals(plaintextPrefix)
    || sha256(clear) !== m.plaintextSha256) throw Error('plaintext_mismatch');

  // Submit only identical ciphertext to the known key with a no-overwrite
  // condition. An accepted write, lock denial or HTTP 412 fails this check.
  const denied = await verifyWrongMethod(await send(request, get, {
    method: 'PUT', headers: { 'If-None-Match': '*' }, body: recovered,
  }));
  const anonymous = await send(request, new URL(get.pathname, get.origin), { method: 'GET' });
  await verifyAnonymousDenial(anonymous);
  return { state: 'recovered', manifest: m, authenticatedGet: 200, readerPutDenied: denied,
    anonymousGet: anonymous.status, decryptedAndMatched: true };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 2 || process.stdin.isTTY) throw Error('private_stdin_required');
    let raw = '';
    for await (const chunk of process.stdin) {
      raw += chunk;
      if (raw.length > 16384) throw Error('invalid_input');
    }
    const emit = receipt => new Promise((resolve, reject) =>
      process.stdout.write(JSON.stringify(receipt) + '\n', error => error ? reject(error) : resolve()));
    await emit(await runScopedFixture(JSON.parse(raw), { emit }));
  } catch (error) {
    console.error(JSON.stringify({ state: 'unverified', reason: errors.has(error?.message) ? error.message : 'input_or_transport_failure' }));
    process.exitCode = 1;
  }
}
