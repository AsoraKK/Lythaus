import assert from 'node:assert/strict';
import test from 'node:test';
import pg from 'pg';
import { inspectCoordinatorCatalog } from '../ci/new-core-coordinator-inventory.mjs';
import { publicationControlTarget } from '../ci/run-publication-pg17.mjs';

test('coordinator catalog refuses existing objects, recipients, public grants and ownership drift on PG17',async()=>{
  const target=publicationControlTarget(process.env.PLANETSCALE_PG17_TEST_DATABASE_URL ?? '');
  const db=new pg.Client({connectionString:target.href,ssl:false});
  await db.connect();
  try {
    assert.match((await db.query('SHOW server_version_num')).rows[0].server_version_num,/^17/);
    await db.query('BEGIN');
    await db.query('CREATE ROLE lythaus_migrations NOLOGIN NOINHERIT; CREATE ROLE other_coordinator_fixture NOLOGIN');
    await db.query('CREATE SCHEMA system AUTHORIZATION lythaus_migrations; CREATE SCHEMA identity AUTHORIZATION lythaus_migrations');
    await db.query('SET LOCAL ROLE lythaus_migrations; SET LOCAL search_path=pg_catalog');
    for(const table of ['system.production_auth_acceptance_runs','system.production_auth_acceptance_events',
      'system.audit_events','system.transactional_email_outbox','identity.users','identity.email_verification_tokens',
      'identity.password_reset_tokens']) await db.query('CREATE TABLE '+table+' (id integer)');
    const before=await inspectCoordinatorCatalog(db);
    assert.equal(before.status,'COORDINATOR_CATALOG_CHECKED_READ_ONLY');
    assert.deepEqual(before.failed,[]);
    assert.ok(before.ordinarySlots>0);
    for(const [drift,reason] of [
      ['ALTER DEFAULT PRIVILEGES IN SCHEMA system GRANT SELECT ON TABLES TO other_coordinator_fixture','private_view_defaults'],
      ['ALTER DEFAULT PRIVILEGES GRANT SELECT ON TABLES TO PUBLIC','private_view_defaults'],
      ['GRANT SELECT(id) ON identity.users TO PUBLIC','no_public_source_grants'],
      ['GRANT SELECT ON system.audit_events TO PUBLIC','no_public_source_grants'],
      ['CREATE VIEW system.acceptance_mail_observations AS SELECT 1 AS id','names_free'],
      ["CREATE TYPE system.acceptance_audit AS ENUM ('collision')",'names_free'],
      ['RESET ROLE; CREATE ROLE lythaus_auth_acceptance NOLOGIN NOINHERIT; SET LOCAL ROLE lythaus_migrations','group_absent'],
      ['ALTER TABLE identity.users ENABLE ROW LEVEL SECURITY','owned_sources'],
      ['DROP TABLE system.production_auth_acceptance_events','grantable_ledgers'],
      ['RESET ROLE; ALTER TABLE system.audit_events OWNER TO other_coordinator_fixture; SET LOCAL ROLE lythaus_migrations','audit_insert'],
    ]){
      await db.query('SAVEPOINT drift');
      await db.query(drift);
      const result=await inspectCoordinatorCatalog(db);
      assert.equal(result.status,'COORDINATOR_RECONCILIATION_REQUIRED');
      assert.ok(result.failed.includes(reason),reason);
      await db.query('ROLLBACK TO SAVEPOINT drift');
    }
    assert.deepEqual(await inspectCoordinatorCatalog(db),before);
  } finally {try{await db.query('ROLLBACK');}finally{await db.end();}}
});
