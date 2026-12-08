import {
  type RecoveryDependencies,
  type Source,
  type Receipt,
  access,
  current,
  lockSubject,
  readObject,
  confirmWritten,
  sourceReference,
  fail,
} from './protocol.ts';

async function admitted(
  deps: RecoveryDependencies,
  ref: Source,
  row: Receipt,
  from: 'ready' | 'copying' | 'removed',
  to: 'copying' | 'deleting' | 'purging',
  version?: string,
) {
  return deps.transaction(async (client) => {
    await lockSubject(client, ref.subjectId);
    const prior = await current(client, row.id);
    if (prior.phase !== from || prior.held) return { row: prior, winner: false };
    const {
      rows: [next],
    } = await client.query<Receipt>(
      `UPDATE private_recovery.objects
      SET phase=$2,copy_version=coalesce(copy_version,$3),lease_until=clock_timestamp()+interval '1 minute',touched_at=clock_timestamp()
      WHERE id=$1 AND ($2<>'purging' OR removed_at<=clock_timestamp()-interval '24 hours') RETURNING *`,
      [row.id, to, version ?? null],
    );
    return { row: next ?? prior, winner: !!next };
  });
}
async function retryClaim(deps: RecoveryDependencies, ref: Source, row: Receipt) {
  return deps.transaction(async (client) => {
    await lockSubject(client, ref.subjectId);
    const { rowCount } = await client.query(
      `UPDATE private_recovery.objects SET lease_until=clock_timestamp()+interval '1 minute',touched_at=clock_timestamp()
      WHERE id=$1 AND phase=$2 AND lease_until<=clock_timestamp() AND (phase='purging' OR NOT held)`,
      [row.id, row.phase],
    );
    return !!rowCount;
  });
}
async function confirmedRemoval(deps: RecoveryDependencies, ref: Source, row: Receipt) {
  return deps.transaction(async (client) => {
    await lockSubject(client, ref.subjectId);
    await client.query(
      `UPDATE private_recovery.objects SET phase='removed',removed_at=clock_timestamp(),touched_at=clock_timestamp(),lease_until=NULL
      WHERE id=$1 AND phase='deleting'`,
      [row.id],
    );
    const now = await current(client, row.id);
    if (!['removed', 'purging', 'purged'].includes(now.phase)) fail('unconfirmed_source_removal');
    return now.held ? 'held' : 'removed';
  });
}
export async function eraseSource(deps: RecoveryDependencies, ref: Source): Promise<string> {
  let { row } = await access(deps, ref, 'erase');
  if (!row) fail('unknown_intent');
  const bucket = deps.sources[ref.bucket];
  if (row.phase === 'empty') {
    if (await bucket.head(ref.key)) fail('unattributed_source');
    return 'removed';
  }
  if (['removed', 'purging', 'purged'].includes(row.phase)) return row.held ? 'held' : 'removed';
  if (row.phase === 'writing') {
    await confirmWritten(deps, ref, row);
    row = await deps.transaction((client) => current(client, row!.id));
  }
  let deleteAdmitted = false;
  let observedCopy = row.copy_version;
  if (row.phase === 'ready') {
    if (row.held) return 'held';
    const origin = await readObject(bucket, ref.key, row, false, row.source_version);
    const admission = await admitted(deps, ref, row, 'ready', 'copying');
    row = admission.row;
    if (admission.winner) {
      const stored = await deps.vault.put(row.id, origin.bytes, {
        onlyIf: new Headers({ 'If-None-Match': '*' }),
        sha256: row.sha,
        customMetadata: { recoveryIntent: row.id, originalVersion: origin.version },
      });
      if (!stored?.version) fail('copy_write_unconfirmed');
      observedCopy = stored.version;
    }
  }
  if (row.phase === 'copying') {
    // An admitted PUT may still complete after an empty read. Only its one original caller issues it.
    const copy = await readObject(deps.vault, row.id, row, true, observedCopy ?? row.copy_version);
    const pinned = await deps.transaction(async (client) => {
      const {
        rows: [next],
      } = await client.query<Receipt>(
        `UPDATE private_recovery.objects SET copy_version=coalesce(copy_version,$2)
        WHERE id=$1 AND phase='copying' AND (copy_version IS NULL OR copy_version=$2) RETURNING *`,
        [row!.id, copy.version],
      );
      return next ?? (await current(client, row!.id));
    });
    if (pinned.copy_version !== copy.version) fail('changed_copy_version');
    if (pinned.held) return 'held';
    if ((await bucket.head(ref.key))?.version !== pinned.source_version) fail('changed_source_version');
    const admission = await admitted(deps, ref, pinned, 'copying', 'deleting', copy.version);
    row = admission.row;
    deleteAdmitted = admission.winner;
  }
  if (row.phase !== 'deleting') {
    if (row.held) return 'held';
    if (['removed', 'purging', 'purged'].includes(row.phase)) return 'removed';
    fail('unconfirmed_admission');
  }
  const source = await bucket.head(ref.key);
  if (source) {
    if (row.held) return 'held';
    if (source.version !== row.source_version) fail('changed_source_version');
    if (!deleteAdmitted && !(await retryClaim(deps, ref, row))) fail('deletion_in_progress');
    await readObject(deps.vault, row.id, row, true, row.copy_version);
    if ((await bucket.head(ref.key))?.version !== row.source_version) fail('changed_source_version');
    await bucket.delete(ref.key);
  }
  if (await bucket.head(ref.key)) fail('source_remove_unconfirmed');
  await readObject(deps.vault, row.id, row, true, row.copy_version);
  return confirmedRemoval(deps, ref, row);
}

