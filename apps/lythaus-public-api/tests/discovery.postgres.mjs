import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import {
  changeSettings,
  readSettings,
  personalisedPage,
  readFollowing,
  registerImpression,
  searchDiscovery,
} from '../src/discovery-runtime.ts';
import { decodeCursor } from '../../../packages/contracts/src/keyset-cursor.ts';
import { companyApplication, verifyCompany } from '../../../packages/db/src/company-accounts.ts';

const url = process.env.PLANETSCALE_PG17_TEST_DATABASE_URL;
const id = () => randomUUID().replace(/^(.{14})./, '$17');

test(
  'PG17 discovery, preferences, following, receipts, index lifecycle, session isolation',
  { skip: !url },
  async () => {
    const origin = new URL(url);
    assert.ok(
      ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname) && /fixture|test/.test(origin.pathname),
    );
    const db = new Client({ connectionString: url });
    await db.connect();
    try {
      assert.equal((await db.query('SHOW server_version_num')).rows[0].server_version_num.slice(0, 2), '17');
      const proposal = await readFile(
        new URL('../../../database/planetscale/proposals/discovery.local.sql', import.meta.url),
        'utf8',
      );
      await db.query(proposal.replace(/COMMIT;\s*$/, ''));
      const companies = await readFile(
        new URL('../../../database/planetscale/proposals/companies.local.sql', import.meta.url),
        'utf8',
      );
      await db.query(companies.replace('BEGIN;', '').replace(/COMMIT;\s*$/, ''));
      const viewer = id(),
        other = id(),
        writer = id();
      await db.query('INSERT INTO identity.users(id) SELECT unnest($1::uuid[])', [[viewer, other, writer]]);
      await db.query('INSERT INTO social.follows(follower_id,followed_id) VALUES ($1,$2)', [viewer, writer]);
      const create = async (body, visibility = 'public', state = 'allowed') => {
        const post = id();
        await db.query(
          `INSERT INTO content.posts(id,author_id,body,declared_creation_mode,visibility,moderation_state,published_at)
        VALUES ($1,$2,$3,'human',$4,$5,clock_timestamp())`,
          [post, writer, body, visibility, state],
        );
        await db.query(
          `INSERT INTO content.content_declarations(post_id,declared_creation_mode,public_label)
        VALUES ($1,'human','Human-authored')`,
          [post],
        );
        return post;
      };
      const a = await create('Ocean life'),
        b = await create('Ocean currents');
      await create('Ocean trap');
      await create('Ocean private', 'private');
      await create('Ocean held', 'public', 'under_review');
      const closed = await create('Ocean restricted', 'followers');
      const page = { limit: 20, cursor: null };
      const follow = await readFollowing(db, viewer, page);
      assert.equal(follow.items[0].id, closed);
      assert.equal(follow.items.length, 4);
      assert.deepEqual((await readFollowing(db, other, page)).items, []);
      assert.equal((await searchDiscovery(db, null, page, 'ocean')).items.length, 3);
      const input = { revision: 0, settings: { mode: 'strict', interests: ['Ocean'], excluded: ['trap'] } };
      assert.equal((await changeSettings(db, viewer, input)).revision, 1);
      assert.equal((await changeSettings(db, viewer, input)).revision, 1);
      await assert.rejects(changeSettings(db, viewer, { revision: 0, settings: {} }), /revision_conflict/);
      assert.deepEqual((await readSettings(db, other)).settings.interests, []);
      const first = await personalisedPage(db, viewer, { limit: 1, cursor: null }, id);
      assert.equal(first.items.length, 1);
      assert.equal(first.items[0].matchedInterest, 'ocean');
      for (const term of ['level', 'visible', 'boundary', 'key']) assert.ok(!(term in first.items[0]));
      const receipt = first.items[0].impressionReceipt;
      await registerImpression(db, other, receipt);
      const count = async () =>
        Number((await db.query('SELECT count(visible_at) AS n FROM feed.discovery_receipts')).rows[0].n);
      assert.equal(await count(), 0);
      await registerImpression(db, viewer, receipt);
      await registerImpression(db, viewer, receipt);
      assert.equal(await count(), 1);
      const next = { limit: 1, cursor: decodeCursor(first.nextCursor) };
      await assert.rejects(personalisedPage(db, other, next, id), /invalid_cursor/);
      const rest = await personalisedPage(db, viewer, next, id);
      assert.deepEqual(new Set([first.items[0].id, rest.items[0].id]), new Set([a, b]));
      await db.query('INSERT INTO social.mutes(muter_id,muted_id) VALUES ($1,$2)', [viewer, writer]);
      assert.deepEqual((await personalisedPage(db, viewer, next, id)).items, []);
      assert.deepEqual((await readFollowing(db, viewer, page)).items, []);
      await changeSettings(db, viewer, { revision: 1, settings: {} });
      await assert.rejects(personalisedPage(db, viewer, next, id), /invalid_cursor/);
      await db.query(`UPDATE content.posts SET moderation_state='blocked' WHERE id=$1`, [a]);
      await db.query(`UPDATE content.posts SET body='New text' WHERE id=$1`, [b]);
      assert.equal((await searchDiscovery(db, null, page, 'ocean')).items.length, 1);
      await db.query(`UPDATE feed.discovery_receipts SET issued_at=now()-interval '25 hours'`);
      await db.query('SET LOCAL ROLE lythaus_privacy');
      await db.query('SELECT feed.expire_discovery_data()');
      await db.query('RESET ROLE');
      assert.equal(await count(), 0);
      assert.equal(companyApplication({ name: 'Sample', domain: 'https://sample.test' }), null);
      assert.deepEqual(companyApplication({ name: 'Sample', domain: 'Sample.TEST' }), {
        name: 'Sample',
        domain: 'sample.test',
      });
      await db.query(
        "INSERT INTO social.companies(representative,name,domain) VALUES ($1,'Sample','sample.test')",
        [writer],
      );
      await db.query('SET LOCAL ROLE lythaus_admin');
      assert.equal(await verifyCompany(db, writer, writer, 'verified', 'sample.test'), false);
      assert.equal(await verifyCompany(db, writer, viewer, 'verified', 'different.test'), false);
      assert.equal(await verifyCompany(db, writer, viewer, 'verified', 'sample.test'), true);
      assert.equal(await verifyCompany(db, writer, viewer, 'verified', 'sample.test'), false);
      assert.equal(await verifyCompany(db, writer, viewer, 'suspended', 'sample.test'), true);
      await db.query('RESET ROLE');
      await db.query('INSERT INTO social.company_promotions(post_id,representative) VALUES($1,$2)', [closed,writer]);
      await db.query('SAVEPOINT invalid_edit');
      await assert.rejects(db.query("UPDATE content.posts SET visibility='public' WHERE id=$1",[closed]), /new_promotion_required/);
      await db.query('ROLLBACK TO SAVEPOINT invalid_edit');
      await db.query('SET LOCAL ROLE lythaus_jobs');
      await db.query(`UPDATE content.posts SET body='[deleted]',visibility='private',
        moderation_state='blocked',published_at=NULL WHERE id=$1`,[closed]);
      assert.equal((await db.query('DELETE FROM social.companies WHERE representative=$1', [writer])).rowCount, 1);
      await db.query('RESET ROLE');
    } finally {
      await db.query('ROLLBACK');
      await db.end();
    }
  },
);
