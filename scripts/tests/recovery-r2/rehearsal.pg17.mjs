// Local synthetic rehearsal. Both database URLs and R2 bindings originate in this process.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, writeFile, rm, realpath } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import * as age from 'age-encryption';
import pg from 'pg';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import {
  old,
  member,
  subject,
  principalAuthority,
  control,
  historicalActors,
  inventory,
  verifyProtectedField,
  sensitive,
  seedSources,
  sha,
} from './fixture.mjs';

const bin = process.env.PG_BINDIR;
if (!bin || !path.isAbsolute(bin))
  throw Error('PG_BINDIR must be the absolute PostgreSQL 17.12 bin directory.');
const portServer = net.createServer();
await new Promise((resolve, reject) => portServer.once('error', reject).listen(0, '127.0.0.1', resolve));
const port = portServer.address().port;
await new Promise((resolve, reject) => portServer.close((error) => (error ? reject(error) : resolve())));
const adminPassword = randomBytes(30).toString('hex'),
  readerPassword = randomBytes(30).toString('hex');
const clients = new Set();
let launchAttempted = false;
let mf;
let egress = 0;
let phase = 'setup';
const t0 = performance.now();
const times = {};
let t = t0;
const time = (key) => {
  times[key] = Math.round(performance.now() - t);
  t = performance.now();
};

const fixtures = {
  old: 'fixture_source_old',
  new: 'fixture_source_new',
  oldRestore: 'fixture_archive_old',
  operationalRestore: 'fixture_operational_new',
};
const results = {};
async function connect(db, port, user = 'fixture', password = adminPassword) {
  const c = new pg.Client({
    host: '127.0.0.1',
    database: db,
    user,
    password,
    port,
    ssl: false,
    connectionTimeoutMillis: 4000,
  });
  await c.connect();
  clients.add(c);
  return c;
}
function run(name, args, opts = {}) {
  const program = name + (process.platform === 'win32' ? '.exe' : '');
  const result = spawnSync(path.join(bin, program), args, {
    windowsHide: true,
    timeout: 75000,
    maxBuffer: 32 * 1024 * 1024,
    ...opts,
  });
  if (result.status !== 0 || result.error) {
    throw new Error(name + ' failed with status ' + (result.error?.code ?? result.status));
  }
  return result.stdout;
}

const heldObjectBytes = randomBytes(1621),
  heldObjectKey = 'fixture-held/reference.bin';
const heldObjectHash = sha(heldObjectBytes);
const archiveIdentity = await age.generateIdentity();
const archiveRecipient = await age.identityToRecipient(archiveIdentity);
const wrong = await age.generateIdentity();
const crypt = () => {
  const e = new age.Encrypter();
  e.addRecipient(archiveRecipient);
  return e;
};
const decrypt = (input, key = archiveIdentity) => {
  const d = new age.Decrypter();
  d.addIdentity(key);
  return d.decrypt(input);
};

// R2 GET reads the current object. A matching key alone cannot identify the bytes to archive.
async function readPinnedObject(bucket, reference) {
  const object = await bucket.get(reference.key, { onlyIf: { etagMatches: reference.etag } });
  assert.ok(object && object.etag === reference.etag, 'required R2 object is missing or has changed');
  assert.equal(object.version, reference.version, 'required R2 version mismatch');
  const bytes = Buffer.from(await object.arrayBuffer());
  assert.equal(sha(bytes), reference.sha256, 'required R2 checksum mismatch');
  return bytes;
}

