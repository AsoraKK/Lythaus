import { query, transaction, type DatabaseClient, type HyperdriveBinding } from '@lythaus/db';
import type { R2Bucket } from '@lythaus/cloudflare-env';
import { uuidv7 } from '@lythaus/security';
import { findRecoverySource, writeRecoverySource, recoveryByteLimit, retainedExportKey, retainedExportPrefix, verifyRetainedExport, type RecoveryService } from '@lythaus/media/private-recovery';
import { sha256Hex } from '../../../packages/authenticity/src/forensics.ts';

export async function lockExportPublication(client: DatabaseClient, subjectId: string, requestId: string) {
  const current = await client.query<{state:string}>(`SELECT state FROM privacy.requests
    WHERE id = $1 AND subject_id = $2 AND request_type = 'export' FOR UPDATE`, [requestId, subjectId]);
  if (!current.rows[0]) throw new Error('privacy_export_request_not_found');
  if (!['received','processing','completed'].includes(current.rows[0].state)) throw new Error('privacy_export_request_unavailable');
  const account = await client.query<{status:string;deleted_at:Date|null}>(
    'SELECT status, deleted_at FROM identity.users WHERE id = $1 FOR NO KEY UPDATE', [subjectId]);
  if (account.rows[0]?.status !== 'active' || account.rows[0].deleted_at !== null) throw new Error('privacy_export_account_unavailable');
  return current.rows[0].state;
}

export async function storePrivateExportObject(service: RecoveryService | undefined, subjectId: string, requestId: string, bytes: Uint8Array) {
  const ref = {bucket:'exports' as const, subjectId, key:`exports/${subjectId}/${requestId}/g1.json`};
  const existing = await findRecoverySource(service, ref);
  if (existing) return existing;
  try {
    return await writeRecoverySource(service, ref, bytes, 'application/json');
  } catch (error) {
    const committed = await findRecoverySource(service, ref);
    if (!committed) throw error;
    return committed;
  }
}

type ExportManifest = {
  id: string;
  object_key: string;
  package_hash: string;
  unexpired: boolean;
  version: string | null;
};

export async function prepareExportPublication(
  db: HyperdriveBinding,
  bucket: R2Bucket,
  service: RecoveryService | undefined,
  retainOriginals: boolean,
  subjectId: string,
  requestId: string,
  bytes: Uint8Array,
): Promise<{objectKey: string; packageHash: string; version?: string}> {
  if (!service && retainOriginals && bytes.byteLength > recoveryByteLimit) throw new Error('privacy_export_unverified');
  const hash = !service && retainOriginals ? await sha256Hex(bytes) : null;
  const reservation = await transaction(db, async client => {
    const state = await lockExportPublication(client, subjectId, requestId);
    const {rows: [manifest]} = await client.query<ExportManifest & {multiple: boolean; any_retained: boolean}>(`
      SELECT m.id, m.package_hash, m.object_key, m.expires_at > clock_timestamp() AS unexpired,
        count(*) OVER () > 1 AS multiple, bool_or(starts_with(m.object_key,$2)) OVER () AS any_retained,
        (SELECT e.metadata->>'version' FROM privacy.request_events e
          WHERE e.request_id=m.request_id AND e.event_type='completed' ORDER BY e.id LIMIT 1) AS version
      FROM privacy.export_manifests m WHERE m.request_id=$1 ORDER BY m.expires_at DESC LIMIT 1`, [requestId,retainedExportPrefix]);
    const reservations = await client.query<{manifest_id:string; sha256:string}>(`
      SELECT metadata->>'manifestId' AS manifest_id, metadata->>'sha256' AS sha256 FROM privacy.request_events
        WHERE request_id=$1 AND event_type='retained_export_reserved' LIMIT 2`, [requestId]);
    if (manifest?.any_retained || reservations.rows.length) {
      const claim = reservations.rows[0];
      if (!manifest || manifest.multiple || reservations.rows.length !== 1 || claim.manifest_id !== manifest.id
        || claim.sha256 !== manifest.package_hash || manifest.object_key !== retainedExportKey(subjectId, requestId, manifest.id))
        throw new Error('privacy_export_manifest_unreconciled');
      return {manifest, completed:state === 'completed'};
    }
    if (state === 'completed') {
      if (!manifest) throw new Error('privacy_export_manifest_unreconciled');
      return {manifest, completed:true};
    }
    if (!hash) return null;
    if (manifest) throw new Error('privacy_export_manifest_unreconciled');
    const id = uuidv7();
    const key = retainedExportKey(subjectId, requestId, id);
    await client.query(`INSERT INTO privacy.export_manifests(id,request_id,object_key,package_hash,expires_at)
      VALUES ($1,$2,$3,$4,clock_timestamp()+interval '7 days')`, [id, requestId, key, hash]);
    await client.query(`INSERT INTO privacy.request_events(id,request_id,event_type,metadata)
      VALUES ($1,$2,'retained_export_reserved',jsonb_build_object('manifestId',$3::text,'sha256',$4::text,'bytes',$5::integer))`,
    [uuidv7(),requestId,id,hash,bytes.byteLength]);
    return {manifest: {id, object_key:key, package_hash:hash, unexpired:true, version:null}, completed:false};
  });
  if (!reservation) {
    const stored = await storePrivateExportObject(service, subjectId, requestId, bytes);
    return {objectKey:`exports/${subjectId}/${requestId}/g1.json`, packageHash:stored.sha256};
  }

  const {manifest, completed} = reservation;
  const {object_key:objectKey, package_hash:packageHash} = manifest;
  if (!objectKey.startsWith(retainedExportPrefix)) {
    if (manifest.unexpired) {
      const generation = await findRecoverySource(service, {bucket:'exports', key:objectKey, subjectId});
      if (generation?.sha256 !== packageHash) throw new Error('privacy_export_manifest_unreconciled');
    }
    return {objectKey:`exports/${subjectId}/${requestId}/g1.json`, packageHash};
  }
  if (!manifest.unexpired) {
    if (!completed) throw new Error('privacy_export_reservation_expired');
    return {objectKey, packageHash};
  }

  let object = await bucket.get(objectKey);
  if (!object) {
    if (completed || hash !== packageHash) throw new Error('privacy_export_unverified');
    try {
      await bucket.put(objectKey, bytes, {
        onlyIf:new Headers({'If-None-Match':'*'}), sha256:hash,
        httpMetadata:{contentType:'application/json'}, customMetadata:{manifestId:manifest.id},
      });
    } catch {
      // Independently read a conditional PUT whose reply may have been lost.
    }
    object = await bucket.get(objectKey);
  }
  if (!object || !('version' in object) || typeof object.version !== 'string' || !object.version ||
      !('customMetadata' in object) || (object.customMetadata as Record<string,string> | undefined)?.manifestId !== manifest.id ||
      (completed && object.version !== manifest.version)) throw new Error('privacy_export_unverified');
  await verifyRetainedExport(object, packageHash);
  return {objectKey, packageHash, version:object.version};
}

