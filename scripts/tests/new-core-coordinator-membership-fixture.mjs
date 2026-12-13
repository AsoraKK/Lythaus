import assert from 'node:assert/strict';
import {receipt as reviewed} from '../ci/new-core-coordinator-view-control.mjs';
import {membershipSql} from '../ci/new-core-coordinator-membership.mjs';
import {coordinatorServicePin} from '../ci/new-core-service-session-coordinator.mjs';
import {inspectConnectorSession} from '../ci/new-core-service-session.mjs';
import {deletesMatchReviewedGroup} from '../ci/new-core-service-hyperdrive-permissions.mjs';

// Called only from the isolated Unix socket fixture after verifying its server
// identity, synthetic forecast and independent installation readback.
export async function verifyMembership({run,open,receipt,logins}) {
  const utc=offset=>new Date(Date.now()+offset).toISOString().replace(/\.\d{3}Z$/,'Z');
  const start=utc(-30000);
  for (const invalid of [undefined,'now','2026-02-30T00:00:00Z',start+"'",start+'\n']) {
    assert.throws(()=>membershipSql('transaction',invalid),/invalid_membership_window/);
  }
  assert.throws(()=>membershipSql('check',start));
  assert.throws(()=>membershipSql('grant'));
  const fixture=sql=>{
    for(const [label,pin] of Object.entries(reviewed.roles)) {
      for(const field of ['projected','graph','separateMembershipForecast']) {
        if (pin[field]) {
          assert.ok(sql.includes(pin[field]));
          sql=sql.replaceAll(pin[field],receipt.roles[label][field]);
        }
      }
    }
    return sql;
  };
  const check=fixture(membershipSql('check'));
  const write=at=>fixture(membershipSql('transaction',at));
  assert.doesNotMatch(check,/\b(GRANT|REVOKE|ALTER|DO)\b/i);
  assert.equal(write(start).match(/\bGRANT\b/g).length,1);
  await run(`CREATE ROLE fixture_operator LOGIN NOINHERIT;
    GRANT postgres TO fixture_operator WITH INHERIT FALSE, SET TRUE, ADMIN FALSE;
    GRANT USAGE ON SCHEMA identity,system TO postgres;
    GRANT SELECT ON identity.admin_memberships,identity.users,identity.email_credentials,identity.provider_links,
      system.audit_events,system.feature_flags TO postgres`);
  const operator=await open('fixture_operator');
  const state=async(client=operator,sql=check)=>{
    const rows=(await client.query(sql)).filter(result=>result.command==='SELECT').flatMap(result=>result.rows);
    assert.equal(rows.length,1);
    assert.deepEqual(Object.keys(rows[0]),['state']);
    return rows[0].state;
  };
  const denied=async(sql,reason)=>{
    await assert.rejects(operator.query(sql),reason);
    await operator.query('ROLLBACK');
  };
  const login=await open(logins.coordinator);
  const pin={...coordinatorServicePin(),classAclSha256:receipt.roles.coordinator.projected,
    forecastGraphSha256:receipt.roles.coordinator.separateMembershipForecast};
  const inspect=async()=>{
    await login.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SET LOCAL search_path=pg_catalog');
    try {return await inspectConnectorSession(login,pin);}
    finally {await login.query('ROLLBACK');}
  };
  assert.equal(await state(),'READY');
  await assert.rejects(inspect(),/login_or_group/);
  assert.equal(await state(operator,check.replaceAll('xwkb9quljkzd','wrongbranch')),'STOP_DRIFT');
  await denied(write(utc(-1900000)),/outside_window/);
  await denied(write(utc(60000)),/outside_window/);
  await run("BEGIN; SELECT pg_advisory_xact_lock(hashtext('lythaus-schema-migrations'))");
  try {await denied(write(start),/schema_operation_active/);}
  finally {await run('ROLLBACK');}
  for (const [fault,repair] of [
    ['ALTER VIEW system.acceptance_accounts SET (security_barrier=false)','ALTER VIEW system.acceptance_accounts SET (security_barrier=true)'],
    ['GRANT SELECT(id) ON system.acceptance_accounts TO fixture_operator','REVOKE SELECT(id) ON system.acceptance_accounts FROM fixture_operator'],
    ['GRANT SELECT ON system.feature_flags TO lythaus_jobs','REVOKE SELECT ON system.feature_flags FROM lythaus_jobs'],
    ['GRANT lythaus_auth_acceptance TO fixture_operator','REVOKE lythaus_auth_acceptance FROM fixture_operator'],
    ['ALTER ROLE '+logins.coordinator+' CREATEDB','ALTER ROLE '+logins.coordinator+' NOCREATEDB'],
    ['UPDATE identity.admin_memberships SET active=false WHERE active','UPDATE identity.admin_memberships SET active=true WHERE NOT active']
  ]) {
    await run(fault);
    assert.equal(await state(),'STOP_DRIFT',fault);
    await denied(write(start),/membership_precondition/);
    await run(repair);
    assert.equal(await state(),'READY');
  }
  await denied(write(start).replace(receipt.roles.coordinator.separateMembershipForecast,'0'.repeat(64)),/membership_postcondition/);
  assert.equal(await state(),'READY');
  await operator.query(write(start));
  assert.equal(await state(await open('fixture_operator')),'MEMBER_VERIFIED');
  await denied(write(start),/membership_precondition/);
  const {checks}=await inspect();
  assert.ok(checks.every(row=>row.actual===row.expected));
  assert.ok(deletesMatchReviewedGroup(checks));
  assert.equal(checks.filter(row=>row.category==='reviewed grant').length,76);
  await assert.rejects(login.query('SET ROLE lythaus_auth_acceptance'),{code:'42501'});
  await run('SET ROLE postgres; GRANT lythaus_auth_acceptance TO '+logins.coordinator+' WITH SET TRUE; RESET ROLE');
  assert.equal(await state(),'STOP_DRIFT');
  await assert.rejects(inspect(),/login_or_group/);
}
