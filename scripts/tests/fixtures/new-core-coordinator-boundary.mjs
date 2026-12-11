import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { canReadZeroRows } from '../../ci/new-core-service-session.mjs';

export async function checkCoordinatorFixture(client,observation) {
  const group='lythaus_auth_acceptance';
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SET LOCAL search_path=pg_catalog');
  try {
    const {rows:[identity]}=await client.query(`SELECT current_user='fixture_v3_coordinator' AND current_user=session_user
      AND current_database()='lythaus_auth_test_erasure' AND current_setting('cluster_name')='disposable-erasure'
      AND current_setting('transaction_read_only')='on' AND NOT pg_is_in_recovery()
      AND c.rolcanlogin AND NOT g.rolcanlogin AND NOT g.rolinherit
      AND NOT EXISTS (SELECT FROM pg_roles r WHERE r.oid IN (c.oid,g.oid) AND
        (r.rolsuper OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication OR r.rolbypassrls))
      AND NOT EXISTS (SELECT FROM pg_auth_members m WHERE (m.member IN (c.oid,g.oid) OR m.roleid IN (c.oid,g.oid))
        AND NOT (m.roleid=g.oid AND m.member=c.oid AND m.inherit_option AND NOT m.admin_option AND NOT m.set_option
          AND m.grantor='postgres'::regrole))
      AND pg_has_role(c.oid,g.oid,'USAGE') AND NOT pg_has_role(c.oid,g.oid,'SET')
      AND NOT EXISTS (SELECT FROM pg_shdepend WHERE refclassid='pg_authid'::regclass AND refobjid=c.oid) AS ok
      FROM pg_roles c JOIN pg_roles g ON g.rolname=$1 WHERE c.rolname=session_user`,[group]);
    assert.equal(identity?.ok,true,'coordinator login boundary');
    const {rows}=await client.query(observation,[group]);
    assert.ok(rows.every(row=>row.expected===row.actual),'coordinator effective permissions');
    const grants=rows.filter(row=>row.category==='reviewed grant').map(row=>[row.kind,row.object,row.privilege].join(' ')).sort();
    const {rows:views}=await client.query(`SELECT relname,pg_get_userbyid(relowner) AS owner,
      reloptions,pg_get_viewdef(oid,false) AS definition FROM pg_class
      WHERE relnamespace='system'::regnamespace AND relkind='v' AND starts_with(relname::text,'acceptance_')
      ORDER BY relname COLLATE "C"`);
    const hash=items=>createHash('sha256').update(JSON.stringify(items)).digest('hex');
    assert.deepEqual([grants.length,hash(grants)],[76,'84657177336db173917d6d980c6081c1d3bcb6c0536f3474c5d98fecf42c587d'],
      'coordinator grants changed');
    assert.deepEqual([views.length,hash(views)],[6,'d31aecbe0e4f4267053d1775fe4b9cd1962b298ddf3c8ad9beecb84028bf12da'],
      'coordinator views changed');
    for (const query of [
      'SELECT token_hash FROM identity.email_verification_tokens LIMIT 0',
      'SELECT token_hash FROM identity.password_reset_tokens LIMIT 0',
      'SELECT provider_message_id FROM system.transactional_email_outbox LIMIT 0',
      'SELECT * FROM identity.admin_memberships LIMIT 0',
      'SELECT * FROM system.audit_events LIMIT 0',
    ]) assert.equal(await canReadZeroRows(client,query),false,'coordinator raw data exposure');
  } finally { await client.query('ROLLBACK'); }
}
