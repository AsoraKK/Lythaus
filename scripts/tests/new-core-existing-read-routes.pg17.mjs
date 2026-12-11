import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { exportJWK, exportPKCS8, generateKeyPair } from 'jose';
import { signAccessToken, uuidv7 } from '@lythaus/security';
import { fixtureHost, localFixtureDns } from '../../packages/db/tests/transaction-socket-fixture.mjs';
const source = process.env.RUNTIME_GET_SOURCE ?? fileURLToPath(new URL('../../', import.meta.url));
const pg = createRequire(resolve(source,'package.json'))('pg');
const { default: worker } = await import(pathToFileURL(resolve(source,'apps/lythaus-public-api/src/index.ts')).href);

const runtime = 'lythaus_runtime';
const newsTable = 'editorial.publications';
const rewardTable = 'trust.reward_redemptions';
const newsPath = '/api/news-board';
const rewardsPath = '/api/rewards/me';
const redeemPath = '/api/rewards/level-1-learning/redeem';
const newsColumns = ['id', 'title', 'post_id', 'published_at'];
const rewardColumns = ['id', 'user_id', 'reward_id', 'reward_level', 'reward_title', 'redeemed_at', 'status'];
const redeemColumns = ['id', 'user_id', 'reward_id', 'reward_level', 'reward_title'];

