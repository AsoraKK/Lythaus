// Disposable coordinator. All target buckets, callbacks and SQL sessions are injected by the rehearsal.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

const SIZE_LIMIT = 16 * 1024 * 1024;
export const digest = bytes => createHash('sha256').update(bytes).digest('hex');

async function snapshot(object) {
  if (!object?.version || !Number.isSafeInteger(object.size) || object.size < 0 || object.size > SIZE_LIMIT) {
    throw new Error('unverifiable_object');
  }
  const bytes = Buffer.from(await object.arrayBuffer());
  if (bytes.length !== object.size) throw new Error('unverifiable_object_length');
  return { bytes, size: bytes.length, version: object.version, sha: digest(bytes), metadata: object.customMetadata };
}
async function entry(client, id) {
  const {rows:[row]} = await client.query('SELECT * FROM recovery_trial.intents WHERE id=$1', [id]);
  if (!row) throw new Error('unknown_intent');
  return row;
}
async function subjectTransaction(client, subject, work) {
  await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
  try {
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended('subject:' || $1,0))", [subject]);
    const result = await work();
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}
async function withIntent(client, id, work) {
  // Dedicated session for this test. A production pool must never return a session with this lock.
  await client.query("SELECT pg_advisory_lock(hashtextextended('intent:' || $1,0))", [id]);
  try { return await work(await entry(client, id)); }
  finally { await client.query("SELECT pg_advisory_unlock(hashtextextended('intent:' || $1,0))", [id]); }
}
async function stickyHold(client, row) {
  await client.query(`UPDATE recovery_trial.intents SET held=true WHERE id=$1 AND NOT held
    AND (EXISTS (SELECT FROM privacy.legal_holds WHERE subject_id=$2 AND active)
      OR EXISTS (SELECT FROM recovery_trial.hold_intake WHERE subject=$2 AND applied_at IS NULL))`, [row.id,row.subject]);
  return (await entry(client,row.id)).held;
}
export async function recordHoldRequest(client, id, subject) {
  return subjectTransaction(client, subject, async () => {
    await client.query('INSERT INTO recovery_trial.hold_intake(id,subject) VALUES($1,$2) ON CONFLICT(id) DO NOTHING', [id,subject]);
    if (!(await client.query('SELECT FROM recovery_trial.hold_intake WHERE id=$1 AND subject=$2',[id,subject])).rowCount) {
      throw new Error('hold_request_subject_mismatch');
    }
  });
}
export async function applyHoldRequest(client, id) {
  const {rows:[request]} = await client.query('SELECT subject FROM recovery_trial.hold_intake WHERE id=$1',[id]);
  if (!request) throw new Error('missing_hold_intake');
  return subjectTransaction(client, request.subject, async () => {
    const pending = await client.query('SELECT 1 FROM recovery_trial.hold_intake WHERE id=$1 AND applied_at IS NULL',[id]);
    if (pending.rowCount) {
      await client.query("INSERT INTO privacy.legal_holds(id,subject_id,reason) VALUES($1,$2,'synthetic hold')",[id,request.subject]);
      await client.query('UPDATE recovery_trial.hold_intake SET applied_at=clock_timestamp() WHERE id=$1',[id]);
    }
  });
}
export async function overdueReconciliation(client) {
  const {rows} = await client.query(`SELECT id,
    CASE phase WHEN 'cleaning' THEN 'private_purge' WHEN 'admitted' THEN 'source_delete' ELSE 'private_upload' END AS operation
    FROM recovery_trial.intents WHERE
      (phase='cleaning' AND cleanup_started_at <= clock_timestamp() - interval '5 minutes') OR
      (phase='admitted' AND delete_started_at <= clock_timestamp() - interval '5 minutes') OR
      (phase='copying' AND put_started_at <= clock_timestamp() - interval '5 minutes')
    ORDER BY id`);
  return rows;
}
function verify(snapshot, row, pin) {
  if (snapshot.metadata?.intent !== row.id || snapshot.metadata?.sourceVersion !== row.source_version ||
      snapshot.size !== row.size || snapshot.sha !== row.sha || !pin || snapshot.version !== pin) {
    throw new Error('recovery_receipt_mismatch');
  }
}