export async function deferRetainedExportErasure(
  db: HyperdriveBinding, bucket: R2Bucket | undefined, subjectId: string, requestId: string,
) {
  const generations = await query<{export_id:string; manifest_id:string; closed:boolean}>(db, `
    SELECT r.id AS export_id, e.metadata->>'manifestId' AS manifest_id,
      EXISTS (SELECT FROM privacy.request_events c WHERE c.request_id=r.id AND c.event_type='retained_export_reconciled'
        AND c.metadata->>'manifestId'=e.metadata->>'manifestId' AND c.metadata->>'sha256'=e.metadata->>'sha256'
        AND c.metadata->>'disposition'='purged' AND length(c.metadata->>'sourceVersion')>0
        AND NOT EXISTS (SELECT FROM privacy.request_events published WHERE published.request_id=r.id AND published.event_type='completed'
          AND published.metadata->>'objectKey'=($2::text||r.subject_id||'/'||r.id||'/'||(e.metadata->>'manifestId')||'.json')
          AND published.metadata->>'version' IS DISTINCT FROM c.metadata->>'sourceVersion')) AS closed
    FROM privacy.requests r JOIN privacy.request_events e ON e.request_id=r.id
    WHERE r.subject_id=$1 AND r.request_type='export' AND e.event_type='retained_export_reserved'`, [subjectId,retainedExportPrefix]);
  const manifests = await query(db,`SELECT 1 FROM privacy.requests r JOIN privacy.export_manifests m ON m.request_id=r.id
    WHERE r.subject_id=$1 AND starts_with(m.object_key,$2) LIMIT 1`,[subjectId,retainedExportPrefix]);
  let pending = Boolean(manifests.rowCount) || generations.rows.some(row => !row.closed);
  if (!pending) {
    for (const row of generations.rows) {
      if (!bucket || await bucket.head(retainedExportKey(subjectId,row.export_id,row.manifest_id))) {
        pending = true;
        break;
      }
    }
  }
  if (!pending) return false;
  await transaction(db, async client => {
    const request = await client.query("SELECT id FROM privacy.requests WHERE id=$1 AND subject_id=$2 AND request_type='delete' FOR UPDATE", [requestId,subjectId]);
    if (request.rowCount !== 1) throw new Error('privacy_delete_request_not_found');
    await client.query("UPDATE privacy.requests SET state='processing' WHERE id=$1 AND state<>'completed'", [requestId]);
    await client.query(`INSERT INTO privacy.request_events(id,request_id,event_type)
      SELECT $1,$2,'private_storage_reconciliation_pending'
      WHERE NOT EXISTS(SELECT FROM privacy.request_events WHERE request_id=$2 AND event_type='private_storage_reconciliation_pending')`, [uuidv7(),requestId]);
  });
  return true;
}
