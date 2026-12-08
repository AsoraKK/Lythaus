export type RecoveryBucket = 'quarantine' | 'approved' | 'exports';
export interface RecoveryReference {
  bucket: RecoveryBucket;
  key: string;
  subjectId: string;
}
export interface RecoveryService {
  fetch(input: Request): Promise<Response>;
}
export const recoveryByteLimit = 16 * 1024 * 1024;
export const retainedExportPrefix = 'new-core/retained-exports-v1/';

export function retainedExportKey(subjectId: string, requestId: string, manifestId: string): string {
  return `${retainedExportPrefix}${subjectId}/${requestId}/${manifestId}.json`;
}

export async function verifyRetainedExport(
  object: { size: number; body: ReadableStream },
  digest: string,
): Promise<Uint8Array> {
  if (object.size > recoveryByteLimit) throw new Error('privacy_export_unverified');
  const bytes = new Uint8Array(await new Response(object.body).arrayBuffer());
  const actual = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  const hex = Array.from(actual, value => value.toString(16).padStart(2,'0')).join('');
  if (bytes.length !== object.size || hex !== digest) throw new Error('privacy_export_unverified');
  return bytes;
}

async function request(
  service: RecoveryService | undefined,
  action: string,
  ref: RecoveryReference,
  bytes?: Uint8Array,
  contentType?: string,
  metadata?: Record<string, string>,
) {
  if (!service) throw new Error('recovery_service_unavailable');
  if (bytes && bytes.byteLength > recoveryByteLimit) throw new Error('recovery_size_unverified');
  const headers = new Headers({
    'x-source-bucket': ref.bucket,
    'x-source-key': ref.key,
    'x-source-subject': ref.subjectId,
  });
  if (bytes) {
    headers.set('content-type', contentType!);
    headers.set('x-source-metadata', JSON.stringify(metadata ?? {}));
  }
  const response = await service.fetch(
    new Request('https://erasure-recovery.internal/' + action, {
      method: 'POST',
      headers,
      body: bytes ? new Uint8Array(bytes) : undefined,
    }),
  );
  if (!response.ok) throw new Error('recovery_operation_unconfirmed');
  return (await response.json()) as { version?: string; sha256?: string; state?: string };
}

export async function writeRecoverySource(
  service: RecoveryService | undefined,
  ref: RecoveryReference,
  bytes: Uint8Array,
  contentType: string,
  metadata?: Record<string, string>,
): Promise<{ version: string; sha256: string }> {
  const result = await request(service, 'write', ref, bytes, contentType, metadata);
  if (!result.version || !result.sha256) throw new Error('recovery_write_unconfirmed');
  return { version: result.version, sha256: result.sha256 };
}

export async function findRecoverySource(
  service: RecoveryService | undefined,
  ref: RecoveryReference,
): Promise<{ version: string; sha256: string } | null> {
  const result = await request(service, 'lookup', ref);
  if (result.state === 'unwritten') return null;
  if (!result.version || !result.sha256) throw new Error('recovery_lookup_unconfirmed');
  return { version: result.version, sha256: result.sha256 };
}

export async function deleteRecoverySource(
  service: RecoveryService | undefined,
  ref: RecoveryReference,
): Promise<'removed' | 'held'> {
  const result = await request(service, 'erase', ref);
  if (result.state !== 'removed' && result.state !== 'held') throw new Error('recovery_delete_unconfirmed');
  return result.state;
}