// The writer registry outlives the intent and makes the original key single-assignment across crashes.
export async function registerSource(client, source, {id, key, subject, bytes}, beforeReceipt = async () => {}) {
  await client.query('INSERT INTO recovery_trial.spent_keys(key_digest) VALUES($1)', [digest(key)]);
  const object = await source.put(key, bytes, {onlyIf:new Headers({'If-None-Match':'*'})});
  if (!object?.version) throw new Error('source_registration_unconfirmed');
  await beforeReceipt();
  await client.query(`INSERT INTO recovery_trial.intents(id,source_key,subject,source_version)
    VALUES($1,$2,$3,$4)`, [id,key,subject,object.version]);
  return object.version;
}
export async function erase(client, id, {source, vault, verifier, deleteOriginal, checkpoint = async () => {}}) {
  return withIntent(client, id, async row => {
    if (row.phase === 'removed') return row.held ? 'held' : 'removed';
    if (['cleaned','abandoned','cleaning'].includes(row.phase)) return row.phase;
    if (!(await client.query('SELECT 1 FROM recovery_trial.spent_keys WHERE key_digest=$1', [digest(row.source_key)])).rowCount) {
      throw new Error('unfenced_original');
    }
    const current = await source.head(row.source_key);
    if (current && current.version !== row.source_version) throw new Error('source_version_changed');
    if (!current && row.phase !== 'admitted') throw new Error('missing_original_without_delete_receipt');
    if (current && await subjectTransaction(client, row.subject, () => stickyHold(client,row))) return 'held';

    if (!row.sha) {
      const original = await snapshot(await source.get(row.source_key));
      if (original.version !== row.source_version) throw new Error('source_version_changed');
      await client.query("UPDATE recovery_trial.intents SET phase='copying', sha=$2,size=$3 WHERE id=$1",
        [id,original.sha,original.size]);
      row = await entry(client,id);
    }
    let archived = await vault.head(id);
    if (!archived) {
      if (row.copy_version || !current) throw new Error('pinned_recovery_copy_missing');
      if (row.put_started_at) throw new Error('private_upload_outcome_unknown');
      const original = await snapshot(await source.get(row.source_key));
      if (original.version !== row.source_version || original.sha !== row.sha || original.size !== row.size) {
        throw new Error('source_receipt_mismatch');
      }
      await checkpoint('before-copy');
      await client.query('UPDATE recovery_trial.intents SET put_started_at=clock_timestamp() WHERE id=$1',[id]);
      archived = await vault.put(id, original.bytes, {
        onlyIf:new Headers({'If-None-Match':'*'}), sha256:row.sha,
        customMetadata:{intent:id,sourceVersion:row.source_version},
      });
      await checkpoint('after-copy');
      if (!archived?.version) throw new Error('recovery_put_unconfirmed');
    } else if (!row.copy_version && !row.put_started_at) throw new Error('unattributed_recovery_copy');
    const copyVersion = row.copy_version ?? archived.version;
    await checkpoint('before-verification');
    verify(await snapshot(await verifier.get(id)), row, copyVersion);
    if (!row.copy_version) {
      await client.query('UPDATE recovery_trial.intents SET copy_version=$2,put_started_at=NULL WHERE id=$1', [id,copyVersion]);
      row = await entry(client,id);
    }
    if (current) {
      // R2 DELETE takes a key only. This final HEAD is safe only in the exclusive, permanently sealed namespace.
      await checkpoint('before-final-source-check');
      if ((await verifier.head(id))?.version !== row.copy_version) throw new Error('recovery_version_changed');
      if ((await source.head(row.source_key))?.version !== row.source_version) throw new Error('source_version_changed');
      const admitted = await subjectTransaction(client, row.subject, async () => {
        if (await stickyHold(client,row)) return false;
        await client.query(`UPDATE recovery_trial.intents SET phase='admitted',
          delete_started_at=coalesce(delete_started_at,clock_timestamp()) WHERE id=$1`, [id]);
        return true;
      });
      if (!admitted) return 'held';
      await deleteOriginal(row.source_key);
    }
    if (await source.head(row.source_key)) throw new Error('original_removal_unconfirmed');
    await subjectTransaction(client,row.subject,async () => {
      await stickyHold(client,row);
      await client.query("UPDATE recovery_trial.intents SET phase='removed', delete_started_at=NULL,resolved_at=clock_timestamp() WHERE id=$1", [id]);
    });
    return (await entry(client,id)).held ? 'held' : 'removed';
  });
}
export async function recoverPrivate(client, id, reader) {
  return withIntent(client, id, async row => {
    if (!row.held || !row.copy_version) throw new Error('held_receipt_required');
    const copy = await snapshot(await reader.get(id));
    verify(copy, row, row.copy_version);
    return copy.bytes;
  });
}
export async function cleanup(client, id, {source, vault, verifier, checkpoint = async () => {}}) {
  return withIntent(client, id, async row => {
    if (['cleaned','abandoned'].includes(row.phase)) return row.phase;
    if (!['copying','removed','cleaning'].includes(row.phase)) return 'deferred';
    if (row.phase !== 'cleaning') {
      if (await subjectTransaction(client, row.subject, () => stickyHold(client,row))) return 'held';
      const {rows:[age]} = await client.query(`SELECT clock_timestamp() >=
        coalesce(resolved_at,created_at) + interval '24 hours' AS due FROM recovery_trial.intents WHERE id=$1`, [id]);
      if (!age.due) return 'deferred';
      const original = await source.head(row.source_key);
      if (row.phase === 'removed' && original) throw new Error('ordinary_erasure_unconfirmed');
      if (row.phase === 'copying') {
        const preserved = await snapshot(await source.get(row.source_key));
        if (preserved.version !== row.source_version || preserved.sha !== row.sha) throw new Error('original_receipt_mismatch');
      }
      const copy = await verifier.get(id);
      if (copy) {
        // An abandoned failed copy may be cleaned only with a positively attributed object.
        if (row.phase === 'copying' && !row.copy_version) {
          if (!row.put_started_at || copy.customMetadata?.intent !== id ||
              copy.customMetadata?.sourceVersion !== row.source_version || !copy.version) {
            throw new Error('unknown_recovery_copy');
          }
          await client.query('UPDATE recovery_trial.intents SET copy_version=$2 WHERE id=$1', [id,copy.version]);
        } else verify(await snapshot(copy),row,row.copy_version);
      } else if (row.phase === 'removed' || row.copy_version) throw new Error('pinned_recovery_copy_missing');
      else if (row.put_started_at) return 'reconcile_pending_upload';
      const admitted = await subjectTransaction(client,row.subject,async () => {
        if (await stickyHold(client,row)) return false;
        await client.query(`UPDATE recovery_trial.intents SET abandoned=(phase='copying'),
          phase='cleaning',cleanup_started_at=clock_timestamp() WHERE id=$1`, [id]);
        return true;
      });
      if (!admitted) return 'held';
      row = await entry(client,id);
    }
    const head = await vault.head(id);
    if (head) {
      if (head.version !== row.copy_version || head.customMetadata?.intent !== id) throw new Error('cleanup_version_changed');
      await checkpoint('before-cleanup-delete');
      await vault.delete(id);
      await checkpoint('after-cleanup-delete');
    }
    if (await verifier.head(id)) throw new Error('cleanup_unconfirmed');
    await client.query(`UPDATE recovery_trial.intents SET phase=CASE WHEN abandoned THEN 'abandoned' ELSE 'cleaned' END,
      subject=NULL,source_key=NULL,source_version=NULL,copy_version=NULL,sha=NULL,size=NULL,
      put_started_at=NULL,delete_started_at=NULL,cleanup_started_at=NULL WHERE id=$1`, [id]);
    return (await entry(client,id)).phase;
  });
}
export async function installJournal(client) {
  const {rows:[target]} = await client.query("SELECT current_database() AS db,current_setting('cluster_name') AS name");
  assert.deepEqual(target,{db:'lythaus_auth_test_erasure',name:'disposable-erasure'});
  await client.query(`CREATE SCHEMA recovery_trial;
    REVOKE ALL ON SCHEMA recovery_trial FROM PUBLIC;
    CREATE TABLE recovery_trial.spent_keys(key_digest text PRIMARY KEY);
    CREATE TABLE recovery_trial.hold_intake(id uuid PRIMARY KEY, subject uuid NOT NULL REFERENCES identity.users(id),
      received_at timestamptz NOT NULL DEFAULT clock_timestamp(), applied_at timestamptz);
    CREATE TABLE recovery_trial.intents(
      id uuid PRIMARY KEY, source_key text UNIQUE, subject uuid REFERENCES identity.users(id),
      source_version text, copy_version text, size integer, sha text, held boolean NOT NULL DEFAULT false,
      put_started_at timestamptz, delete_started_at timestamptz, cleanup_started_at timestamptz,
      abandoned boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      resolved_at timestamptz, phase text NOT NULL DEFAULT 'fresh' CHECK
        (phase IN ('fresh','copying','admitted','removed','cleaning','cleaned','abandoned')));
    CREATE INDEX ON recovery_trial.intents(subject);
    CREATE FUNCTION recovery_trial.latch_hold() RETURNS trigger LANGUAGE plpgsql AS $body$
    BEGIN
      PERFORM pg_advisory_xact_lock(hashtextextended('subject:' || NEW.subject_id::text,0));
      IF EXISTS (SELECT FROM recovery_trial.intents WHERE subject=NEW.subject_id AND phase='cleaning') THEN
        RAISE EXCEPTION 'private purge unresolved; retry hold immediately after reconciliation' USING ERRCODE='55P03';
      END IF;
      UPDATE recovery_trial.intents SET held=true WHERE subject=NEW.subject_id AND phase NOT IN ('cleaning','cleaned','abandoned');
      RETURN NULL;
    END $body$;
    CREATE TRIGGER record_activated_hold AFTER INSERT OR UPDATE OF active,subject_id ON privacy.legal_holds
      FOR EACH ROW WHEN (NEW.active) EXECUTE FUNCTION recovery_trial.latch_hold();`);
}
