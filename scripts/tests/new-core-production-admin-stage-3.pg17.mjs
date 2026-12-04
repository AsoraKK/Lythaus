import assert from 'node:assert/strict';
import { destination } from '../ci/new-core-managed-production-roles.mjs';
import { membershipChecks, membershipGrant, renderMembershipPacket } from '../ci/new-core-production-admin-stage-3.mjs';

const login = 'pscale_api_llz7lfnin3rf';
const group = 'lythaus_production_admin';
const utc = offset => new Date(Date.now()+offset).toISOString().replace(/\.\d{3}Z$/,'Z');
const bootstrap = `SELECT identity.bootstrap_first_administrator(
  '018f0000-0000-7000-8000-000000000003',decode(repeat('02',32),'hex'),
  '018f0000-0000-7000-8000-000000000004','stage3-fixture') AS created`;
const graph = `SELECT roleid::regrole::text AS parent, member::regrole::text AS member, grantor::regrole::text AS grantor,
  inherit_option,set_option,admin_option FROM pg_auth_members ORDER BY roleid,member,grantor`;
const enrollment = `SELECT (SELECT jsonb_agg(to_jsonb(m)) FROM identity.admin_memberships m) AS memberships,
  (SELECT jsonb_agg(to_jsonb(u)) FROM identity.users u) AS principals,
  (SELECT jsonb_agg(to_jsonb(f)) FROM system.feature_flags f WHERE flag_key='identity.first_admin_bootstrap_consumed') AS latch,
  (SELECT jsonb_agg(to_jsonb(a)) FROM system.audit_events a WHERE action='identity.first_admin_bootstrapped') AS audit`;

