import { retainedExportKey, retainedExportPrefix, verifyRetainedExport } from '@lythaus/media/private-recovery';

const catalog = `
  WITH reservations AS (
    SELECT e.request_id, e.metadata->>'manifestId' AS manifest_id, e.metadata->>'sha256' AS expected_hash,
      e.metadata->>'bytes' AS expected_size
    FROM privacy.request_events e WHERE e.event_type='retained_export_reserved'
  ), manifests AS (
    SELECT m.id::text AS manifest_id, m.request_id, m.object_key, m.package_hash
    FROM privacy.export_manifests m WHERE starts_with(m.object_key,$1)
  )
  SELECT r.id AS request_id, r.subject_id, coalesce(s.manifest_id,m.manifest_id) AS manifest_id,
    s.request_id IS NOT NULL AS reserved, m.object_key, s.expected_hash, s.expected_size, m.package_hash,
    EXISTS (SELECT FROM privacy.legal_holds h WHERE h.subject_id=r.subject_id AND h.active) AS held,
    EXISTS (SELECT FROM privacy.request_events c WHERE c.request_id=r.id AND c.event_type='retained_export_reconciled'
      AND c.metadata->>'manifestId'=s.manifest_id AND c.metadata->>'sha256'=s.expected_hash
      AND c.metadata->>'disposition'='purged' AND length(c.metadata->>'sourceVersion')>0
      AND NOT EXISTS (SELECT FROM privacy.request_events p WHERE p.request_id=r.id AND p.event_type='completed'
        AND p.metadata->>'objectKey'=($1||r.subject_id||'/'||r.id||'/'||s.manifest_id||'.json')
        AND p.metadata->>'version' IS DISTINCT FROM c.metadata->>'sourceVersion')) AS reconciled,
    (SELECT c.metadata->>'version' FROM privacy.request_events c WHERE c.request_id=r.id AND c.event_type='completed'
      AND c.metadata->>'objectKey'=($1||r.subject_id||'/'||r.id||'/'||s.manifest_id||'.json') ORDER BY c.id LIMIT 1) AS version
  FROM reservations s FULL JOIN manifests m ON s.request_id=m.request_id AND s.manifest_id=m.manifest_id
  JOIN privacy.requests r ON r.id=coalesce(s.request_id,m.request_id) ORDER BY r.id,manifest_id`;

// The caller supplies a read-only catalog session and a private reader. No credentials or storage keys are returned.
export async function inspectRetainedExportInventory(client, bucket, pageSize = 1000) {
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 1000) throw new Error('invalid_inventory_page_size');
  await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
  let rows;
  try {
    ({rows} = await client.query(catalog,[retainedExportPrefix]));
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }

  const listed = new Set(), cursors = new Set();
  let cursor, pages = 0;
  do {
    const page = await bucket.list({prefix:retainedExportPrefix,limit:pageSize,cursor})
      .catch(() => { throw new Error('storage_inventory_list_unavailable'); });
    pages++;
    if (!Array.isArray(page.objects) || typeof page.truncated !== 'boolean') throw new Error('incomplete_storage_inventory');
    for (const {key} of page.objects) {
      if (!key.startsWith(retainedExportPrefix) || listed.has(key)) throw new Error('storage_inventory_changed');
      listed.add(key);
    }
    cursor = page.truncated ? page.cursor : undefined;
    if (page.truncated && (!cursor || cursors.has(cursor))) throw new Error('incomplete_storage_inventory');
    if (cursor) cursors.add(cursor);
  } while (cursor);

  const counts = {pages, listed:listed.size, reservations:0, missingManifests:0, manifestsWithoutReservation:0,
    uncertainPuts:0, missingPublished:0, verifiedPublished:0, verifiedUnpublished:0, verifiedHeld:0,
    integrityDiscrepancies:0, changedDuringObservation:0, reconciledAbsent:0, reconciledStillPresent:0, unregisteredObjects:0};
  const known = new Set();
  for (const row of rows) {
    const key = retainedExportKey(row.subject_id,row.request_id,row.manifest_id);
    if (known.has(key)) throw new Error('duplicate_inventory_generation');
    known.add(key);
    if (!row.reserved) {
      counts.manifestsWithoutReservation++;
      continue;
    }
    counts.reservations++;
    if (!row.object_key && !row.reconciled) counts.missingManifests++;
    const object = await bucket.get(key).catch(() => { throw new Error('storage_inventory_read_unavailable'); });
    if (Boolean(object) !== listed.has(key)) counts.changedDuringObservation++;
    if (row.reconciled) {
      if (object || row.object_key) counts.reconciledStillPresent++;
      else counts.reconciledAbsent++;
      continue;
    }
    if (!object) {
      if (row.version) counts.missingPublished++;
      else counts.uncertainPuts++;
      continue;
    }
    const hash = row.expected_hash;
    if (!hash || !/^[a-f0-9]{64}$/.test(hash) || !object.version || !/^\d+$/.test(row.expected_size ?? '') || object.size !== Number(row.expected_size) ||
        object.customMetadata?.manifestId !== row.manifest_id || (row.object_key && row.object_key !== key) ||
        (row.package_hash && row.package_hash !== hash) || (row.version && row.version !== object.version)) {
      counts.integrityDiscrepancies++;
      continue;
    }
    try { await verifyRetainedExport(object,hash); }
    catch (error) {
      if (error.message !== 'privacy_export_unverified') throw new Error('storage_inventory_read_unavailable');
      counts.integrityDiscrepancies++;
      continue;
    }
    if (row.version) counts.verifiedPublished++;
    else counts.verifiedUnpublished++;
    if (row.held) counts.verifiedHeld++;
  }
  for (const key of listed) if (!known.has(key)) counts.unregisteredObjects++;
  return counts;
}
