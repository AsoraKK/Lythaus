import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join } from 'node:path';
import test from 'node:test';
import pg from 'pg';
import { uuidv7 } from '@lythaus/security';
import { deleteRecoverySource, writeRecoverySource } from '@lythaus/media/private-recovery';
import { createRecoveryService } from '../../apps/lythaus-erasure-recovery/src/service.ts';
import { reconcilePrivatePurge } from '../../apps/lythaus-erasure-recovery/src/erasure.ts';
import { loadApprovedMigrations } from '../ci/planetscale-migration-manifest.mjs';

const require = createRequire(import.meta.url);
const { Miniflare, convertV4MiniflareOptions } = createRequire(require.resolve('wrangler/package.json'))(
  'miniflare',
);
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const expectedStatuses = ['protected', 'pending', 'irrecoverable'];
const aad = Buffer.from('lythaus-private-recovery-disposable-v1');

function localUrl(variable, user) {
  const url = new URL(process.env[variable]);
  assert.equal(url.hostname, '127.0.0.1');
  assert.equal(url.pathname, '/lythaus_auth_test_erasure');
  assert.equal(url.username, user);
  assert.match(url.port, /^[0-9]+$/);
  return url;
}
function pgTool(name, args, url, input) {
  const bin = process.env.ERASURE_PG_TOOL_BIN || process.env.ERASURE_PG_BIN,
    container = process.env.ERASURE_PG_CONTAINER;
  let command, parameters;
  if (bin) {
    assert.ok(isAbsolute(bin));
    assert.ok(!container);
    command = join(bin, name);
    parameters = args;
  } else {
    assert.match(container, /^[a-f0-9]{64}$/);
    assert.equal(
      spawnSync('docker', ['port', container, '5432/tcp'], { encoding: 'utf8' }).stdout.trim(),
      '127.0.0.1:' + url.port,
    );
    command = 'docker';
    parameters = [
      'exec',
      '-i',
      '--env',
      'PGPASSWORD',
      '--env',
      'PGOPTIONS',
      '--env',
      'PGSSLMODE',
      container,
      name,
      ...args,
    ];
  }
  const environment = {
    ...process.env,
    PGPASSWORD: decodeURIComponent(url.password),
    PGOPTIONS: name === 'pg_dump' ? '-c default_transaction_read_only=on' : '',
    PGSSLMODE: 'disable',
  };
  const flags = args.includes('--version')
    ? []
    : ['--host', '127.0.0.1', '--port', bin ? url.port : '5432', '--username', 'postgres'];
  const result = spawnSync(command, [...parameters, ...flags], {
    env: environment,
    input,
    windowsHide: true,
    timeout: 60000,
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.status !== 0)
    throw new Error(name + '_fixture_failed_' + String(result.error?.code ?? result.status));
  return result.stdout;
}
function packageArchive(payload, key) {
  const iv = randomBytes(12),
    cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(aad);
  const encrypted = Buffer.concat([cipher.update(payload), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]);
}
function unpackArchive(bytes, key) {
  const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
  decipher.setAAD(aad);
  decipher.setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]);
}

