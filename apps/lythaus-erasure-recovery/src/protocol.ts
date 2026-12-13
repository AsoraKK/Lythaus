import { uuidv7 } from '@lythaus/security';
import { recoveryByteLimit, type RecoveryReference } from '@lythaus/media/private-recovery';
import type { Client } from 'pg';

interface Stored {
  version: string;
  size: number;
  customMetadata?: Record<string, string>;
  httpMetadata?: { contentType?: string };
}
interface StoredBody extends Stored {
  body: ReadableStream<Uint8Array>;
}
export interface Bucket {
  head(key: string): Promise<Stored | null>;
  get(key: string): Promise<StoredBody | null>;
  put(key: string, bytes: Uint8Array, options: Record<string, unknown>): Promise<Stored | null>;
  delete(key: string): Promise<void>;
}
export interface RecoveryDependencies {
  transaction<T>(operation: (client: Client) => Promise<T>): Promise<T>;
  sources: Record<RecoveryReference['bucket'], Bucket>;
  vault: Bucket;
}
export interface Source extends RecoveryReference {
  family: string;
  generation: string;
  run: string | null;
}
export interface Receipt {
  id: string;
  phase: 'writing' | 'empty' | 'ready' | 'copying' | 'deleting' | 'removed' | 'purging' | 'purged';
  bucket: Source['bucket'];
  source_key: string | null;
  subject: string | null;
  source_version: string | null;
  copy_version: string | null;
  sha: string;
  size: number;
  content_type: string;
  metadata: Record<string, string>;
  held: boolean;
}
export function fail(reason: string): never {
  throw new Error(reason);
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export function sourceReference(actor: 'public' | 'jobs', action: string, ref: RecoveryReference): Source {
  const [family, subject, generation, fourth, fifth, ...extra] = ref.key.split('/');
  if (!uuid.test(ref.subjectId) || subject !== ref.subjectId || !uuid.test(generation) || extra.length)
    fail('unknown_generation');
  const bucket = family === 'approved' ? 'approved' : family === 'exports' ? 'exports' : 'quarantine';
  const jobFamily = ['approved', 'exports', 'beta-display'].includes(family);
  if (!jobFamily && !['quarantine', 'alpha-original', 'beta-original'].includes(family))
    fail('unknown_generation');
  if (
    bucket !== ref.bucket ||
    (actor === 'public' && jobFamily) ||
    (actor === 'jobs' && action === 'write' && !jobFamily)
  )
    fail('wrong_source_capability');
  if (
    family === 'beta-display'
      ? !uuid.test(fourth) || fifth !== 'g1.png'
      : fifth !== undefined ||
        fourth !== (family === 'approved' ? 'g1.webp' : family === 'exports' ? 'g1.json' : 'g1')
  )
    fail('unknown_generation');
  return { ...ref, family, generation, run: family === 'beta-display' ? fourth : null };
}
export async function boundedBytes(
  stream: ReadableStream<Uint8Array> | null,
  expected?: number,
): Promise<Uint8Array> {
  if (
    !stream ||
    (expected !== undefined && (!Number.isSafeInteger(expected) || expected < 0 || expected > recoveryByteLimit))
  )
    fail('size_unverified');
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > recoveryByteLimit || (expected !== undefined && size > expected)) {
        await reader.cancel();
        fail('size_unverified');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  if (expected !== undefined && size !== expected) fail('size_unverified');
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.byteLength;
  }
  return bytes;
}
async function digest(bytes: Uint8Array) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (v) =>
    v.toString(16).padStart(2, '0'),
  ).join('');
}
function ordered(metadata: Record<string, string>) {
  return JSON.stringify(Object.entries(metadata).sort(([a], [b]) => a.localeCompare(b)));
}
function receipt(row: Receipt) {
  if (!row.source_version) fail('unverified_source');
  return { version: row.source_version, sha256: row.sha };
}
type Material = { bytes: Uint8Array; sha: string; contentType: string; metadata: Record<string, string> };
async function own(client: Client, ref: Source, writing: boolean) {
  const {
    rows: [r],
  } = await client.query('SELECT private_recovery.owner_matches($1,$2,$3,$4,$5,$6) AS yes', [
    ref.family,
    ref.generation,
    ref.subjectId,
    ref.key,
    ref.run,
    writing,
  ]);
  if (!r.yes) fail('unverified_source_owner');
}
export async function lockSubject(client: Client, id: string) {
  await client.query('SELECT private_recovery.subject_lock($1)', [id]);
}
export async function current(client: Client, id: string) {
  const {
    rows: [row],
  } = await client.query<Receipt>('SELECT * FROM private_recovery.objects WHERE id=$1 FOR UPDATE', [id]);
  if (!row) fail('unknown_intent');
  return row;
}
export async function access(
  deps: RecoveryDependencies,
  ref: Source,
  action: 'write' | 'lookup' | 'erase',
  material?: Material,
) {
  return deps.transaction(async (client) => {
    await lockSubject(client, ref.subjectId);
    const {
      rows: [row],
    } = await client.query<Receipt>(
      `SELECT * FROM private_recovery.objects WHERE bucket=$1 AND key_tag=private_recovery.tag('key',$2)
      AND subject_tag=private_recovery.tag('subject',$3) FOR UPDATE`,
      [ref.bucket, ref.key, ref.subjectId],
    );
    if (row) return { row, first: false };
    await own(client, ref, action === 'write');
    if (action === 'lookup') return { row: undefined, first: false };
    const {
      rows: [created],
    } = await client.query<Receipt>(
      `INSERT INTO private_recovery.objects
      (id,bucket,key_tag,subject_tag,source_key,subject,sha,size,content_type,metadata,phase)
      VALUES($1,$2,private_recovery.tag('key',$3),private_recovery.tag('subject',$4),$3,$4::uuid,$5,$6,$7,$8,$9) RETURNING *`,
      [
        uuidv7(),
        ref.bucket,
        ref.key,
        ref.subjectId,
        material?.sha,
        material?.bytes.length,
        material?.contentType,
        material?.metadata,
        action === 'erase' ? 'empty' : 'writing',
      ],
    );
    if (action === 'write') await client.query('SELECT private_recovery.attach_active_holds($1)', [created.id]);
    return { row: created, first: true };
  });
}
export async function readObject(
  bucket: Bucket,
  key: string,
  row: Receipt,
  archived: boolean,
  pin: string | null,
) {
  const value = await bucket.get(key);
  if (!value?.version || (pin && value.version !== pin) || value.size !== row.size) fail('unverified_object');
  const expected: Record<string, string> = archived
    ? { recoveryIntent: row.id, originalVersion: row.source_version! }
    : { ...row.metadata, recoveryIntent: row.id };
  if (
    ordered(value.customMetadata ?? {}) !== ordered(expected) ||
    (!archived && value.httpMetadata?.contentType !== row.content_type)
  )
    fail('object_owner_mismatch');
  const bytes = await boundedBytes(value.body, row.size);
  if ((await digest(bytes)) !== row.sha) fail('object_hash_mismatch');
  return { version: value.version, bytes };
}
export async function confirmWritten(
  deps: RecoveryDependencies,
  ref: Source,
  row: Receipt,
  observedVersion = row.source_version,
) {
  const object = await readObject(deps.sources[ref.bucket], ref.key, row, false, observedVersion);
  return deps.transaction(async (client) => {
    await lockSubject(client, ref.subjectId);
    const entry = await current(client, row.id);
    if (entry.phase === 'writing') {
      await client.query(
        "UPDATE private_recovery.objects SET phase='ready',source_version=$2,touched_at=clock_timestamp() WHERE id=$1",
        [row.id, object.version],
      );
      await client.query(
        "UPDATE private_recovery.hold_objects SET disposition='protected' WHERE object_id=$1 AND disposition='pending'",
        [row.id],
      );
    } else if (entry.phase !== 'ready' || entry.source_version !== object.version) fail('source_sealed');
    return receipt(await current(client, row.id));
  });
}
export async function writeSource(
  deps: RecoveryDependencies,
  ref: Source,
  bytes: Uint8Array,
  contentType: string,
  metadata: Record<string, string>,
) {
  if (bytes.length > recoveryByteLimit || Object.hasOwn(metadata, 'recoveryIntent')) fail('invalid_material');
  const sha = await digest(bytes);
  const { row, first } = await access(deps, ref, 'write', { bytes, sha, contentType, metadata });
  if (
    !row ||
    !['writing', 'ready'].includes(row.phase) ||
    row.sha !== sha ||
    row.content_type !== contentType ||
    ordered(row.metadata) !== ordered(metadata)
  )
    fail('immutable_generation');
  if (first) {
    const stored = await deps.sources[ref.bucket].put(ref.key, bytes, {
      onlyIf: new Headers({ 'If-None-Match': '*' }),
      sha256: sha,
      httpMetadata: { contentType },
      customMetadata: { ...metadata, recoveryIntent: row.id },
    });
    if (!stored?.version) fail('source_write_unconfirmed');
    return confirmWritten(deps, ref, row, stored.version);
  }
  return confirmWritten(deps, ref, row);
}
export async function lookupSource(deps: RecoveryDependencies, ref: Source) {
  const { row } = await access(deps, ref, 'lookup');
  if (!row) {
    if (await deps.sources[ref.bucket].head(ref.key)) fail('unattributed_source');
    return { state: 'unwritten' };
  }
  if (!['writing', 'ready'].includes(row.phase)) fail('source_sealed');
  return confirmWritten(deps, ref, row);
}
