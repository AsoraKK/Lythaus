import { createCipheriv, createHash, randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const account = 'e5b7ae46e04698f507b7e4b3d4ef1af0';
const bucket = 'lythaus-cutover-recovery-eu';
const origin = `https://${account}.eu.r2.cloudflarestorage.com`;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const size = 60; // 12-byte IV, 32-byte synthetic payload, 16-byte GCM tag.

export function signedRequest(raw, operation, now) {
  const url = new URL(raw);
  const prefix = `/${bucket}/routine/synthetic/`;
  if (url.origin !== origin || url.username || url.password || url.hash ||
      !url.pathname.startsWith(prefix) || !url.pathname.endsWith('.bin') ||
      !uuid.test(url.pathname.slice(prefix.length, -4)) ||
      !raw.startsWith(origin + url.pathname + '?')) throw new Error('target_rejected');

  const q = url.searchParams;
  const required = ['X-Amz-Algorithm', 'X-Amz-Credential', 'X-Amz-Date',
    'X-Amz-Expires', 'X-Amz-Signature', 'X-Amz-SignedHeaders'];
  const allowed = new Set([...required, 'X-Amz-Security-Token', 'X-Amz-Content-Sha256', 'x-id']);
  if (required.some(key => !q.get(key)) ||
      [...q.keys()].some(key => !allowed.has(key) || q.getAll(key).length !== 1) ||
      q.get('X-Amz-Algorithm') !== 'AWS4-HMAC-SHA256' ||
      !/^[a-f0-9]{64}$/.test(q.get('X-Amz-Signature')) ||
      q.get('X-Amz-SignedHeaders') !== (operation === 'PutObject' ? 'host;if-none-match' : 'host') ||
      (q.has('X-Amz-Content-Sha256') && q.get('X-Amz-Content-Sha256') !== 'UNSIGNED-PAYLOAD') ||
      (q.has('x-id') && q.get('x-id') !== operation)) throw new Error('signature_scope_rejected');

  const date = q.get('X-Amz-Date');
  const parts = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(date);
  const lifetime = q.get('X-Amz-Expires');
  const credential = q.get('X-Amz-Credential').split('/');
  if (!parts || !/^[1-9]\d{0,2}$/.test(lifetime) || Number(lifetime) > 900 ||
      !/^[\w-]+$/.test(credential[0]) ||
      credential.slice(1).join('/') !== date.slice(0, 8) + '/auto/s3/aws4_request') {
    throw new Error('signature_lifetime_or_credential_rejected');
  }
  const [, y, m, d, h, min, s] = parts;
  const signedAt = Date.parse(`${y}-${m}-${d}T${h}:${min}:${s}Z`);
  if (!Number.isFinite(signedAt) || new Date(signedAt).toISOString().replace(/[-:]/g, '').replace('.000', '') !== date ||
      now < signedAt || now >= signedAt + Number(lifetime) * 1000) throw new Error('signature_outside_window');
  return url;
}

function encryptedCanary() {
  const key = randomBytes(32);
  try {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    return Buffer.concat([iv, cipher.update(randomBytes(32)), cipher.final(), cipher.getAuthTag()]);
  } finally {
    key.fill(0);
  }
}

export async function readVerified(response, digest, expectedBytes = size) {
  if (response.status !== 200 || !response.body) {
    await response.body?.cancel();
    throw new Error('authenticated_read_unconfirmed');
  }
  const chunks = [];
  let total = 0;
  for await (const chunk of response.body) {
    total += chunk.length;
    if (total > expectedBytes) throw new Error('ciphertext_length_mismatch');
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks, total);
  if (total !== expectedBytes || sha256(bytes) !== digest) throw new Error('ciphertext_integrity_mismatch');
  return bytes;
}

export async function verifyAnonymousDenial(response) {
  if ([401, 403].includes(response.status)) {
    await response.body?.cancel();
    return;
  }
  const mediaType = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  if (response.status !== 400 || mediaType !== 'application/xml' || !response.body) {
    await response.body?.cancel();
    throw new Error('anonymous_denial_unconfirmed');
  }
  // R2's EU S3 endpoint returns this exact error for a GET with no authorization.
  const expected = Buffer.from('<?xml version="1.0" encoding="UTF-8"?><Error><Code>InvalidArgument</Code><Message>Authorization</Message></Error>');
  let offset = 0;
  for await (const chunk of response.body) {
    if (!expected.subarray(offset, offset + chunk.length).equals(chunk)) throw new Error('anonymous_denial_unconfirmed');
    offset += chunk.length;
  }
  if (offset !== expected.length) throw new Error('anonymous_denial_unconfirmed');
}

export async function runCanary(input, { request = fetch, now = Date.now(), emit = () => {} } = {}) {
  const reconcile = input.operation === 'reconcile';
  const fields = reconcile ? ['expectedSha256', 'getUrl', 'operation'] : ['getUrl', 'operation', 'putUrl'];
  if ((!reconcile && input.operation !== 'probe') || Object.keys(input).sort().join() !== fields.join()) {
    throw new Error('invalid_input');
  }
  const get = signedRequest(input.getUrl, 'GetObject', now);
  const objectKey = get.pathname.slice(bucket.length + 2);
  const safe = { schema: 'lythaus-r2-synthetic-canary-v1', account, bucket, jurisdiction: 'eu', objectKey, bytes: size };
  const send = (url, init) => request(url, { ...init, credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(10000) });
  let digest = input.expectedSha256;
  let putStatus = null;
  if (reconcile) {
    if (typeof digest !== 'string' || !/^[a-f0-9]{64}$/.test(digest)) throw new Error('invalid_receipt_digest');
  } else {
    const put = signedRequest(input.putUrl, 'PutObject', now);
    if (put.pathname !== get.pathname || put.searchParams.get('X-Amz-Signature') === get.searchParams.get('X-Amz-Signature')) {
      throw new Error('operation_pair_rejected');
    }
    const payload = encryptedCanary();
    digest = sha256(payload);
    // The operator can reconcile this exact key even if the process dies after sending.
    await emit({ ...safe, state: 'prepared', sha256: digest });
    try {
      const res = await send(put, { method: 'PUT', headers: { 'If-None-Match': '*' }, body: payload });
      putStatus = res.status;
      await res.body?.cancel();
    } catch {
      // The signed GET below resolves a lost acknowledgement without another write.
    }
    if (putStatus !== null && putStatus >= 400 && putStatus < 500 && ![408, 429].includes(putStatus)) {
      throw new Error(putStatus === 412 ? 'object_already_exists' : 'conditional_put_refused');
    }
  }
  await readVerified(await send(get, { method: 'GET' }), digest);
  const anonymous = await send(new URL(get.pathname, origin), { method: 'GET' });
  await verifyAnonymousDenial(anonymous);
  return { ...safe, state: 'verified', operation: input.operation, sha256: digest, putStatus,
    verifiedAt: new Date().toISOString(), authenticatedGet: 200, anonymousGet: anonymous.status,
    lockEvidence: 'separate_provider_readback_required' };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 2 || process.stdin.isTTY) throw new Error('private_stdin_required');
    let input = '';
    for await (const chunk of process.stdin) {
      input += chunk;
      if (input.length > 16384) throw new Error('input_too_large');
    }
    const emit = receipt => new Promise((resolve, reject) =>
      process.stdout.write(JSON.stringify(receipt) + '\n', error => error ? reject(error) : resolve()));
    await emit(await runCanary(JSON.parse(input), { emit }));
  } catch (error) {
    const known = /^(private_stdin_required|input_too_large|invalid_input|target_rejected|signature_scope_rejected|signature_lifetime_or_credential_rejected|signature_outside_window|operation_pair_rejected|invalid_receipt_digest|object_already_exists|conditional_put_refused|authenticated_read_unconfirmed|ciphertext_length_mismatch|ciphertext_integrity_mismatch|anonymous_denial_unconfirmed)$/;
    console.error(JSON.stringify({ state: 'unverified', reason: known.test(error?.message) ? error.message : 'input_or_transport_failure' }));
    process.exitCode = 1;
  }
}