export async function reconcilePrivatePurge(deps: RecoveryDependencies, id: string): Promise<string> {
  let row = await deps.transaction((client) => current(client, id));
  if (row.phase === 'purged') return 'purged';
  if (row.held) return 'held';
  if (!row.source_key || !row.subject) fail('missing_receipt');
  const ref = {
    key: row.source_key,
    subjectId: row.subject,
    bucket: row.bucket,
    family: '',
    generation: '',
    run: null,
  };
  let winner = false;
  if (row.phase === 'removed') {
    if (await deps.sources[row.bucket].head(ref.key)) fail('source_reappeared');
    await readObject(deps.vault, id, row, true, row.copy_version);
    const admission = await admitted(deps, ref, row, 'removed', 'purging');
    row = admission.row;
    winner = admission.winner;
  }
  if (row.phase === 'purged') return 'purged';
  if (row.held) return 'held';
  if (row.phase !== 'purging') return 'deferred';
  const copy = await deps.vault.head(id);
  if (copy) {
    if (copy.version !== row.copy_version || copy.customMetadata?.recoveryIntent !== id)
      fail('changed_copy_version');
    if (!winner && !(await retryClaim(deps, ref, row))) return 'pending';
    await deps.vault.delete(id);
  }
  if (await deps.vault.head(id)) fail('purge_unconfirmed');
  await deps.transaction(async (client) => {
    await lockSubject(client, ref.subjectId);
    await client.query(
      `UPDATE private_recovery.objects SET phase='purged',touched_at=clock_timestamp(),lease_until=NULL,source_key=NULL,
      subject=NULL,sha=NULL,size=NULL,source_version=NULL,copy_version=NULL,metadata=NULL,content_type=NULL
      WHERE id=$1 AND phase='purging'`,
      [id],
    );
    await client.query(
      "UPDATE private_recovery.hold_objects SET disposition='irrecoverable' WHERE object_id=$1 AND disposition='pending'",
      [id],
    );
  });
  return 'purged';
}

export async function sweepRecoveryCopies(deps: RecoveryDependencies) {
  const { rows } = await deps.transaction((client) =>
    client.query<Receipt>(`WITH candidates AS (
    SELECT id FROM private_recovery.objects
    WHERE ((phase='removed' AND NOT held AND removed_at<=clock_timestamp()-interval '24 hours')
      OR (phase='purging' AND lease_until<=clock_timestamp())
      OR (phase IN ('writing','copying','deleting') AND touched_at<=clock_timestamp()-interval '5 minutes'))
    AND (inspected_at IS NULL OR inspected_at<=clock_timestamp()-interval '1 minute')
    ORDER BY inspected_at NULLS FIRST,touched_at,id LIMIT 64 FOR UPDATE SKIP LOCKED
    ) UPDATE private_recovery.objects o SET inspected_at=clock_timestamp() FROM candidates c WHERE o.id=c.id RETURNING o.*`),
  );
  let purged = 0,
    unresolved = 0;
  for (const row of rows) {
    try {
      if (row.phase === 'purging' || row.phase === 'removed') {
        if ((await reconcilePrivatePurge(deps, row.id)) === 'purged') purged++;
      } else {
        if (!row.source_key || !row.subject) fail('missing_receipt');
        const ref = sourceReference('jobs', 'erase', {
          bucket: row.bucket,
          key: row.source_key,
          subjectId: row.subject,
        });
        if (row.phase === 'writing') await confirmWritten(deps, ref, row);
        else await eraseSource(deps, ref);
      }
    } catch {
      unresolved++;
    }
  }
  if (unresolved) throw new Error('private_purge_unresolved');
  return { purged };
}
