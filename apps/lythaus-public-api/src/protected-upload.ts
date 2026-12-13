import { query, type HyperdriveBinding } from '@lythaus/db';
import type { EnvBindings } from '@lythaus/cloudflare-env';
import { createPresignedPutUrl } from '@lythaus/media';
import { deleteRecoverySource, writeRecoverySource } from '@lythaus/media/private-recovery';
import { readBoundedRequestBody, UploadIntegrityError, verifyStandardUploadBytes } from '../../../packages/media/src/standard-upload.ts';

type Family = 'alpha' | 'beta';
type UploadEnv = EnvBindings & { DB_APP_FRESH: HyperdriveBinding };

export async function prepareCaseUpload(request: Request, env: UploadEnv, family: Family, subjectId: string, caseId: string, contentType: 'image/png' | 'image/jpeg') {
  if (!env.MEDIA_QUARANTINE) throw new Error(family + '_upload_unavailable');
  const url = new URL(request.url);
  const managed = Boolean(env.ERASURE_RECOVERY) && url.searchParams.get('uploadTransport') === 'protected-v1';
  const key = `quarantine/${subjectId}/${caseId}${managed ? '/g1' : ''}`;
  const originalKey = `${family}-original/${subjectId}/${caseId}/${env.ERASURE_RECOVERY ? 'g1' : '1'}`;
  if (managed) {
    url.pathname += '/' + caseId + '/bytes';
    url.search = '';
    return { key, originalKey, url: url.href, expiresAt: new Date(Date.now() + 600_000).toISOString() };
  }
  if (!env.R2_ACCOUNT_ID || !env.R2_ACCESS_KEY_ID || !env.R2_SECRET_ACCESS_KEY || !env.MEDIA_QUARANTINE_BUCKET) {
    throw new Error(family + '_upload_unavailable');
  }
  const signed = await createPresignedPutUrl({ accountId: env.R2_ACCOUNT_ID, bucket: env.MEDIA_QUARANTINE_BUCKET, key,
    contentType, accessKeyId: env.R2_ACCESS_KEY_ID, secretAccessKey: env.R2_SECRET_ACCESS_KEY, expiresInSeconds: 600 });
  return { key, originalKey, ...signed };
}

export async function receiveCaseBytes(request: Request, env: UploadEnv, family: Family, subjectId: string, caseId: string): Promise<Response> {
  const reply = (body: unknown, status: number) => Response.json(body, { status, headers: { 'cache-control': 'private, no-store' } });
  const purpose = 'authenticity_' + family;
  const result = await query<{ object_key: string; expected_bytes: number; checksum_sha256: string; content_type: string }>(env.DB_APP_FRESH,
    `SELECT s.object_key, s.expected_bytes, s.checksum_sha256, s.content_type FROM media.upload_sessions s
       JOIN identity.users u ON u.id=s.user_id
      WHERE s.id=$1 AND s.user_id=$2 AND s.purpose=$3 AND s.status='pending' AND s.expires_at>clock_timestamp()
        AND u.status='active' AND u.deleted_at IS NULL`, [caseId, subjectId, purpose]);
  const session = result.rows[0];
  if (!session || session.object_key !== `quarantine/${subjectId}/${caseId}/g1`) return reply({ error: 'upload_session_invalid' }, 409);
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== session.content_type) {
    return reply({ error: 'unsupported_media_type' }, 415);
  }
  try {
    const bytes = await readBoundedRequestBody(request, Math.min(Number(session.expected_bytes), 10 * 1024 * 1024));
    await verifyStandardUploadBytes({ size: bytes.byteLength, body: new Response(bytes).body! }, session);
    await storeUploadBytes(env, subjectId, caseId, purpose, session, bytes);
  } catch (error) {
    if (error instanceof UploadIntegrityError) return reply({ error: error.message }, 400);
    if (error instanceof Error && error.message === 'media_size_limit_exceeded') return reply({ error: 'media_size_exceeded' }, 413);
    throw error;
  }
  return reply({ uploadSessionId: caseId, status: 'stored' }, 201);
}

export async function storeUploadBytes(env: UploadEnv, subjectId: string, sessionId: string, purpose: string,
  session: { object_key: string; checksum_sha256: string; content_type: string }, bytes: Uint8Array) {
  if (session.object_key !== `quarantine/${subjectId}/${sessionId}/g1`) throw new Error('upload_session_invalid');
  await writeRecoverySource(env.ERASURE_RECOVERY, { bucket: 'quarantine', key: session.object_key, subjectId }, bytes, session.content_type,
    { uploadSessionId: sessionId, checksumSha256: session.checksum_sha256 });
  const result = await query(env.DB_APP_FRESH,
    `UPDATE media.upload_sessions SET observed_bytes=$1
      WHERE id=$2 AND user_id=$3 AND purpose=$4 AND object_key=$5 AND status='pending' AND expires_at>clock_timestamp()
        AND EXISTS (SELECT FROM identity.users u WHERE u.id=$3 AND u.status='active' AND u.deleted_at IS NULL)
      RETURNING id`, [bytes.byteLength, sessionId, subjectId, purpose, session.object_key]);
  if (result.rowCount !== 1) throw new Error('upload_session_changed');
}

export async function saveCaseOriginal(env: UploadEnv, family: Family, subjectId: string, caseId: string, key: string,
  bytes: Uint8Array, contentType: string) {
  const bucket = env.MEDIA_QUARANTINE;
  if (!bucket) throw new Error(family + '_upload_unavailable');
  if (key === `${family}-original/${subjectId}/${caseId}/g1`) {
    const receipt = await writeRecoverySource(env.ERASURE_RECOVERY, { bucket: 'quarantine', key, subjectId }, bytes, contentType);
    const object = await bucket.head(key);
    if (!object || !('version' in object) || object.version !== receipt.version) throw new Error('upload_object_conflict');
    return object;
  }
  if (key !== `${family}-original/${subjectId}/${caseId}/1`) throw new Error('upload_object_conflict');
  const stored = await bucket.put(key, bytes, { onlyIf: { etagDoesNotMatch: '*' }, httpMetadata: { contentType } });
  if (stored) return stored;
  const existing = await bucket.get(key);
  if (!existing || existing.size !== bytes.length) throw new Error('upload_object_conflict');
  const previous = await readBoundedRequestBody({ headers: new Headers(), body: existing.body }, bytes.length);
  if (previous.length !== bytes.length || previous.some((byte, i) => byte !== bytes[i])) throw new Error('upload_object_conflict');
  return existing;
}

export async function removeUploadGeneration(env: UploadEnv, subjectId: string, key: string) {
  if (!env.ERASURE_RECOVERY || !key.endsWith('/g1')) return 'preserved';
  return deleteRecoverySource(env.ERASURE_RECOVERY, { bucket: 'quarantine', key, subjectId });
}

export async function cleanupAcceptedUpload(env: UploadEnv, subjectId: string, key: string) {
  try {
    if (await removeUploadGeneration(env, subjectId, key) === 'removed') return {};
  } catch {
    // The case and its upload session have already committed. Retain the key for reconciliation.
  }
  return { sourceCleanup: 'pending' };
}
