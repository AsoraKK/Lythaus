import assert from 'node:assert/strict';
import { test } from 'node:test';
import { builtinModules, createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { uuidv7 } from '@lythaus/security';
import pg from 'pg';

const require = createRequire(import.meta.url);
const { Miniflare, convertV4MiniflareOptions } = createRequire(require.resolve('wrangler/package.json'))('miniflare');

test('native workerd bindings reach exactly the three scoped PostgreSQL sessions and execute representative operations', async t => {
  const local = new URL(process.env.PLANETSCALE_PG17_TEST_DATABASE_URL);
  assert.equal(local.hostname, '127.0.0.1');
  assert.equal(local.pathname, '/lythaus_auth_test_erasure');
  const root = new pg.Client({ connectionString: local.href });
  await root.connect();
  t.after(() => root.end());
  assert.equal((await root.query("SELECT current_setting('cluster_name') AS cluster")).rows[0].cluster, 'disposable-erasure');
  const roles = JSON.parse(process.env.ERASURE_FIXTURE_LOGINS);
  const reviewed = JSON.parse(readFileSync('database/planetscale/verification/new-core-production-service-memberships.json', 'utf8'));
  const names = { runtime: 'DB_APP_FRESH', jobs: 'DB_JOBS_FRESH', privacy: 'DB_PRIVACY_FRESH' };
  const bundle = await require('esbuild').build({
    entryPoints:['scripts/tests/fixtures/native-service-paths.ts'], bundle:true, write:false, format:'esm',
    platform:'node', target:'es2022', conditions:['workerd'], external:['cloudflare:*','pg-native','node:*',...builtinModules],
    banner:{ js:"import { createRequire } from 'node:module'; const require=createRequire('file:///native-service-test.mjs');" },
  });
  const workers = Object.entries(names).map(([role,binding]) => {
    const login = roles['lythaus_' + role];
    assert.equal(login.user, 'pscale_api_' + reviewed.find(r => r.group === 'lythaus_' + role).roleId);
    const url = new URL(local);
    url.username = login.user;
    url.password = login.password;
    return { name: role, modules:true, script:bundle.outputFiles[0].text, compatibilityDate:'2026-07-27',
      compatibilityFlags:['nodejs_compat'], hyperdrives:{[binding]:url.href},
      outboundService:() => new Response(null,{status:403}) };
  });
  const runtime = new Miniflare(convertV4MiniflareOptions({host:'127.0.0.1',workers}));
  t.after(() => runtime.dispose());
  const userId=uuidv7(), requestId=uuidv7(), eventId=uuidv7(), uploadId=uuidv7();
  for (const role of Object.keys(names)) {
    if (role === 'jobs') {
      await root.query('INSERT INTO media.storage_ledger(user_id,bytes_reserved) VALUES ($1,7)',[userId]);
      await root.query(`INSERT INTO media.upload_sessions(id,user_id,object_key,content_type,expected_bytes,checksum_sha256,expires_at)
        VALUES ($1,$2,$3,'image/png',7,$4,now()-interval '15 minutes')`,[uploadId,userId,'quarantine/'+userId+'/'+uploadId+'/g1','a'.repeat(64)]);
    }
    const caller = await runtime.getWorker(role);
    const response = await caller.fetch('https://native-service.test/' + role, {method:'POST', body:JSON.stringify({
      userId, requestId, eventId, login:roles['lythaus_'+role].user })});
    assert.equal(response.status,200,role);
    assert.deepEqual(await response.json(),{target:true,roleVerified:true,migrationDelete:'42501',
      membershipDelete:role === 'privacy' ? 'allowed' : '42501'},role);
  }
  const readback = (await root.query(`SELECT (SELECT state FROM privacy.requests WHERE id=$1) AS export_state,
    EXISTS(SELECT FROM privacy.request_events WHERE id=$2 AND request_id=$1) AS privacy_write,
    (SELECT status FROM media.upload_sessions WHERE id=$3) AS upload_status,
    (SELECT bytes_reserved::int FROM media.storage_ledger WHERE user_id=$4) AS reserved`,[requestId,eventId,uploadId,userId])).rows[0];
  assert.deepEqual(readback,{export_state:'received',privacy_write:true,upload_status:'expired',reserved:0});
});