export async function rehearseMembership({root,client,before,after}) {
  // Only inside the loopback PG17 cluster. Model the provider login and authorized console grantor.
  await root.query('ALTER ROLE '+login+' INHERIT');
  await root.query('CREATE ROLE stage3_console LOGIN NOINHERIT');
  await root.query('GRANT postgres TO stage3_console WITH INHERIT FALSE, SET TRUE, ADMIN FALSE');
  await root.query('GRANT pg_read_all_data TO postgres WITH INHERIT TRUE, SET FALSE, ADMIN FALSE');
  await root.query('GRANT pg_read_all_data TO stage3_console WITH INHERIT TRUE, SET FALSE, ADMIN FALSE');
  const originalGraph = (await root.query(graph)).rows;
  const originalEnrollment = (await root.query(enrollment)).rows;
  assert.equal((await root.query(bootstrap)).rows[0].created,false);
  const consoleSession = client('stage3_console');
  const candidate = client(login);
  // Native provider ACL/definition digests cannot be recreated in a disposable vanilla cluster.
  // Only the four expected digest literals are translated. The role names, grant, graph and checks stay exact.
  const production = destination.initialAdminOverlayProposal;
  const localize = sql => {
    for (const [live,fixture] of [[production.before.globalAclSha256,before.globalAclSha256],
      [production.after.globalAclSha256,after.globalAclSha256],[production.after.rawGrantSha256,after.rawGrantSha256],
      [production.after.definitionSha256,after.definitionSha256]]) {
      assert.ok(sql.includes(live));
      sql = sql.replaceAll(live,fixture);
    }
    return sql;
  };
  const run = async sql => {
    try { return await consoleSession.query(sql); }
    catch (error) { await consoleSession.query('ROLLBACK'); throw error; }
  };
  const read = async mode => {
    const results = await run(localize(await renderMembershipPacket(mode)));
    const {rows} = results.find(result => result.command==='SELECT');
    assert.equal(rows.length,1);
    return rows[0];
  };
  await consoleSession.connect();
  try {
    await candidate.connect();
    const packet = await renderMembershipPacket('transaction',utc(-60000));
    assert.equal(packet.split(membershipGrant).length,2);
    const {enrollment_digest:beforeEnrollment,...beforeChecks} = await read('before');
    assert.ok(Object.values(beforeChecks).every(v=>v===true));
    assert.match(beforeEnrollment,/^[0-9a-f]{64}$/);
    await assert.rejects(run(packet),/stage3_check_failed phase=0.*staged_fingerprints/);
    await assert.rejects(run(localize(await renderMembershipPacket('transaction',utc(-3600000)))),/stage3_window/);
    await assert.rejects(run(localize(await renderMembershipPacket('transaction',utc(3600000)))),/stage3_window/);
    await assert.rejects(candidate.query(localize(packet)),/stage3_operator/);
    await candidate.query('ROLLBACK');
    await root.query("BEGIN; SELECT pg_advisory_xact_lock(hashtext('lythaus-schema-migrations'))");
    try { await assert.rejects(run(localize(packet)),/stage3_conflict/); }
    finally { await root.query('ROLLBACK'); }
    const staged = localize(packet);
    const directSql = localize((await membershipChecks({directSession:true})).replaceAll('$1','true'));
    const guard = 'IF clock_timestamp()>=starts';
    assert.equal(staged.split(guard).length,2);
    await assert.rejects(run(staged.replace(guard,"RAISE EXCEPTION 'fixture_after_grant'; "+guard)),/fixture_after_grant/);
    assert.deepEqual((await root.query(graph)).rows,originalGraph);
    await assert.rejects(candidate.query('SELECT role FROM identity.admin_memberships'),{code:'42501'});

    const results = await run(staged);
    assert.equal(results.at(-1).command,'COMMIT');
    const {enrollment_digest:afterEnrollment,...afterChecks} = await read('after');
    assert.ok(Object.values(afterChecks).every(v=>v===true));
    assert.equal(afterEnrollment,beforeEnrollment);
    const finalGraph = (await root.query(graph)).rows;
    const newEdge = {parent:group,member:login,grantor:'postgres',inherit_option:true,set_option:false,admin_option:false};
    assert.deepEqual(finalGraph.filter(x=>x.parent===group && x.member===login),[newEdge]);
    assert.deepEqual(finalGraph.filter(x=>!(x.parent===group && x.member===login)),originalGraph);
    assert.equal((await candidate.query('SELECT current_user')).rows[0].current_user,login);
    await candidate.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    try {
      const {rows} = await candidate.query(directSql);
      assert.equal(rows.length,1);
      assert.equal(Object.keys(rows[0]).length,8);
      assert.ok(Object.values(rows[0]).every(flag => flag === true), JSON.stringify(rows[0]));
      assert.equal((await root.query(directSql)).rows[0].authenticated_session,false);
    } finally { await candidate.query('ROLLBACK'); }
    assert.deepEqual((await candidate.query('SELECT role,active FROM identity.admin_memberships')).rows,[{role:'administrator',active:true}]);
    await candidate.query('SELECT id,content_type,state FROM moderation.cases LIMIT 1');
    await candidate.query('BEGIN');
    const rateLimit = `INSERT INTO system.rate_limit_windows(scope,subject_hash,window_started_at,request_count,expires_at)
      VALUES ('test','synthetic',now(),1,now()+interval '1 minute')
      ON CONFLICT (scope,subject_hash,window_started_at) DO UPDATE SET request_count=system.rate_limit_windows.request_count+1
      WHERE system.rate_limit_windows.request_count<120 RETURNING request_count`;
    try {
      assert.equal((await candidate.query(rateLimit)).rows[0].request_count,1);
      assert.equal((await candidate.query(rateLimit)).rows[0].request_count,2);
    } finally { await candidate.query('ROLLBACK'); }
    const denied = ['SET ROLE '+group,'GRANT '+group+' TO stage3_console',
      'UPDATE identity.admin_memberships SET active=false WHERE false',
      'INSERT INTO identity.admin_memberships DEFAULT VALUES',
      'UPDATE system.feature_flags SET enabled=false WHERE false','DELETE FROM system.audit_events WHERE false',
      'INSERT INTO system.audit_events DEFAULT VALUES',
      'UPDATE system.rate_limit_windows SET expires_at=now() WHERE false',
      'SELECT metadata FROM system.audit_events LIMIT 0',bootstrap];
    for (const sql of denied) await assert.rejects(candidate.query(sql),{code:'42501'});
    assert.equal((await root.query(bootstrap)).rows[0].created,false);
    assert.deepEqual((await root.query(enrollment)).rows,originalEnrollment);
    await assert.rejects(run(staged),/stage3_check_failed phase=0/);
    assert.deepEqual((await root.query(graph)).rows,finalGraph);
    console.log(JSON.stringify({stage:3,oneMembership:true,fullEffectiveColumnSet:true,
      preexistingEnrollmentIdentical:true,bootstrapClosed:true,denials:denied.length,rateLimitUpsert:true,
      replayRejected:true,unapprovedGrantorRejected:true,concurrentOperationRejected:true,
      windowEnforced:true,productionFingerprintRejectedOnFixture:true,injectedFailureRolledBack:true}));
  } finally {
    await candidate.end();
    await consoleSession.end();
  }
}
