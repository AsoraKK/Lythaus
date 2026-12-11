import assert from 'node:assert/strict';
import { canReadZeroRows } from '../../ci/new-core-service-session.mjs';
import { coordinatorProbes, verifyCoordinatorViews } from '../../ci/new-core-service-session-coordinator.mjs';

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
    await verifyCoordinatorViews(client,rows);
    for (const [query,expected] of coordinatorProbes) {
      assert.equal(await canReadZeroRows(client,query),expected,'coordinator raw data exposure or missing view');
    }
  } finally { await client.query('ROLLBACK'); }
}
