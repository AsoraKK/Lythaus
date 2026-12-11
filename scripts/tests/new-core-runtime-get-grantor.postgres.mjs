import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import pg from 'pg';
import {readGetGrantForecast} from '../ci/new-core-runtime-get-grantor.mjs';

test('only the exact before-state of the two Runtime GETs produces a read-only grantor forecast',async()=>{
  const url=new URL(process.env.PLANETSCALE_PG17_TEST_DATABASE_URL);
  assert.equal(url.hostname,'127.0.0.1');
  assert.equal(url.pathname,'/lythaus_auth_test_post_control');
  const db=new pg.Client({connectionString:url.href,ssl:false});
  await db.connect();
  try {
    assert.equal((await db.query("SELECT current_setting('server_version_num')::int/10000 AS major")).rows[0].major,17);
    await db.query('BEGIN');
    await db.query('CREATE ROLE lythaus_runtime NOLOGIN; CREATE ROLE pscale_api_ewk14m4mlqyx LOGIN NOINHERIT; CREATE ROLE lythaus_migrations NOLOGIN; CREATE ROLE unrelated_get_fixture LOGIN');
    await db.query('GRANT lythaus_runtime TO pscale_api_ewk14m4mlqyx WITH INHERIT TRUE,SET FALSE,ADMIN FALSE');
    await db.query('CREATE SCHEMA editorial AUTHORIZATION lythaus_migrations; CREATE SCHEMA trust AUTHORIZATION lythaus_migrations');
    await db.query('SET LOCAL ROLE lythaus_migrations');
    await db.query('CREATE TABLE editorial.publications(id int,title text,post_id int,published_at date); CREATE TABLE trust.reward_redemptions(id int,user_id int,reward_id int,reward_level int,reward_title text,redeemed_at date,status text); GRANT USAGE ON SCHEMA trust TO lythaus_runtime');
    const receipt=await readGetGrantForecast(db);
    assert.equal(receipt.columnSelects,11);assert.equal(receipt.schemaUsage,1);
    const packet=readFileSync(new URL('../../database/planetscale/proposals/new-core-runtime-news-rewards-reads.sql.proposal',import.meta.url),'utf8');
    for(const drift of [
      'GRANT SELECT (title) ON editorial.publications TO lythaus_runtime',
      'CREATE FUNCTION editorial.other() RETURNS integer LANGUAGE sql AS $$SELECT 1$$',
      'CREATE SEQUENCE editorial.s; GRANT USAGE ON SEQUENCE editorial.s TO lythaus_runtime',
      'CREATE TYPE editorial.rating AS ENUM (\'low\')',
      'RESET ROLE; GRANT lythaus_runtime TO unrelated_get_fixture; SET LOCAL ROLE lythaus_migrations',
      'ALTER TABLE trust.reward_redemptions RENAME COLUMN status TO new_status',
      packet.replace(/^BEGIN;|COMMIT;\s*$/g,''),
    ]) {
      await db.query('SAVEPOINT drift');
      await db.query(drift);
      await assert.rejects(()=>readGetGrantForecast(db),/runtime_get_preconditions_changed/);
      await db.query('ROLLBACK TO SAVEPOINT drift');
    }
    assert.deepEqual(await readGetGrantForecast(db),receipt);
  } finally {try{await db.query('ROLLBACK');}finally{await db.end();}}
});
