import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire, builtinModules } from 'node:module';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { tmpdir } from 'node:os';
import pg from 'pg';
import { uuidv7 } from '@lythaus/security';
import { writeRecoverySource, findRecoverySource, deleteRecoverySource } from '@lythaus/media/private-recovery';
import { createRecoveryService } from '../../apps/lythaus-erasure-recovery/src/service.ts';
import { reconcilePrivatePurge, sweepRecoveryCopies } from '../../apps/lythaus-erasure-recovery/src/erasure.ts';

const require = createRequire(import.meta.url);
const { Miniflare, convertV4MiniflareOptions } = createRequire(require.resolve('wrangler/package.json'))(
  'miniflare',
);
const sample = Uint8Array.from([0, 255, 134, 1, 4, 128, 0, 16, 241, 252]);
const hash = (b) => createHash('sha256').update(b).digest('hex');
const reject = /recovery_operation_unconfirmed/;
const checkedUrl = (name) => {
  const url = new URL(process.env[name]);
  assert.equal(url.hostname, '127.0.0.1');
  assert.equal(url.pathname, '/lythaus_auth_test_erasure');
  return url.href;
};
function intercept(bucket, name, hook) {
  return new Proxy(bucket, {
    get(target, property) {
      const value = target[property];
      return typeof value === 'function'
        ? (...args) => (property === name ? hook(value.bind(target), ...args) : value.apply(target, args))
        : value;
    },
  });
}