test('released news and rewards handlers against new-core Runtime permissions', async t => {
  const url = new URL(process.env.PLANETSCALE_PG17_TEST_DATABASE_URL);
  assert.equal(url.hostname, '127.0.0.1');
  assert.equal(url.pathname, '/lythaus_auth_test_erasure');
  const operator = new pg.Client({ connectionString: url.href });
  await operator.connect();
  const { rows: [server] } = await operator.query("SELECT current_setting('cluster_name') AS marker, current_setting('server_version_num')::int AS version");
  assert.equal(server.marker, 'disposable-erasure');
  assert.equal(Math.floor(server.version / 10000), 17);

  const login = JSON.parse(process.env.ERASURE_FIXTURE_LOGINS)[runtime];
  url.hostname = fixtureHost;
  url.username = login.user;
  url.password = login.password;
  url.searchParams.set('sslmode', 'disable');
  const restoreDns = localFixtureDns();
  const client = new pg.Client({ connectionString: url.href });
  await client.connect();
  t.after(async () => { await client.end(); await operator.end(); restoreDns(); });
  assert.deepEqual((await client.query('SELECT session_user AS session, current_user AS effective')).rows[0],
    { session: login.user, effective: login.user });

  const config = JSON.parse(await readFile(resolve(source,'apps/lythaus-public-api/wrangler.jsonc'), 'utf8'));
  assert.equal(config.main, 'src/worker.ts');
  assert.ok(config.hyperdrive.some(binding => binding.binding === 'DB_APP_FRESH'));
  assert.equal(config.vars.ENVIRONMENT, 'production');
  const origin = 'https://app.lythaus.co';
  assert.ok(config.vars.CORS_ALLOWED_ORIGINS.split(',').includes(origin));
  const kid = 'disposable-route-read';
  const { privateKey, publicKey } = await generateKeyPair('ES256', { extractable: true });
  const signer = await exportPKCS8(privateKey);
  const env = { ...config.vars, DB_APP_FRESH: { connectionString: url.href },
    JWT_PUBLIC_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid, alg: 'ES256' }] }) };
  t.mock.method(globalThis, 'fetch', async () => { throw new Error('unexpected outbound request'); });

  // Record only the failing operation, signed-in database identity and SQLSTATE.
  const observed = [];
  const originalQuery = pg.Client.prototype.query;
  t.mock.method(pg.Client.prototype, 'query', function (sql, ...args) {
    const reply = originalQuery.call(this, sql, ...args);
    if (this.user === login.user && typeof sql === 'string') {
      const match = sql.match(/\b(FROM|INSERT INTO) (editorial\.publications|trust\.reward_redemptions)\b/);
      if (match) reply.catch(error => observed.push({ op: match[1], table: match[2], code: error.code }));
    }
    return reply;
  });

  const user = uuidv7(), outsider = uuidv7(), published = uuidv7(), postId = uuidv7(), redemption = uuidv7();
  const timestamp = '2024-05-01T10:00:00.000Z';
  await operator.query("INSERT INTO identity.users(id,display_name,created_at) VALUES ($1,'Reader',now()-interval '9 days'), ($2,'Other',now()-interval '9 days')", [user, outsider]);
  await operator.query("INSERT INTO identity.user_entitlements(user_id,subscription_tier) VALUES ($1,'black')", [user]);
  await operator.query("INSERT INTO trust.reputation_profiles(user_id,policy_version,current_level) VALUES ($1,'reputation-v2.0.0',2)", [user]);
  await operator.query("INSERT INTO content.posts(id,author_id,body,declared_creation_mode,moderation_state,visibility,published_at) VALUES ($1,$2,'Public article','human','allowed','public',$3)", [postId, outsider, timestamp]);
  await operator.query("INSERT INTO content.content_declarations(post_id,declared_creation_mode,public_label) VALUES ($1,'human','Human-authored')", [postId]);
  await operator.query("INSERT INTO editorial.publications(id,membership_user_id,title,post_id,published_at) VALUES ($1,$2,'Public title',$3,$4), ($5,$2,'Draft',NULL,NULL)", [published, outsider, postId, timestamp, uuidv7()]);
  await operator.query("INSERT INTO trust.reward_redemptions(id,user_id,reward_id,reward_level,reward_title,status,redeemed_at) VALUES ($1,$2,'level-2-source-tools',2,'Source tools','revoked',$3), ($4,$5,'other-actor',1,'Private history','confirmed',$3)", [redemption, user, timestamp, uuidv7(), outsider]);

  const token = async userId => signAccessToken({ userId, privateKeyPem: signer, keyId: kid });
  const ownerToken = await token(user), outsiderToken = await token(outsider);
  function request(path, signed = ownerToken, method = 'GET', key = uuidv7()) {
    const headers = { Origin: origin, 'CF-Connecting-IP': '192.0.2.71' };
    if (signed) headers.Authorization = 'Bearer ' + signed;
    if (method === 'POST') Object.assign(headers, { 'Idempotency-Key': key, 'Content-Type': 'application/json' });
    return worker.fetch(new Request('https://' + config.vars.EXPECTED_HOSTNAMES + path,
      { method, headers, body: method === 'POST' ? '{}' : undefined }), env, { waitUntil() {} });
  }
  async function expectDenied(path, op, table, method = 'GET') {
    observed.length = 0;
    const response = await request(path, ownerToken, method);
    assert.equal(response.status, 500, path);
    assert.equal((await response.json()).error, 'request_failed');
    assert.deepEqual(observed, [{ op, table, code: '42501' }], path);
  }
  async function expectJson(path, signed = ownerToken) {
    const response = await request(path, signed);
    assert.equal(response.status, 200, path);
    assert.match(response.headers.get('content-type'), /application\/json/);
    assert.match(response.headers.get('cache-control'), /private.*no-store/);
    assert.equal(response.headers.get('access-control-allow-origin'), origin);
    return response.json();
  }
  const privileges = [
    { clause: 'USAGE ON SCHEMA editorial', path: newsPath, table: newsTable },
    ...newsColumns.map(column => ({ clause: 'SELECT (' + column + ') ON ' + newsTable, path: newsPath, table: newsTable })),
    ...rewardColumns.map(column => ({ clause: 'SELECT (' + column + ') ON ' + rewardTable, path: rewardsPath, table: rewardTable })),
  ];
  const absentBefore = await operator.query("SELECT has_schema_privilege($1,'editorial','USAGE') AS editorial, has_any_column_privilege($1,$2,'SELECT') AS publications, has_any_column_privilege($1,$3,'SELECT') AS history, has_any_column_privilege($1,$3,'INSERT') AS redeem", [login.user, newsTable, rewardTable]);
  assert.deepEqual(absentBefore.rows[0], { editorial: false, publications: false, history: false, redeem: false });
  const inventorySql = await readFile(new URL('../../database/planetscale/verification/new-core-service-login-permissions.sql', import.meta.url), 'utf8');
  async function grants() {
    const { rows } = await client.query(inventorySql, [runtime]);
    return rows.filter(row => row.category === 'reviewed grant')
      .map(row => [row.kind, row.object, row.privilege].join(' ')).sort();
  }
  const initialGrants = await grants();

  await t.test('baseline HTTP denials come from the two Runtime SELECT queries', async () => {
    await expectDenied(newsPath, 'FROM', newsTable);
    await expectDenied(rewardsPath, 'FROM', rewardTable);
  });
  const proposal = await readFile(new URL('../../database/planetscale/proposals/new-core-runtime-news-rewards-reads.sql.proposal', import.meta.url), 'utf8');
  await operator.query(proposal);
  try {
    const readGrants = [...initialGrants, 'schema editorial USAGE',
      ...newsColumns.map(c => 'column ' + newsTable + '.' + c + ' SELECT'),
      ...rewardColumns.map(c => 'column ' + rewardTable + '.' + c + ' SELECT')].sort();
    assert.deepEqual(await grants(), readGrants);
    await t.test('entitled news and private reward history preserve their HTTP contracts', async () => {
      const news = await expectJson(newsPath);
      assert.equal(news.access, 'full');
      assert.deepEqual(news.items.map(item => [item.id, item.title, item.post_id, item.body]), [[published, 'Public title', postId, 'Public article']]);
      assert.equal(news.nextCursor, null);
      assert.equal((await request(newsPath, outsiderToken)).status, 403);
      assert.equal((await request(newsPath, null)).status, 401);
      const snapshot = await expectJson(rewardsPath + '?userId=' + outsider);
      assert.equal(snapshot.redemptionStatus, 'active');
      assert.equal(snapshot.subscriptionTier, 'black');
      assert.deepEqual(snapshot.redemptionHistory, [{ id: redemption, userId: user, rewardId: 'level-2-source-tools', rewardLevel: 2, rewardTitle: 'Source tools', redeemedAt: timestamp, status: 'revoked' }]);
      const other = await expectJson(rewardsPath + '?userId=' + user, outsiderToken);
      assert.deepEqual(other.redemptionHistory.map(item => item.rewardId), ['other-actor']);
      assert.equal((await request(rewardsPath, null)).status, 401);
    });
    await t.test('each proposed privilege is necessary for its actual handler', async () => {
      for (const { clause, path, table } of privileges) {
        await operator.query('REVOKE ' + clause + ' FROM ' + runtime);
        try { await expectDenied(path, 'FROM', table); }
        finally { await operator.query('GRANT ' + clause + ' TO ' + runtime); }
      }
    });
    await t.test('other editorial data, writes, table-wide grants and privileged operations stay denied', async () => {
      for (const statement of [
        'SELECT membership_user_id FROM editorial.publications LIMIT 0',
        'SELECT created_at FROM editorial.publications LIMIT 0',
        'SELECT user_id FROM editorial.memberships LIMIT 0',
        "INSERT INTO editorial.publications(id,title) VALUES (NULL,'denied')",
        "UPDATE editorial.publications SET title='denied' WHERE false", 'DELETE FROM editorial.publications WHERE false',
        "UPDATE trust.reward_redemptions SET status='revoked' WHERE false", 'DELETE FROM trust.reward_redemptions WHERE false',
        'DELETE FROM identity.admin_memberships WHERE false'
      ]) {
        await assert.rejects(client.query(statement), { code: '42501' }, statement);
      }
      const { rows: [checks] } = await client.query("SELECT has_schema_privilege(current_user,'editorial','CREATE') AS create, has_table_privilege(current_user,$1,'SELECT') OR has_table_privilege(current_user,$2,'SELECT') AS table_read, has_any_column_privilege(current_user,$2,'INSERT') AS insert, has_function_privilege(current_user,'identity.bootstrap_first_administrator(uuid,bytea,uuid,text)','EXECUTE') AS bootstrap", [newsTable,rewardTable]);
      assert.deepEqual(checks, { create: false, table_read: false, insert: false, bootstrap: false });
      const exposed = await client.query(`
        SELECT c.oid FROM pg_class c WHERE c.relnamespace='editorial'::regnamespace
          AND ((c.relkind='S' AND has_sequence_privilege(current_user,c.oid,'USAGE,SELECT,UPDATE'))
            OR (c.relkind IN ('r','p','v','m','f') AND c.relname <> 'publications'
                AND (has_any_column_privilege(current_user,c.oid,'SELECT,INSERT,UPDATE,REFERENCES') OR
                     has_table_privilege(current_user,c.oid,'DELETE,TRUNCATE,TRIGGER'))))
        UNION ALL SELECT p.oid FROM pg_proc p WHERE p.pronamespace='editorial'::regnamespace
          AND has_function_privilege(current_user,p.oid,'EXECUTE')`);
      assert.equal(exposed.rowCount, 0, 'unexpected editorial authority through schema USAGE');
      await expectDenied(redeemPath, 'INSERT INTO', rewardTable, 'POST');
    });
    await t.test('separate existing redemption POST needs five INSERT columns; GET proposal supplies none', {skip: Boolean(process.env.RUNTIME_GET_SOURCE)}, async () => {
      const clause = 'INSERT (' + redeemColumns.join(',') + ') ON ' + rewardTable;
      const writeProposal = await readFile(new URL('../../database/planetscale/proposals/new-core-runtime-reward-redemption.sql.proposal', import.meta.url), 'utf8');
      await operator.query(writeProposal);
      try {
        assert.deepEqual(await grants(), [...readGrants, ...redeemColumns.map(c => 'column ' + rewardTable + '.' + c + ' INSERT')].sort());
        for (const statement of [
          "INSERT INTO trust.reward_redemptions(status) VALUES ('confirmed')",
          'INSERT INTO trust.reward_redemptions(redeemed_at) VALUES (now())',
          "UPDATE trust.reward_redemptions SET status='revoked' WHERE false",
          'DELETE FROM trust.reward_redemptions WHERE false'
        ]) await assert.rejects(client.query(statement), { code: '42501' }, statement);
        for (const column of redeemColumns) {
          const one = 'INSERT (' + column + ') ON ' + rewardTable;
          await operator.query('REVOKE ' + one + ' FROM ' + runtime);
          try { await expectDenied(redeemPath, 'INSERT INTO', rewardTable, 'POST'); }
          finally { await operator.query('GRANT ' + one + ' TO ' + runtime); }
        }
        const key = uuidv7();
        const first = await request(redeemPath, ownerToken, 'POST', key);
        assert.equal(first.status, 201);
        const persisted = await first.json();
        const replay = await request(redeemPath, ownerToken, 'POST', key);
        assert.equal(replay.status, 201);
        assert.deepEqual(await replay.json(), persisted);
        const { rows } = await operator.query("SELECT count(*)::int AS count FROM trust.reward_redemptions WHERE user_id=$1 AND reward_id='level-1-learning'", [user]);
        assert.equal(rows[0].count, 1);
      } finally { await operator.query('REVOKE ' + clause + ' FROM ' + runtime); }
    });
  } finally {
    for (const { clause } of privileges.toReversed()) await operator.query('REVOKE ' + clause + ' FROM ' + runtime);
  }
  assert.deepEqual(await grants(), initialGrants);
});