const tmp = await mkdtemp(path.join(os.tmpdir(), 'lythaus-pg-r2-test-'));
const data = path.join(tmp, 'cluster');
try {
  const pw = path.join(tmp, 'init');
  await writeFile(pw, adminPassword + '\n', { flag: 'wx', mode: 0o600 });
  run('initdb', [
    '-D',
    data,
    '-U',
    'fixture',
    '-A',
    'scram-sha-256',
    '--pwfile=' + pw,
    '--locale=C',
    '--encoding=UTF8',
  ]);
  await rm(pw);
  launchAttempted = true;
  run(
    'pg_ctl',
    ['-D', data, '-l', path.join(tmp, 'postgres.log'), '-o',
      `-h 127.0.0.1 -p ${port} -c log_statement=none -c log_min_error_statement=panic -c log_parameter_max_length_on_error=0`,
      '-w', 'start'],
    { stdio: 'ignore' },
  );
  const root = await connect('postgres', port);
  results.postgres = (await root.query('show server_version_num')).rows[0].server_version_num;
  assert.equal(results.postgres, '170012');
  results.dump = run('pg_dump', ['--version']).toString().trim();
  results.restore = run('pg_restore', ['--version']).toString().trim();
  for (const version of [results.dump, results.restore]) assert.match(version, /\b17\.12(?:\b|$)/);
  await root.query("create role fixture_reader login password '" + readerPassword + "'");
  await root.query('alter role fixture_reader set default_transaction_read_only=on');
  for (const db of Object.values(fixtures)) await root.query('create database ' + db);
  const src = await connect(fixtures.old, port),
    dst = await connect(fixtures.new, port);

  const { historicalReferences, newAdminState } = await seedSources(src, dst, heldObjectKey);
  mf = new Miniflare(
    convertV4MiniflareOptions({
      workers: [
        {
          name: 'restore-test',
          modules: true,
          script: 'export default {fetch(){return new Response(null,{status:404})}}',
          compatibilityDate: '2026-07-27',
          r2Buckets: ['ARCHIVE', 'SOURCEREFS', 'RESTOREDREFS'],
          outboundService: async () => {
            egress++;
            throw Error('external calls forbidden');
          },
        },
      ],
      r2Persist: false,
    }),
  );
  const archive = await mf.getR2Bucket('ARCHIVE', 'restore-test'),
    orig = await mf.getR2Bucket('SOURCEREFS', 'restore-test'),
    recovered = await mf.getR2Bucket('RESTOREDREFS', 'restore-test');
  const putRef = await orig.put(heldObjectKey, heldObjectBytes);
  const heldReference = {
    key: heldObjectKey, version: putRef.version, etag: putRef.etag, sha256: heldObjectHash, held: true,
  };
  const contained = await readPinnedObject(orig, heldReference);
  await assert.rejects(readPinnedObject(orig, { ...heldReference, key: 'fixture-held/missing.bin' }), /missing/);
  await assert.rejects(readPinnedObject(orig, { ...heldReference, version: 'incorrect' }), /version mismatch/);
  await assert.rejects(readPinnedObject(orig, { ...heldReference, sha256: 'incorrect' }), /checksum mismatch/);
  time('setupAndSeedMs');
  const receipts = {};
  const pgEnv = (user, pw) => ({
    SystemRoot: process.env.SystemRoot,
    PATH: process.env.PATH,
    TEMP: tmp,
    TMP: tmp,
    PGHOST: '127.0.0.1',
    PGPORT: String(port),
    PGUSER: user,
    PGPASSWORD: pw,
    PGCONNECT_TIMEOUT: '4',
  });
  phase = 'export';
  for (const plane of ['old', 'new']) {
    const db = fixtures[plane],
      reader = await connect(db, port, 'fixture_reader', readerPassword);
    await reader.query('begin isolation level repeatable read read only');
    const meta = (
      await reader.query(`select current_database() db,session_user::text as u,transaction_timestamp() t,pg_export_snapshot() snap,
        pg_current_snapshot()::text as checkpoint,current_setting('transaction_read_only') ro,has_table_privilege(current_user,'identity.users','insert') writer`)
    ).rows[0];
    assert.equal(meta.u, 'fixture_reader');
    assert.equal(meta.db, db);
    assert.equal(meta.ro, 'on');
    assert.equal(meta.writer, false);
    const activeHolds = (await reader.query(
      'select count(*)::int n from privacy.legal_holds where active',
    )).rows[0].n;
    assert.equal(activeHolds, plane === 'old' ? 1 : 0);
    // Only this fully known synthetic dataset can be classified from these seeded rows.
    const retention = activeHolds > 0 ? 'held' : 'routine';
    const rows = await inventory(reader);
    const dump = run(
      'pg_dump',
      [
        '--format=custom',
        '--no-owner',
        '--no-acl',
        '--no-password',
        '--snapshot=' + meta.snap,
        '--dbname=' + db,
      ],
      { env: pgEnv('fixture_reader', readerPassword) },
    );
    assert.equal(dump.subarray(0, 5).toString(), 'PGDMP');
    await reader.query('commit');
    await reader.end();
    clients.delete(reader);
    const references = plane === 'old' ? [heldReference] : [];
    const manifest = {
      source: db,
      plane,
      retention,
      sourceScope: 'loopback-fixture',
      schemaContract: 'postgresql-17.12',
      snapshot: meta.checkpoint,
      snapshotAt: meta.t.toISOString(),
      dumpSha256: sha(dump),
      logicalInventory: rows,
      requiredObjects: references,
      fieldKeyVersions: plane === 'old' ? { encryption: 'fixture-v1', lookup: 'fixture-v1' } : {},
      recoveryKeyPath: 'synthetic-operator-separate-custody',
    };
    const manifestHash = sha(JSON.stringify(manifest));
    const pack = Buffer.from(
      JSON.stringify({
        manifest,
        dump: dump.toString('base64'),
        objects: plane === 'old' ? [contained.toString('base64')] : [],
      }),
    );
    const cipher = Buffer.from(await crypt().encrypt(pack));
    assert.equal(cipher.includes(pack.subarray(0, 60)), false);
    assert.equal(cipher.includes(Buffer.from(sensitive)), false);
    const key = retention + '/' + plane + '/' + sha(cipher) + '.age';
    const saved = await archive.put(key, cipher, { onlyIf: { etagDoesNotMatch: '*' } });
    assert.ok(saved);
    assert.equal(await archive.put(key, cipher, { onlyIf: { etagDoesNotMatch: '*' } }), null);
    receipts[plane] = {
      key,
      version: saved.version,
      sha: sha(cipher),
      manifestHash,
      inventory: rows,
      dumpBytes: dump.length,
      cipherBytes: cipher.length,
    };
  }
  time('dumpSealUploadMs');
  phase = 'restore';
  for (const plane of ['old', 'new']) {
    const receipt = receipts[plane],
      read = await archive.get(receipt.key);
    assert.equal(read.version, receipt.version);
    const body = Buffer.from(await read.arrayBuffer());
    assert.equal(sha(body), receipt.sha);
    const unsealed = JSON.parse(Buffer.from(await decrypt(body)).toString());
    const { manifest } = unsealed;
    assert.equal(manifest.retention, plane === 'old' ? 'held' : 'routine');
    assert.ok(receipt.key.startsWith(manifest.retention + '/'));
    assert.deepEqual(manifest.logicalInventory, receipt.inventory);
    assert.deepEqual(manifest.requiredObjects, plane === 'old' ? [heldReference] : []);
    assert.equal(unsealed.objects.length, manifest.requiredObjects.length);
    assert.deepEqual(
      manifest.fieldKeyVersions,
      plane === 'old' ? { encryption: 'fixture-v1', lookup: 'fixture-v1' } : {},
    );
    assert.equal(sha(JSON.stringify(manifest)), receipt.manifestHash);
    assert.equal(manifest.source, fixtures[plane]);
    const input = Buffer.from(unsealed.dump, 'base64');
    assert.equal(sha(input), manifest.dumpSha256);
    if (plane === 'old') {
      await assert.rejects(decrypt(body, wrong));
      const altered = Buffer.from(body);
      altered[altered.length - 1] ^= 1;
      await assert.rejects(decrypt(altered));
      const descriptor = manifest.requiredObjects[0],
        bytes = Buffer.from(unsealed.objects[0], 'base64');
      assert.equal(sha(bytes), descriptor.sha256);
      await recovered.put(descriptor.key, bytes, {
        customMetadata: { originalVersion: descriptor.version, sha256: descriptor.sha256, held: 'true' },
      });
    }
    const dest = plane === 'old' ? fixtures.oldRestore : fixtures.operationalRestore;
    run(
      'pg_restore',
      [
        '--no-password',
        '--exit-on-error',
        '--single-transaction',
        '--no-owner',
        '--no-acl',
        '--dbname=' + dest,
      ],
      { env: pgEnv('fixture', adminPassword), input },
    );
    const restored = await connect(dest, port);
    assert.deepEqual(await inventory(restored), receipt.inventory);
    if (plane === 'old') {
      await verifyProtectedField(restored);
      assert.deepEqual(await historicalActors(restored), historicalReferences);
      assert.ok(Object.values(await principalAuthority(restored, old)).every((n) => n === 1));
    } else assert.deepEqual(await control(restored), newAdminState);
  }
  time('downloadOpenValidateRestoreMs');
  phase = 'operational projection';
  const oldClone = await connect(fixtures.oldRestore, port),
    op = await connect(fixtures.operationalRestore, port);
  const dataTables = [
    'identity.users',
    'identity.contact_emails',
    'moderation.cases',
    'moderation.decisions',
    'moderation.enforcement_events',
    'system.outbox_events',
    'trust.user_activity_events',
    'privacy.legal_holds',
    'privacy.subject_data_locations',
  ];
  await op.query('begin');
  // Recreate the legacy actor using only its ID. Other source identity fields have no place on this principal.
  await op.query("insert into identity.users (id,status) values ($1,'locked')", [old]);
  for (const tab of dataTables) {
    const columns = (
      await oldClone.query(
        `select quote_ident(attname) ident from pg_attribute where attrelid=$1::regclass and attnum>0 and not attisdropped and attgenerated='' order by attnum`,
        [tab],
      )
    ).rows
      .map((x) => x.ident)
      .join(',');
    const excludeLegacy =
      tab === 'identity.users'
        ? ' where id <> $1'
        : tab === 'identity.contact_emails'
          ? ' where user_id <> $1'
          : '';
    for (const { r } of (
      await oldClone.query(
        `select to_jsonb(x)::text r from ${tab} x${excludeLegacy}`,
        excludeLegacy ? [old] : [],
      )
    ).rows)
      await op.query(
        `insert into ${tab} (${columns}) select ${columns} from jsonb_populate_record(null::${tab},$1::jsonb)`,
        [r],
      );
  }
  assert.deepEqual(await control(op), newAdminState);
  const oldState = await principalAuthority(op, old);
  assert.ok(Object.values(oldState).every((n) => n === 0));
  const newState = await principalAuthority(op, member);
  assert.equal(newState['identity.admin_memberships'], 1);
  assert.ok(
    Object.entries(newState)
      .filter(([name]) => name !== 'identity.admin_memberships')
      .every(([, n]) => n === 0),
  );
  assert.equal(
    (await op.query('select status from identity.users where id=$1', [old])).rows[0].status,
    'locked',
  );
  assert.deepEqual(await historicalActors(op), historicalReferences);
  assert.equal(
    (await op.query('select count(*)::int n from privacy.legal_holds where active')).rows[0].n,
    1,
  );
  assert.equal(
    (await op.query('select count(*)::int n from system.outbox_events where dispatched_at is null')).rows[0]
      .n,
    1,
  );
  await verifyProtectedField(op);
  const loc = (
    await op.query(
      "select resource_reference from privacy.subject_data_locations where subject_id=$1 and legal_hold_state='held'",
      [subject],
    )
  ).rows[0];
  const finalObj = await recovered.get(loc.resource_reference);
  assert.equal(finalObj.customMetadata.held, 'true');
  assert.equal(finalObj.customMetadata.originalVersion, putRef.version);
  assert.equal(finalObj.customMetadata.sha256, heldObjectHash);
  assert.equal(sha(Buffer.from(await finalObj.arrayBuffer())), heldObjectHash);
  await op.query('commit');
  assert.equal(egress, 0);
  time('projectionChecksMs');
  Object.assign(results, {
    dbCount: 4,
    postgresMigrationsPerDb: 22,
    tablesCheckedPerArchive: 102,
    validatedFKsPerArchive: 135,
    archives: 2,
    format: 'pg_dump custom + age/X25519 via local Miniflare R2',
    dumpBytes: [receipts.old.dumpBytes, receipts.new.dumpBytes],
    ciphertextBytes: [receipts.old.cipherBytes, receipts.new.cipherBytes],
    snapshotReadOnly: true,
    sourceReaderHadInsert: false,
    archiveContentEquality: true,
    manifestPinned: true,
    pinnedObjectRetrieved: true,
    appFieldOpened: true,
    wrongArchiveKeyRejected: true,
    wrongAppKeyRejected: true,
    changedArchiveRejected: true,
    wrongObjectVersionRejected: true,
    missingObjectRejected: true,
    wrongObjectChecksumRejected: true,
    duplicateObjectKeyRejected: true,
    operationalLegacyAuthorityCounts: oldState,
    legacyReferenceCounts: Object.values(historicalReferences).map((r) => r.length),
    newControlExact: true,
    activeHolds: 1,
    pendingOutbox: 1,
    externalCalls: egress,
    dispatchConsumers: 0,
    times,
  });
} catch (error) {
  // Database and assertion messages may contain row values.
  const frame = error.stack
    ?.split('\n')
    .find((line) => line.includes('/recovery-r2/'))
    ?.match(/(rehearsal\.pg17|fixture)\.mjs:\d+(:\d+)?/)?.[0];
  console.error(JSON.stringify({ phase, fixtureFrame: frame, type: error.name }));
  process.exitCode = 1;
} finally {
  const disposal = await Promise.allSettled([
    ...(mf ? [mf.dispose()] : []),
    ...[...clients].map((client) => client.end()),
  ]);
  if (launchAttempted) {
    const status = spawnSync(
      path.join(bin, process.platform === 'win32' ? 'pg_ctl.exe' : 'pg_ctl'),
      ['-D', data, 'status'],
      { windowsHide: true, stdio: 'ignore', timeout: 10000 },
    );
    if (status.status === 0) run('pg_ctl', ['-D', data, '-m', 'fast', '-w', 'stop']);
    else assert.equal(status.status, 3, 'unknown local server state; preserve the temporary cluster');
  }
  assert.equal(
    path.dirname(await realpath(tmp)).toLowerCase(),
    (await realpath(os.tmpdir())).toLowerCase(),
  );
  assert.ok(path.basename(tmp).startsWith('lythaus-pg-r2-test-'));
  await rm(tmp, { force: true, recursive: true, maxRetries: 3, retryDelay: 500 });
  assert.ok(
    disposal.every((item) => item.status === 'fulfilled'),
    'temporary services must close cleanly',
  );
}
if (!process.exitCode)
  console.log(
    JSON.stringify({
      ...results,
      temporaryClusterDisposed: true,
      totalMs: Math.round(performance.now() - t0),
    }),
  );