test('private coordinator on separate committed transactions and local persistent R2', async (t) => {
  const root = new pg.Client({ connectionString: checkedUrl('PLANETSCALE_PG17_TEST_DATABASE_URL') });
  const pool = new pg.Pool({ connectionString: checkedUrl('ERASURE_COORDINATOR_TEST_URL'), max: 5 });
  await root.connect();
  assert.equal(
    (await root.query("SELECT current_setting('cluster_name') AS name")).rows[0].name,
    'disposable-erasure',
  );
  const path = mkdtempSync(join(tmpdir(), 'lythaus-coordinator-r2-'));
  const bundle = await require('esbuild').build({
    entryPoints: ['apps/lythaus-erasure-recovery/src/worker.ts'],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
    target: 'es2022',
    conditions: ['workerd'],
    banner: {
      js: "import { createRequire } from 'node:module'; const require = createRequire('file:///recovery-worker.mjs');",
    },
    external: ['cloudflare:*', 'pg-native', 'node:*', ...builtinModules],
  });
  let mf, vault, source, deps, app, publicService, jobService;
  const transaction = async (fn) => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  };
  async function open() {
    await mf?.dispose();
    mf = new Miniflare({
      ...convertV4MiniflareOptions({
        host: '127.0.0.1',
        workers: [
          {
            name: 'ordinary',
            modules: true,
            compatibilityDate: '2026-07-27',
            r2Buckets: { SOURCE: 'objects' },
            script:
              'export default {async fetch(req,env){const obj=await env.SOURCE.get(new URL(req.url).pathname.slice(1));return new Response(obj?.body??null,{status:obj?200:404});}}',
          },
          {
            name: 'caller',
            modules: true,
            compatibilityDate: '2026-07-27',
            serviceBindings: {
              API: { name: 'recovery', entrypoint: 'PublicSources' },
              JOBS: { name: 'recovery', entrypoint: 'JobSources' },
              PUBLIC: 'recovery',
            },
            script: "export default {fetch(req,env){return env[req.headers.get('test-port')].fetch(req);}}",
          },
          {
            name: 'recovery',
            modules: true,
            script: bundle.outputFiles[0].text,
            compatibilityDate: '2026-07-27',
            compatibilityFlags: ['nodejs_compat'],
            hyperdrives: { RECOVERY_DB: checkedUrl('ERASURE_COORDINATOR_TEST_URL') },
            outboundService: () => {
              throw new Error('unexpected_egress');
            },
            r2Buckets: {
              SOURCE_QUARANTINE: 'objects',
              SOURCE_APPROVED: 'approved',
              SOURCE_EXPORTS: 'exports',
              RECOVERY_PRIVATE: 'private-copies',
            },
          },
          {
            name: 'private',
            modules: true,
            compatibilityDate: '2026-07-27',
            r2Buckets: { VAULT: 'private-copies' },
            script: 'export default {fetch(){return new Response(null,{status:404})}}',
          },
        ],
      }),
      resourcePersistencePath: path,
    });
    source = await mf.getR2Bucket('SOURCE', 'ordinary');
    vault = await mf.getR2Bucket('VAULT', 'private');
    app = await mf.getWorker('ordinary');
    deps = { transaction, vault, sources: { approved: source, quarantine: source, exports: source } };
    publicService = createRecoveryService('public', deps);
    jobService = createRecoveryService('jobs', deps);
  }
  const seed = async (subjectId = uuidv7()) => {
    const generation = uuidv7(),
      key = 'quarantine/' + subjectId + '/' + generation + '/g1';
    await root.query('INSERT INTO identity.users(id) VALUES($1) ON CONFLICT DO NOTHING', [subjectId]);
    await root.query(
      `INSERT INTO media.upload_sessions(id,user_id,object_key,content_type,expected_bytes,checksum_sha256,expires_at)
      VALUES($1,$2,$3,'image/png',$4,$5,now()+interval '1 hour')`,
      [generation, subjectId, key, sample.length, hash(sample)],
    );
    return { subjectId, bucket: 'quarantine', key };
  };
  const hold = async (ref) => {
    const id = uuidv7();
    await root.query("INSERT INTO privacy.legal_holds(id,subject_id,reason) VALUES($1,$2,'synthetic')", [
      id,
      ref.subjectId,
    ]);
    return id;
  };
  const status = async (id) =>
    (await root.query('SELECT * FROM privacy.erasure_hold_recovery_status($1)', [id])).rows[0];
  const entry = async (ref) =>
    (
      await root.query("SELECT * FROM private_recovery.objects WHERE key_tag=private_recovery.tag('key',$1)", [
        ref.key,
      ])
    ).rows[0];
  const aged = async (id) =>
    root.query(
      "UPDATE private_recovery.objects SET removed_at=clock_timestamp()-interval '25 hours' WHERE id=$1",
      [id],
    );
  const read = async (bucket, key) => new Uint8Array(await (await bucket.get(key)).arrayBuffer());
  const write = (ref, body = sample) =>
    writeRecoverySource(publicService, ref, body, 'image/png', { uploadSessionId: ref.key.split('/')[2] });
  const erase = (ref, svc = jobService) => deleteRecoverySource(svc, ref);
  async function unlocked() {
    const result =
      await root.query(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE usename='fixture_recovery'
      AND (xact_start IS NOT NULL OR state='idle in transaction')`);
    assert.equal(result.rows[0].n, 0);
    const locks = await root.query(`SELECT count(*)::int AS n FROM pg_locks l JOIN pg_stat_activity a USING(pid)
      WHERE a.usename='fixture_recovery' AND l.locktype='advisory'`);
    assert.equal(locks.rows[0].n, 0);
  }
  try {
    await open();
    await t.test('bundled private Worker named entrypoints over a disposable native Hyperdrive', async () => {
      const ref = await seed(),
        caller = await mf.getWorker('caller');
      const port = (name) => ({
        fetch: (request) => {
          request.headers.set('test-port', name);
          return caller.fetch(request);
        },
      });
      const wrote = await writeRecoverySource(port('API'), ref, sample, 'image/png');
      assert.equal(wrote.sha256, hash(sample));
      assert.equal((await source.head(ref.key)).version, wrote.version);
      assert.equal(await erase(ref, port('JOBS')), 'removed');
      assert.equal(
        (await port('PUBLIC').fetch(new Request('https://erasure-recovery.internal/erase', { method: 'POST' })))
          .status,
        404,
      );
    });
    await t.test(
      'owner and capability checks, single assignment, unknown originals and no public reader',
      async () => {
        const ref = await seed();
        const admin = await pool.query(
          "SELECT current_user AS name,has_schema_privilege(current_user,'privacy','USAGE') AS reads_privacy",
        );
        assert.deepEqual(admin.rows[0], { name: 'fixture_recovery', reads_privacy: false });
        await assert.rejects(pool.query('SELECT secret FROM private_recovery.namespace'), { code: '42501' });
        await assert.rejects(write({ ...ref, subjectId: uuidv7() }), reject);
        await assert.rejects(write({ ...ref, key: ref.key.replace('/g1', '') }), reject);
        await assert.rejects(write({ ...ref, key: ref.key.replace(ref.key.split('/')[2], uuidv7()) }), reject);
        await assert.rejects(writeRecoverySource(jobService, ref, sample, 'image/png'), reject);
        const result = await write(ref);
        assert.equal(result.sha256, hash(sample));
        assert.equal((await write(ref)).version, result.version);
        await assert.rejects(write(ref, Uint8Array.of(7)), reject);
        assert.equal((await findRecoverySource(publicService, ref)).version, result.version);
        const other = await seed();
        await source.put(other.key, sample);
        await assert.rejects(erase(other), reject);
        assert.deepEqual(await read(source, other.key), sample);
        const clean = await seed();
        assert.equal(await erase(clean), 'removed');
        await assert.rejects(write(clean), reject);
        assert.equal(
          (await publicService.fetch(new Request('https://erasure-recovery.internal/purge', { method: 'POST' })))
            .status,
          404,
        );
      },
    );
    await t.test(
      'two erasers and late upload retry cannot remove the next generation for the same subject',
      async () => {
        const old = await seed(),
          next = await seed(old.subjectId);
        await write(old);
        await write(next, Uint8Array.of(42));
        let deletes = 0;
        const started = Promise.withResolvers(),
          finish = Promise.withResolvers();
        const inFlight = intercept(source, 'delete', async (del, key) => {
          deletes++;
          started.resolve();
          await finish.promise;
          return del(key);
        });
        const svc = createRecoveryService('jobs', { ...deps, sources: { ...deps.sources, quarantine: inFlight } });
        const first = erase(old, svc);
        await Promise.race([
          started.promise,
          first.then(() => {
            throw new Error('first erase unexpectedly finished');
          }),
        ]);
        await assert.rejects(erase(old, svc), reject);
        await assert.rejects(write(old), reject);
        finish.resolve();
        assert.equal(await first, 'removed');
        assert.equal(await erase(old, svc), 'removed');
        assert.equal(deletes, 1);
        assert.deepEqual(await read(source, next.key), Uint8Array.of(42));
      },
    );
    await t.test('an ambiguous initial source PUT never issues twice or admits an early cleanup', async () => {
      const ref = await seed();
      let calls = 0,
        deliver;
      const delayed = intercept(source, 'put', async (put, ...args) => {
        calls++;
        deliver = () => put(...args);
        throw new Error('source reply lost');
      });
      const svc = createRecoveryService('public', { ...deps, sources: { ...deps.sources, quarantine: delayed } });
      const attempt = () => writeRecoverySource(svc, ref, sample, 'image/png', {});
      await assert.rejects(attempt(), reject);
      await assert.rejects(attempt(), reject);
      await assert.rejects(erase(ref), reject);
      assert.equal(calls, 1);
      await deliver();
      await open();
      assert.equal((await findRecoverySource(publicService, ref)).sha256, hash(sample));
      assert.equal(await erase(ref), 'removed');
      await assert.rejects(attempt(), reject);
      assert.equal(calls, 1);
    });
    await t.test(
      'overlapping committed hold, lost DELETE reply, restart and private byte-for-byte recovery',
      async () => {
        const ref = await seed(),
          control = await seed();
        await write(ref);
        await write(control);
        let attached;
        const bucket = intercept(source, 'delete', async (del, key) => {
          await unlocked();
          attached = await hold(ref);
          assert.deepEqual(await status(attached), { protected: 1, pending: 0, irrecoverable: 0 });
          await del(key);
          throw new Error('lost reply');
        });
        const losing = createRecoveryService('jobs', {
          ...deps,
          sources: { ...deps.sources, quarantine: bucket },
        });
        await assert.rejects(erase(ref, losing), reject);
        assert.equal(await source.head(ref.key), null);
        await open();
        assert.equal(await erase(ref), 'held');
        const row = await entry(ref);
        assert.equal((await vault.head(row.id)).version, row.copy_version);
        assert.deepEqual(await read(vault, row.id), sample);
        assert.equal((await app.fetch('https://example.invalid/' + row.id)).status, 404);
        assert.deepEqual(await read(source, control.key), sample);
        await aged(row.id);
        assert.equal(await reconcilePrivatePurge(deps, row.id), 'held');
      },
    );
    await t.test(
      'earliest 24h and two cleanup workers, late hold, lost purge reply and explicit irrecoverability',
      async () => {
        const ref = await seed();
        await write(ref);
        assert.equal(await erase(ref), 'removed');
        const { id } = await entry(ref);
        assert.equal(await reconcilePrivatePurge(deps, id), 'deferred');
        await aged(id);
        let deletes = 0,
          late;
        const admitted = Promise.withResolvers(),
          resume = Promise.withResolvers();
        const delayed = intercept(vault, 'delete', async (del, key) => {
          deletes++;
          await unlocked();
          late = await hold(ref);
          assert.deepEqual(await status(late), { protected: 0, pending: 1, irrecoverable: 0 });
          admitted.resolve();
          await resume.promise;
          await del(key);
          throw new Error('lost purge ack');
        });
        const first = reconcilePrivatePurge({ ...deps, vault: delayed }, id);
        await Promise.race([
          admitted.promise,
          first.then(() => {
            throw new Error('purge ended before admission');
          }),
        ]);
        assert.equal(await reconcilePrivatePurge(deps, id), 'pending');
        resume.resolve();
        await assert.rejects(first, /lost purge ack/);
        assert.equal(deletes, 1);
        await open();
        assert.equal(await reconcilePrivatePurge(deps, id), 'purged');
        assert.deepEqual(await status(late), { protected: 0, pending: 0, irrecoverable: 1 });
        assert.deepEqual(await status(await hold(ref)), { protected: 0, pending: 0, irrecoverable: 1 });
        assert.equal(await vault.head(id), null);
        await assert.rejects(write(ref), reject);
        const terminal = await entry(ref);
        for (const k of ['source_key', 'subject', 'sha', 'copy_version', 'metadata'])
          assert.equal(terminal[k], null);
      },
    );
    await t.test('suspended purge resumes after a successor worker settled the claim', async () => {
      const old = await seed();
      const next = await seed(old.subjectId);
      await write(old);
      await write(next, Uint8Array.of(21, 7));
      await erase(old);
      await erase(next);
      const a = await entry(old);
      const b = await entry(next);
      await aged(a.id);
      const admitted = Promise.withResolvers();
      const release = Promise.withResolvers();
      const paused = intercept(vault, 'delete', async (del, key) => {
        admitted.resolve();
        await release.promise;
        return del(key);
      });
      const first = reconcilePrivatePurge({ ...deps, vault: paused }, a.id);
      await Promise.race([admitted.promise, first.then(() => { throw new Error('purge did not pause'); })]);
      await root.query("UPDATE private_recovery.objects SET lease_until=now()-interval '1 second' WHERE id=$1", [a.id]);
      assert.equal(await reconcilePrivatePurge(deps, a.id), 'purged');
      assert.equal((await vault.head(b.id)).version, b.copy_version);
      release.resolve();
      assert.equal(await first, 'purged');
      assert.deepEqual(await read(vault, b.id), Uint8Array.of(21, 7));
      assert.equal(await vault.head(a.id), null);
    });
    await t.test(
      'prior hold blocks final purge, retains bytes after release; unheld scheduled cleanup succeeds',
      async () => {
        const held = await seed(),
          ordinary = await seed();
        await write(held);
        await write(ordinary);
        await erase(held);
        await erase(ordinary);
        const a = await entry(held),
          b = await entry(ordinary);
        await aged(a.id);
        await aged(b.id);
        const placed = await hold(held);
        await root.query('UPDATE privacy.legal_holds SET active=false WHERE id=$1', [placed]);
        assert.deepEqual(await sweepRecoveryCopies(deps), { purged: 1 });
        assert.deepEqual(await read(vault, a.id), sample);
        assert.equal(await vault.head(b.id), null);
      },
    );
    await t.test(
      'late recovery PUT remains outstanding across restart; duplicate erasers never reissue it',
      async () => {
        const ref = await seed();
        await write(ref);
        let calls = 0,
          deliver;
        const delayed = intercept(vault, 'put', async (put, ...args) => {
          calls++;
          deliver = () => put(...args);
          throw new Error('unknown write');
        });
        const svc = createRecoveryService('jobs', { ...deps, vault: delayed });
        await assert.rejects(erase(ref, svc), reject);
        await assert.rejects(erase(ref, svc), reject);
        assert.equal(calls, 1);
        assert.deepEqual(await read(source, ref.key), sample);
        await deliver();
        await open();
        assert.equal(await erase(ref), 'removed');
        const r = await entry(ref);
        await aged(r.id);
        assert.equal(await reconcilePrivatePurge(deps, r.id), 'purged');
      },
    );
    await t.test(
      'failed copy, altered archive or same bytes in replacement generation leave original intact',
      async () => {
        for (const damage of ['outage', 'digest', 'version']) {
          const ref = await seed();
          await write(ref);
          if (damage === 'version')
            await source.put(ref.key, sample, {
              customMetadata: { recoveryIntent: (await entry(ref)).id },
              httpMetadata: { contentType: 'image/png' },
            });
          const broken = intercept(vault, 'put', async (put, key, bytes, options) => {
            if (damage === 'outage') throw new Error('unavailable');
            if (damage === 'digest') return put(key, Uint8Array.of(2), { customMetadata: options.customMetadata });
            return put(key, bytes, options);
          });
          await assert.rejects(erase(ref, createRecoveryService('jobs', { ...deps, vault: broken })), reject);
          assert.deepEqual(await read(source, ref.key), sample);
        }
      },
    );
  } finally {
    await pool.end();
    await root.end();
    await mf?.dispose();
    assert.equal(dirname(path), tmpdir());
    assert.match(basename(path), /^lythaus-coordinator-r2-/);
    rmSync(path, { recursive: true });
  }
});