test('encrypted destination-only logical restore preserves the private journal and held generations', async () => {
  const started = performance.now(),
    operator = localUrl('PLANETSCALE_PG17_TEST_DATABASE_URL', 'postgres');
  const coordinator = localUrl('ERASURE_COORDINATOR_TEST_URL', 'fixture_recovery');
  assert.equal(coordinator.port, operator.port);
  for (const binary of ['pg_dump', 'pg_restore'])
    assert.match(pgTool(binary, ['--version'], operator).toString(), /PostgreSQL\) 17\./);
  const root = new pg.Client({ connectionString: operator.href });

  const suffix = randomBytes(8).toString('hex');
  const dbs = ['source', 'restore'].map((kind) => 'lythaus_disposable_recovery_' + kind + '_' + suffix);
  const directory = mkdtempSync(join(tmpdir(), 'lythaus-journal-restore-'));
  const encryptKey = randomBytes(32),
    opened = [],
    created = [];
  let mf, sqlPool, receipt;
  const openDb = async (url) => {
    const client = new pg.Client({ connectionString: url.href });
    await client.connect();
    opened.push(client);
    return client;
  };
  const databaseUrl = (base, name) => {
    const url = new URL(base);
    url.pathname = '/' + name;
    return url;
  };
  async function openBuckets() {
    await mf?.dispose();
    mf = new Miniflare({
      ...convertV4MiniflareOptions({
        host: '127.0.0.1',
        workers: [
          {
            name: 'private-test-storage',
            modules: true,
            compatibilityDate: '2026-07-27',
            script: 'export default {fetch(){return new Response(null,{status:404});}}',
            r2Buckets: {
              SOURCE: 'source',
              VAULT: 'private-original',
              ARCHIVE: 'encrypted-archive',
              RESTORE: 'private-restore',
            },
            outboundService: () => {
              throw Error('external_network_forbidden');
            },
          },
        ],
      }),
      resourcePersistencePath: directory,
    });
    return Promise.all(
      ['SOURCE', 'VAULT', 'ARCHIVE', 'RESTORE'].map((name) => mf.getR2Bucket(name, 'private-test-storage')),
    );
  }
  try {
    await root.connect();
    const guard = (
      await root.query(`SELECT current_database() AS db,current_setting('cluster_name') AS cluster,
      current_setting('server_version_num')::integer / 10000 AS major, pg_is_in_recovery() AS replica`)
    ).rows[0];
    assert.deepEqual(guard, {
      db: 'lythaus_auth_test_erasure',
      cluster: 'disposable-erasure',
      major: 17,
      replica: false,
    });
    for (const name of dbs) {
      assert.match(name, /^lythaus_disposable_recovery_(source|restore)_[a-f0-9]{16}$/);
      await root.query('CREATE DATABASE ' + name + ' TEMPLATE template0');
      created.push(name);
    }
    const source = await openDb(databaseUrl(operator, dbs[0]));
    const restore = await openDb(databaseUrl(operator, dbs[1]));
    assert.equal(
      (await restore.query("SELECT to_regnamespace('private_recovery') AS schema")).rows[0].schema,
      null,
    );
    const migrations = loadApprovedMigrations({ committedOnly: true }).migrations;
    for (const m of migrations) await source.query(m.contents.toString('utf8'));
    await source.query(
      readFileSync('database/planetscale/proposals/new-core-private-recovery.sql.proposal', 'utf8'),
    );
    sqlPool = new pg.Pool({ connectionString: databaseUrl(coordinator, dbs[0]).href, max: 2 });
    let [original, vault, archive, privateDestination] = await openBuckets();
    const deps = {
      vault,
      sources: { approved: original, quarantine: original, exports: original },
      transaction: async (callback) => {
        const client = await sqlPool.connect();
        try {
          await client.query('BEGIN');
          const result = await callback(client);
          await client.query('COMMIT');
          return result;
        } catch (error) {
          await client.query('ROLLBACK');
          throw error;
        } finally {
          client.release();
        }
      },
    };
    const publicPort = createRecoveryService('public', deps),
      jobsPort = createRecoveryService('jobs', deps);
    const entries = [];
    for (const outcome of expectedStatuses) {
      const subjectId = uuidv7(),
        generation = uuidv7(),
        key = 'quarantine/' + subjectId + '/' + generation + '/g1',
        bytes = randomBytes(1024);
      await source.query('INSERT INTO identity.users(id) VALUES($1)', [subjectId]);
      await source.query(
        `INSERT INTO media.upload_sessions(id,user_id,object_key,content_type,expected_bytes,checksum_sha256,expires_at)
        VALUES($1,$2,$3,'image/png',$4,$5,clock_timestamp()+interval '1 hour')`,
        [generation, subjectId, key, bytes.length, hash(bytes)],
      );
      const ref = { subjectId, bucket: 'quarantine', key };
      const receipt = await writeRecoverySource(publicPort, ref, bytes, 'image/png');
      assert.equal(await deleteRecoverySource(jobsPort, ref), 'removed');
      assert.equal(await original.head(key), null);
      const row = (
        await source.query(
          "SELECT id,source_version,copy_version,key_tag,subject_tag,sha FROM private_recovery.objects WHERE key_tag=private_recovery.tag('key',$1)",
          [key],
        )
      ).rows[0];
      assert.equal(row.source_version, receipt.version);
      assert.equal(row.sha, hash(bytes));
      if (outcome !== 'protected') {
        await source.query(
          "UPDATE private_recovery.objects SET removed_at=clock_timestamp()-interval '25 hours' WHERE id=$1",
          [row.id],
        );
        if (outcome === 'irrecoverable') assert.equal(await reconcilePrivatePurge(deps, row.id), 'purged');
        else {
          const unacknowledged = new Proxy(vault, {
            get(target, prop) {
              if (prop === 'delete')
                return async () => {
                  throw Error('unconfirmed_fixture_delete');
                };
              const value = target[prop];
              return typeof value === 'function' ? value.bind(target) : value;
            },
          });
          await assert.rejects(
            reconcilePrivatePurge({ ...deps, vault: unacknowledged }, row.id),
            /unconfirmed_fixture_delete/,
          );
        }
      }
      const holdId = uuidv7();
      await source.query("INSERT INTO privacy.legal_holds(id,subject_id,reason) VALUES($1,$2,'synthetic')", [
        holdId,
        subjectId,
      ]);
      entries.push({ ref, row, bytes, holdId, outcome });
    }
    const descriptors = [];
    for (const entry of entries) {
      const copy = await vault.get(entry.row.id);
      if (entry.outcome === 'irrecoverable') {
        assert.equal(copy, null);
        continue;
      }
      assert.equal(copy.version, entry.row.copy_version);
      const bytes = Buffer.from(await copy.arrayBuffer());
      assert.deepEqual(bytes, entry.bytes);
      descriptors.push({
        id: entry.row.id,
        sourceVersion: entry.row.source_version,
        vaultVersion: copy.version,
        sha256: hash(bytes),
        size: bytes.length,
        base64: bytes.toString('base64'),
      });
    }
    const dump = pgTool('pg_dump', ['--format=custom', '--dbname', dbs[0]], operator);
    assert.equal(dump.subarray(0, 5).toString(), 'PGDMP');
    const manifest = {
      database: dbs[0],
      databaseSha256: hash(dump),
      dump: dump.toString('base64'),
      objects: descriptors,
    };
    const ciphertext = packageArchive(Buffer.from(JSON.stringify(manifest)), encryptKey);
    const archiveKey = uuidv7();
    const uploaded = await archive.put(archiveKey, ciphertext, {
      sha256: hash(ciphertext),
      onlyIf: new Headers({ 'If-None-Match': '*' }),
    });
    const uploadedVersion = uploaded.version;
    assert.ok(uploadedVersion);
    [original, vault, archive, privateDestination] = await openBuckets();
    const downloaded = await archive.get(archiveKey);
    assert.equal(downloaded.version, uploadedVersion);
    const wire = Buffer.from(await downloaded.arrayBuffer());
    assert.equal(hash(wire), hash(ciphertext));
    assert.throws(() => unpackArchive(wire, randomBytes(32)));
    const tamper = Buffer.from(wire);
    tamper[tamper.length - 1] ^= 1;
    assert.throws(() => unpackArchive(tamper, encryptKey));
    const recovered = JSON.parse(unpackArchive(wire, encryptKey));
    assert.equal(recovered.database, dbs[0]);
    assert.equal(recovered.objects.length, 2);
    const dbBytes = Buffer.from(recovered.dump, 'base64');
    assert.equal(hash(dbBytes), recovered.databaseSha256);
    assert.equal(hash(dbBytes), manifest.databaseSha256);
    pgTool('pg_restore', ['--exit-on-error', '--single-transaction', '--dbname', dbs[1]], operator, dbBytes);
    await restore.query('BEGIN READ ONLY');
    assert.equal((await restore.query('SHOW transaction_read_only')).rows[0].transaction_read_only, 'on');
    const sqlAcl = (
      await restore.query(`SELECT has_function_privilege('lythaus_privacy','privacy.erasure_hold_recovery_status(uuid)','EXECUTE') AS review,
      has_table_privilege('fixture_recovery','private_recovery.namespace','SELECT') AS secret`)
    ).rows[0];
    assert.deepEqual(sqlAcl, { review: true, secret: false });
    for (const entry of entries) {
      const { ref, row, holdId, outcome } = entry;
      const recoveredRow = (
        await restore.query(
          `SELECT id,source_version,copy_version,key_tag,subject_tag,sha,held,phase FROM private_recovery.objects
        WHERE key_tag=private_recovery.tag('key',$1) AND subject_tag=private_recovery.tag('subject',$2)`,
          [ref.key, ref.subjectId],
        )
      ).rows[0];
      assert.equal(recoveredRow.id, row.id);
      assert.deepEqual(recoveredRow.key_tag, row.key_tag);
      assert.deepEqual(recoveredRow.subject_tag, row.subject_tag);
      const states = (await restore.query('SELECT * FROM privacy.erasure_hold_recovery_status($1)', [holdId]))
        .rows[0];
      assert.deepEqual(states, Object.fromEntries(expectedStatuses.map((s) => [s, Number(s === outcome)])));
      if (outcome === 'irrecoverable') {
        assert.equal(recoveredRow.phase, 'purged');
        assert.equal(recoveredRow.sha, null);
        assert.equal(await privateDestination.head(row.id), null);
        continue;
      }
      const obj = recovered.objects.find((x) => x.id === row.id);
      assert.ok(obj);
      assert.equal(recoveredRow.phase, outcome === 'pending' ? 'purging' : 'removed');
      assert.equal(recoveredRow.held, outcome === 'protected');
      assert.equal(obj.sourceVersion, recoveredRow.source_version);
      assert.equal(obj.vaultVersion, recoveredRow.copy_version);
      assert.equal((await vault.head(row.id)).version, recoveredRow.copy_version);
      const bytes = Buffer.from(obj.base64, 'base64');
      assert.equal(hash(bytes), recoveredRow.sha);
      assert.equal(bytes.length, obj.size);
      assert.equal(obj.sha256, recoveredRow.sha);
      assert.deepEqual(bytes, entry.bytes);
      const copy = await privateDestination.put(row.id, bytes, {
        onlyIf: new Headers({ 'If-None-Match': '*' }),
        sha256: obj.sha256,
        customMetadata: { originalVersion: obj.sourceVersion, archivedVaultVersion: obj.vaultVersion },
      });
      assert.ok(copy.version);
      assert.notEqual(copy.version, obj.vaultVersion);
      const checked = await privateDestination.get(row.id);
      assert.equal(checked.version, copy.version);
      assert.equal(checked.customMetadata.originalVersion, row.source_version);
      assert.equal(checked.customMetadata.archivedVaultVersion, row.copy_version);
      assert.deepEqual(Buffer.from(await checked.arrayBuffer()), entry.bytes);
    }
    await restore.query('COMMIT');
    assert.equal((await restore.query('SELECT count(*)::int AS n FROM private_recovery.objects')).rows[0].n, 3);
    receipt = {
      migrations: migrations.length,
      dispositions: expectedStatuses.length,
      verifiedPrivateObjects: 2,
      protectedBytes: 1024,
      pendingBytes: 1024,
      originalVersionMappings: 2,
      restoredGenerationsDiffer: true,
      namespaceHmacMatched: true,
      wrongKeyAndTamperRejected: true,
      sourceAndRestoreDistinct: true,
      restoreWorkersEnabled: false,
    };
  } finally {
    encryptKey.fill(0);
    try {
      await mf?.dispose();
      await sqlPool?.end();
      await Promise.all(opened.map((c) => c.end()));
    } finally {
      try {
        for (const name of created.reverse()) {
          assert.ok(dbs.includes(name));
          await root.query('DROP DATABASE ' + name);
        }
        if (created.length) {
          const check = await root.query(
            'SELECT count(*)::integer AS remaining FROM pg_database WHERE datname=ANY($1::text[])',
            [dbs],
          );
          assert.equal(check.rows[0].remaining, 0);
        }
      } finally {
        await root.end();
        assert.equal(dirname(directory), tmpdir());
        assert.match(basename(directory), /^lythaus-journal-restore-/);
        rmSync(directory, { recursive: true });
        assert.equal(existsSync(directory), false);
      }
    }
  }
  console.log(
    'JOURNAL_RESTORE ' +
      JSON.stringify({
        ...receipt,
        disposableDatabasesRemoved: created.length,
        privateStorageRemoved: true,
        elapsedMs: Math.round(performance.now() - started),
      }),
  );
});
