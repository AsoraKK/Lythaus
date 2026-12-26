// Use an empty local PostgreSQL 17 control DB named lythaus_auth_test_discovery.
// The Worker connects only to a fresh child DB and cannot reach external services.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { exportJWK, exportPKCS8, generateKeyPair } from 'jose';
import { signAccessToken, uuidv7 } from '@lythaus/security';
import pg from 'pg';
import { nativePostgresProfileFixture } from './native-postgres-worker-fixture.mjs';
import { privacyPostgresTarget } from './privacy-postgres-target.mjs';

const target = process.env.PLANETSCALE_PG17_TEST_DATABASE_URL;

test('Discovery through the public Worker and disposable PG17', { skip: !target }, async t => {
  const local = privacyPostgresTarget(target);
  assert.equal(local.pathname, '/lythaus_auth_test_discovery');
  const control = new pg.Client({ connectionString: local.toString(), ssl: false });
  await control.connect();
  t.after(async () => control.end());
  assert.match((await control.query('SHOW server_version_num')).rows[0].server_version_num, /^17/);
  const name = 'lythaus_auth_test_discovery_' + randomUUID().replaceAll('-', '');
  await control.query('CREATE DATABASE ' + name);
  const url = new URL(local);
  url.pathname = '/' + name;
  const connectionString = url.toString();
  const db = new pg.Client({ connectionString, ssl: false });
  let fixture;
  try {
    execFileSync(process.execPath, ['scripts/ci/validate-planetscale-postgres17.mjs'], {
      env: { ...process.env, PLANETSCALE_PG17_TEST_DATABASE_URL: connectionString },
    });
    await db.connect();
    for (const file of ['discovery.local.sql', 'companies.local.sql']) {
      await db.query(await readFile(new URL('../../../database/planetscale/proposals/' + file, import.meta.url), 'utf8'));
    }
    await db.query(await readFile(new URL('../../../docs/proposals/contribution-feedback-schema.sql', import.meta.url), 'utf8'));
    // A local fixture for the read contract only. The real snapshot suite owns
    // monthly eligibility and calculations. No reward program is activated here.
    await db.query(`CREATE TABLE trust.monthly_reward_snapshots (
        subject_user_id uuid, effective_month date, mode text, rules_version text,
        revision integer, level smallint, preparation_only boolean DEFAULT false
      );
      GRANT SELECT ON trust.monthly_reward_snapshots TO lythaus_runtime`);
    const reader = uuidv7(), writer = uuidv7(), other = uuidv7();
    await db.query('INSERT INTO identity.users(id) SELECT unnest($1::uuid[])', [[reader, writer, other]]);
    await db.query('INSERT INTO social.follows(follower_id,followed_id) VALUES ($1,$2)', [reader, writer]);
    async function post(body, visibility = 'public', moderation = 'allowed') {
      const id = uuidv7();
      await db.query(`INSERT INTO content.posts(id,author_id,body,declared_creation_mode,visibility,moderation_state,published_at)
          VALUES ($1,$2,$3,'human',$4,$5,clock_timestamp())`, [id, writer, body, visibility, moderation]);
      await db.query(`INSERT INTO content.content_declarations(post_id,declared_creation_mode,public_label)
          VALUES ($1,'human','Human-authored')`, [id]);
      return id;
    }
    const ocean = await post('Ocean study');
    const coast = await post('Ocean coast');
    const sport = await post('Sport');
    const club = await post('Ocean club', 'followers');
    await post('Ocean private', 'private');
    await post('Ocean held', 'public', 'under_review');
    const keys = await generateKeyPair('ES256', { extractable: true });
    const privateKeyPem = await exportPKCS8(keys.privateKey);
    const keyId = 'synthetic-discovery';
    const tokens = new Map();
    for (const userId of [reader, writer, other]) {
      tokens.set(userId, await signAccessToken({ userId, privateKeyPem, keyId }));
    }
    let outbound = 0;
    fixture = await nativePostgresProfileFixture(connectionString, {
      ENVIRONMENT: 'local', EXPECTED_HOSTNAMES: 'api.lythaus.test',
      CORS_ALLOWED_ORIGINS: 'https://app.lythaus.test',
      WORKER_VERSION: { id: uuidv7(), tag: keyId },
      JWT_PUBLIC_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(keys.publicKey), kid: keyId, alg: 'ES256', use: 'sig' }] }),
      DISCOVERY_PERSONALISATION_ENABLED: 'true',
      DISCOVERY_DEVELOPING_ENABLED: 'true',
      COMPANY_ACCOUNTS_ENABLED: 'true',
      CONTRIBUTION_FEEDBACK_ENABLED: 'true',
      MONTHLY_REPUTATION_SNAPSHOT_RULES: 'synthetic',
    }, {
      onQuery: row => {
        assert.equal(row.role, 'lythaus_runtime');
        assert.ok(!row.rolsuper && !row.rolcreaterole && !row.rolcreatedb);
      },
      outboundService: async () => { outbound++; return new Response(null, { status: 403 }); },
    });
    async function call(actor, path, method = 'GET', body, expected = 200, key = uuidv7()) {
      const response = await fixture.dispatchFetch('https://api.lythaus.test/api/' + path, {
        method,
        headers: {
          origin: 'https://app.lythaus.test', 'cf-connecting-ip': '2001:db8::123',
          ...(actor && { authorization: 'Bearer ' + tokens.get(actor) }),
          ...(body && { 'content-type': 'application/json', 'idempotency-key': key }),
        },
        ...(body && { body: JSON.stringify(body) }),
      });
      const data = await response.json();
      assert.equal(response.status, expected, `${method} ${path} returned ${response.status} ${data.error ?? ''}`);
      if (actor && method === 'GET') assert.equal(response.headers.get('cache-control'), 'private, no-store');
      return data;
    }
    const ids = result => result.items.map(row => row.id);
    const config = 'feed/discovery-settings', following = 'feed/following';

    await t.test('following, search and pagination respect current visibility', async () => {
      await call(null, following, 'GET', undefined, 401);
      assert.deepEqual(ids(await call(other, following)), []);
      assert.deepEqual(ids(await call(reader, following)), [club, sport, coast, ocean]);
      const page = await call(reader, following + '?limit=1');
      assert.deepEqual(ids(page), [club]);
      assert.ok(page.nextCursor);
      assert.deepEqual(ids(await call(reader, following + '?cursor=' + page.nextCursor)), [sport, coast, ocean]);
      assert.deepEqual(ids(await call(null, 'feed/discover?q=ocean')), [coast, ocean]);
      await call(other, 'posts/' + club, 'GET', undefined, 404);
    });

    await t.test('private preferences, revision conflicts, ranking, receipt ownership and cursor isolation', async () => {
      await call(null, config, 'GET', undefined, 401);
      const input = { revision: 0, settings: { mode: 'strict', interests: ['ocean'] } };
      assert.equal((await call(reader, config, 'PUT', input)).revision, 1);
      await call(reader, config, 'PUT', { revision: 0, settings: {} }, 409);
      assert.equal((await call(other, config)).revision, 0);
      const page = await call(reader, 'feed/discover?limit=1');
      assert.ok(page.nextCursor);
      const item = page.items[0];
      assert.equal(item.matchedInterest, 'ocean');
      assert.ok(item.impressionReceipt);
      for (const hidden of ['visible', 'level', 'feedFollowsAuthor', 'bucket', 'boundaryTime']) {
        assert.ok(!(hidden in item));
      }
      const next = 'feed/discover?cursor=' + page.nextCursor;
      await call(other, next, 'GET', undefined, 400);
      assert.deepEqual([item.id, ...ids(await call(reader, next))].sort(), [coast, ocean].sort());
      const receipt = { receipt: item.impressionReceipt };
      const views = async () => (await db.query('SELECT count(visible_at)::int AS n FROM feed.discovery_receipts')).rows[0].n;
      await call(other, 'feed/impressions', 'POST', receipt);
      assert.equal(await views(), 0);
      await call(reader, 'feed/impressions', 'POST', receipt);
      await call(reader, 'feed/impressions', 'POST', receipt);
      assert.equal(await views(), 1);
    });

    await t.test('custom selection round-trips, retries safely and stays owner-only', async () => {
      const key = uuidv7();
      const filters = {
        sorting: 'following', contentType: 'text', includeKeywords: ['ocean'], excludeKeywords: ['study'],
        includeAccounts: [], excludeAccounts: [], isHome: true,
      };
      const draft = { name: 'Reading', rules: [{ filters }] };
      const saved = await call(reader, 'custom-feeds', 'POST', draft, 201, key);
      assert.equal((await call(reader, 'custom-feeds', 'POST', draft, 201, key)).id, saved.id);
      const listed = await call(reader, 'custom-feeds');
      assert.equal(listed.items.length, 1);
      assert.deepEqual(listed.items[0].rules, draft.rules);
      const route = 'custom-feeds/' + saved.id + '/items';
      const page = await call(reader, route);
      assert.deepEqual(ids(page), [coast]);
      assert.ok(!('localRegion' in page.items[0]));
      await call(other, route, 'GET', undefined, 404);
    });

    await t.test('company verification and live Level 5 precede a held, followers-only submission', async () => {
      const body = { name: 'Sample', domain: 'sample.test' };
      const draft = { body: 'Ocean offer', declaredCreationMode: 'human' };
      const offer = 'company/promotions';
      assert.equal((await call(writer, 'company', 'POST', body, 201)).account.status, 'pending');
      await call(writer, offer, 'POST', draft, 403);
      await db.query(`UPDATE social.companies SET status='verified',reviewed_by=$2 WHERE representative=$1`, [writer, other]);
      await db.query(`INSERT INTO trust.monthly_reward_snapshots
        (subject_user_id,effective_month,mode,rules_version,revision,level)
        VALUES ($1,date_trunc('month',now() AT TIME ZONE 'UTC')::date,'confirmed','synthetic',1,4)`, [writer]);
      await call(writer, offer, 'POST', draft, 403);
      await db.query('UPDATE trust.monthly_reward_snapshots SET level=5 WHERE subject_user_id=$1', [writer]);
      assert.equal((await call(writer, 'company')).canPromote, true);
      const key = uuidv7();
      const submitted = await call(writer, offer, 'POST', draft, 201, key);
      assert.equal((await call(writer, offer, 'POST', draft, 201, key)).id, submitted.id);
      assert.equal(submitted.visibility, 'followers');
      assert.equal(submitted.authorship.reviewState, 'pending');
      assert.match(submitted.content, /^Promotion · Sample/);
      assert.ok(!ids(await call(reader, following)).includes(submitted.id));
      // Simulate a successful moderation decision only inside the isolated test database.
      await db.query(`UPDATE content.posts SET moderation_state='allowed',published_at=now() WHERE id=$1`, [submitted.id]);
      await db.query(`INSERT INTO content.content_declarations(post_id,declared_creation_mode,public_label)
        VALUES ($1,'human','Human-authored')`, [submitted.id]);
      await db.query(`INSERT INTO feed.user_inbox(user_id,post_id,source)
        VALUES ($1,$2,'synthetic-discovery')`, [reader, submitted.id]);
      assert.ok(!ids(await call(reader, following)).includes(submitted.id));
      assert.ok(!ids(await call(reader, 'feed')).includes(submitted.id));
      await call(reader, 'posts/' + submitted.id, 'GET', undefined, 404);
      await call(reader, 'posts/' + submitted.id + '/comments', 'GET', undefined, 404);
      const feedback = 'feedback/post/' + submitted.id;
      await call(reader, feedback, 'GET', undefined, 404);
      await call(reader, feedback + '/quality', 'PUT', { value: 'like' }, 404);
      const { revision } = await call(reader, config);
      await call(reader, config, 'PUT', { revision, settings: { promotions: true } });
      assert.ok(ids(await call(reader, following)).includes(submitted.id));
      // Consent concerns Following only. Even a stale inbox entry must stay hidden.
      assert.ok(!ids(await call(reader, 'feed')).includes(submitted.id));
      assert.equal((await call(reader, 'posts/' + submitted.id)).post.id, submitted.id);
      await call(reader, 'posts/' + submitted.id + '/comments');
      await call(reader, feedback + '/quality', 'PUT', { value: 'like' });
      await call(reader, feedback + '/emotion', 'PUT', { value: 'angry' });
      const summary = await call(reader, feedback);
      assert.equal(summary.quality.myValue, 'like');
      assert.equal(summary.emotion.myValue, 'angry');
      assert.ok(!ids(await call(reader, 'feed/discover')).includes(submitted.id));
      await call(other, 'posts/' + submitted.id, 'GET', undefined, 404);
      await db.query("UPDATE social.companies SET status='suspended' WHERE representative=$1", [writer]);
      await call(reader, feedback, 'GET', undefined, 404);
      await call(reader, 'posts/' + submitted.id, 'GET', undefined, 404);
      assert.ok(!ids(await call(reader, following)).includes(submitted.id));
      await db.query("UPDATE social.companies SET status='verified' WHERE representative=$1", [writer]);
      await db.query('DELETE FROM social.follows WHERE follower_id=$1', [reader]);
      assert.ok(!ids(await call(reader, following)).includes(submitted.id));
      await call(reader, 'posts/' + submitted.id, 'GET', undefined, 404);
    });

    await t.test('developing topics require two eligible bylines after exclusions', async () => {
      await post('A first report #research');
      const second = await post('More on #Research');
      assert.deepEqual(ids(await call(reader, 'feed/developing')), []);
      const newest = await post('An independent byline #research');
      await db.query('UPDATE content.posts SET author_id=$1 WHERE id=$2', [other, newest]);
      const digest = await call(reader, 'feed/developing');
      assert.deepEqual(ids(digest), [newest]);
      assert.equal(digest.items[0].developingTopic, 'research');
      await db.query('INSERT INTO social.mutes(muter_id,muted_id) VALUES ($1,$2)', [reader, other]);
      assert.deepEqual(ids(await call(reader, 'feed/developing')), []);
      assert.deepEqual(ids(await call(null, 'feed/developing')), [newest]);
      await db.query('INSERT INTO social.blocks(blocker_id,blocked_id) VALUES ($1,$2)', [writer, reader]);
      assert.deepEqual(ids(await call(reader, 'feed/discover?q=research')), []);
      assert.ok(ids(await call(null, 'feed/discover?q=research')).includes(second));
    });
    assert.equal(outbound, 0);
  } finally {
    try { await fixture?.dispose(); }
    finally {
      await db.end();
      await control.query('DROP DATABASE ' + name);
    }
  }
});
