import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { verifyProductionClass } from '../ci/new-core-managed-production-roles.mjs';

const address = new URL(process.env.SYNTHETIC_PG_URL);
assert.equal(address.hostname, '127.0.0.1');
assert.equal(address.pathname, '/postgres');
assert.equal(address.search, '');
const db = new pg.Client({ connectionString: address.href });
await db.connect();
try {
  const sql = await readFile(new URL('../../database/planetscale/verification/new-core-managed-role-inventory.sql', import.meta.url), 'utf8');
  const { rows: [server] } = await db.query(`SELECT current_setting('cluster_name') AS name,
    current_setting('server_version_num')::int / 10000 AS major, current_user AS executor,
    inet_server_addr() = '127.0.0.1'::inet AS server_loopback,
    inet_client_addr() = '127.0.0.1'::inet AS client_loopback, inet_server_port() AS port`);
  assert.deepEqual(server, {name: 'fixture-xwkb9quljkzd', major: 17, executor: 'postgres',
    server_loopback: true, client_loopback: true, port: Number(address.port || 5432)});
  assert.equal((await db.query("SELECT count(*)::int AS n FROM pg_namespace WHERE nspname IN ('privacy','identity','system','moderation')")).rows[0].n, 0);
  await db.query(`CREATE SCHEMA privacy; CREATE SCHEMA identity; CREATE SCHEMA system; CREATE SCHEMA moderation;
    CREATE TABLE privacy.legal_holds (active boolean);
    CREATE TABLE identity.auth_sessions (expires_at timestamptz);
    CREATE TABLE identity.users (id integer);
    CREATE TABLE identity.email_credentials (user_id integer, verified_at timestamptz, password_hash jsonb);
    CREATE TABLE identity.admin_memberships (id integer, active boolean);
    CREATE TABLE moderation.cases (state text);
    CREATE TABLE system.audit_events (id integer);
    CREATE TABLE system.outbox_events (dispatched_at timestamptz);
    CREATE FUNCTION identity.bootstrap_first_administrator(uuid,bytea,uuid,text) RETURNS boolean LANGUAGE SQL AS 'SELECT false';
    REVOKE EXECUTE ON FUNCTION identity.bootstrap_first_administrator(uuid,bytea,uuid,text) FROM PUBLIC;
    CREATE ROLE lythaus_runtime NOLOGIN NOINHERIT; CREATE ROLE lythaus_jobs NOLOGIN NOINHERIT;
    CREATE ROLE lythaus_privacy NOLOGIN NOINHERIT; CREATE ROLE lythaus_admin NOLOGIN NOINHERIT;
    CREATE ROLE pscale_api_000000000001 LOGIN; CREATE ROLE pscale_api_000000000002 LOGIN;
    GRANT lythaus_runtime TO pscale_api_000000000001 WITH INHERIT TRUE, SET FALSE;
    GRANT lythaus_privacy TO pscale_api_000000000002 WITH INHERIT TRUE, SET FALSE;
    CREATE ROLE pscale_api_000000000003 LOGIN;
    GRANT lythaus_admin TO pscale_api_000000000003 WITH INHERIT TRUE, SET FALSE;
    GRANT USAGE ON SCHEMA identity,moderation TO lythaus_admin;
    GRANT USAGE ON SCHEMA identity TO lythaus_runtime;
    GRANT USAGE ON SCHEMA identity,system,privacy TO lythaus_privacy;
    GRANT USAGE ON SCHEMA identity,system TO lythaus_jobs;
    GRANT SELECT ON identity.email_credentials TO lythaus_runtime,lythaus_jobs;
    GRANT SELECT (user_id,verified_at) ON identity.email_credentials TO lythaus_admin;
    GRANT SELECT (user_id), DELETE ON identity.email_credentials TO lythaus_privacy;
    GRANT SELECT ON identity.admin_memberships, moderation.cases TO lythaus_admin;
    GRANT EXECUTE ON FUNCTION identity.bootstrap_first_administrator(uuid,bytea,uuid,text) TO lythaus_admin;
    GRANT SELECT ON identity.auth_sessions TO lythaus_runtime;
    GRANT SELECT ON privacy.legal_holds TO lythaus_privacy;
    GRANT DELETE ON identity.admin_memberships,system.audit_events TO lythaus_privacy;`);
  async function inspect() {
    await db.query('BEGIN READ ONLY');
    try { return (await db.query(sql)).rows; }
    finally { await db.query('ROLLBACK'); }
  }
  assert.equal((await db.query(sql)).rows.length, 0, 'read-write session is ineligible');
  const [admin, jobs, privacy, productionAdmin, runtime] = await inspect();
  assert.equal(productionAdmin.role_class,'lythaus_production_admin');
  assert.equal(productionAdmin.class_present,false);
  assert.equal(jobs.candidate_count, '0');
  assert.equal(jobs.candidate_login_sha256, null);
  for (const row of [admin, privacy, runtime]) {
    assert.equal(row.candidate_count, '1');
    assert.match(row.candidate_login_sha256, /^[0-9a-f]{64}$/);
    assert.equal(row.class_restricted && row.candidate_restricted && row.inherit_only_edge && row.representative_read, true);
    assert.equal(row.audit_update || row.membership_insert_or_update, false);
    assert.equal(row.credential_hash_read, row === runtime);
    assert.equal(row.bootstrap_execute, row === admin);
    assert.equal(row.candidate_assumable_roles, '0');
    assert.equal(row.candidate_owned_objects, '0');
    assert.equal(row.candidate_direct_acl_dependencies, '0');
  }
  assert.equal(privacy.membership_delete && privacy.audit_delete && privacy.legal_hold_table_read, true);
  assert.equal(runtime.membership_delete || runtime.audit_delete || runtime.legal_hold_table_read, false);
  await db.query(`CREATE ROLE pscale_api_000000000004 LOGIN;
    GRANT lythaus_jobs TO pscale_api_000000000004 WITH INHERIT TRUE, SET FALSE;
    GRANT SELECT ON system.outbox_events TO lythaus_jobs;`);
  const qualified = await inspect();
  assert.equal(qualified.filter(row=>row.role_class!=='lythaus_production_admin').every(row => row.inherit_only_edge && row.representative_read), true);
  assert.equal(qualified.find(row => row.role_class === 'lythaus_jobs').credential_hash_read, true);
  for (const [login, role, allowed, denied] of [
    ['pscale_api_000000000001', 'lythaus_runtime', ['SELECT expires_at FROM identity.auth_sessions'], 'DELETE FROM identity.admin_memberships'],
    ['pscale_api_000000000002', 'lythaus_privacy', ['SELECT active FROM privacy.legal_holds', 'DELETE FROM identity.admin_memberships',
      'DELETE FROM system.audit_events'], 'UPDATE system.audit_events SET id=1'],
    ['pscale_api_000000000003', 'lythaus_admin', ['SELECT active FROM identity.admin_memberships', 'SELECT state FROM moderation.cases'],
      'UPDATE identity.admin_memberships SET active=false'],
    ['pscale_api_000000000004', 'lythaus_jobs', ['SELECT dispatched_at FROM system.outbox_events'], 'DELETE FROM system.audit_events'],
  ]) {
    await db.query('SET SESSION AUTHORIZATION ' + login);
    try {
      for (const command of allowed) await db.query(command);
      await db.query('SELECT user_id FROM identity.email_credentials WHERE false');
      for (const command of [denied, 'SET ROLE '+role]) {
        await assert.rejects(db.query(command), {code:'42501'});
      }
      const credentialRead = 'SELECT password_hash FROM identity.email_credentials WHERE false';
      if (role === 'lythaus_runtime' || role === 'lythaus_jobs') await db.query(credentialRead);
      else await assert.rejects(db.query(credentialRead), {code:'42501'});
    } finally { await db.query('RESET SESSION AUTHORIZATION'); }
  }
  const contract = await readFile(new URL('../../database/planetscale/verification/new-core-managed-production-contract.sql', import.meta.url),'utf8');
  const privateSession = await readFile(new URL('../../database/planetscale/verification/new-core-initial-admin-private-session.sql', import.meta.url),'utf8');
  const fixtureSchemas=['identity','system','moderation','privacy'];
  await db.query('CREATE ROLE pscale_api_000000000005 LOGIN');
  async function privateBoundary(login) {
    await db.query('SET SESSION AUTHORIZATION '+login);
    try {
      await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      return (await db.query(privateSession,[login,'xwkb9quljkzd',fixtureSchemas])).rows[0];
    } finally {
      await db.query('ROLLBACK'); await db.query('RESET SESSION AUTHORIZATION');
    }
  }
  assert.deepEqual(await privateBoundary('pscale_api_000000000005'),{primary_session:true,clean_login:true,no_application_authority:true});
  await db.query(`CREATE ROLE lythaus_production_admin NOLOGIN NOINHERIT;
    GRANT lythaus_production_admin TO pscale_api_000000000005 WITH INHERIT TRUE, SET FALSE;
    GRANT USAGE ON SCHEMA identity,moderation TO lythaus_production_admin;
    GRANT SELECT (active) ON identity.admin_memberships TO lythaus_production_admin;
    GRANT SELECT (state) ON moderation.cases TO lythaus_production_admin;`);
  assert.deepEqual(await privateBoundary('pscale_api_000000000005'),{primary_session:true,clean_login:false,no_application_authority:false});
  await db.query('GRANT lythaus_runtime,lythaus_privacy,lythaus_production_admin,lythaus_admin,lythaus_jobs TO postgres WITH ADMIN TRUE, INHERIT FALSE, SET FALSE');
  await db.query("SET search_path=pg_catalog");
  const classPins = new Map();
  async function qualify(label, positive) {
    const pin = classPins.get(label);
    const login = 'pscale_api_' + pin.roleId;
    await db.query('SET SESSION AUTHORIZATION ' + login);
    try {
      await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const check = verifyProductionClass(db,label,login,pin);
      if (positive) await check; else await assert.rejects(check);
    } finally {
      await db.query('ROLLBACK'); await db.query('RESET SESSION AUTHORIZATION');
    }
  }
  for (const [index,label] of ['lythaus_runtime','lythaus_privacy','lythaus_admin','lythaus_jobs'].entries()) {
    const roleId = String(label==='lythaus_admin'?5:index + 1).padStart(12,'0');
    const physical = label==='lythaus_admin'?'lythaus_production_admin':label;
    const {rows:[baseline]} = await db.query(contract,['pscale_api_'+roleId,physical,'xwkb9quljkzd']);
    classPins.set(label,{roleId,grantSha256:baseline.grant_sha256,graphSha256:baseline.graph_sha256});
    await qualify(label,true);
  }
  for (const [change,revoke,label] of [
    ['GRANT SELECT (password_hash) ON identity.email_credentials TO lythaus_production_admin','REVOKE SELECT (password_hash) ON identity.email_credentials FROM lythaus_production_admin','lythaus_admin'],
    ['GRANT EXECUTE ON FUNCTION identity.bootstrap_first_administrator(uuid,bytea,uuid,text) TO PUBLIC','REVOKE EXECUTE ON FUNCTION identity.bootstrap_first_administrator(uuid,bytea,uuid,text) FROM PUBLIC','lythaus_admin'],
    ['GRANT SELECT ON privacy.legal_holds TO lythaus_privacy WITH GRANT OPTION','REVOKE GRANT OPTION FOR SELECT ON privacy.legal_holds FROM lythaus_privacy','lythaus_privacy'],
    ['GRANT lythaus_runtime TO pscale_api_000000000004 WITH INHERIT FALSE, SET TRUE','REVOKE lythaus_runtime FROM pscale_api_000000000004','lythaus_jobs'],
    ['ALTER DEFAULT PRIVILEGES GRANT SELECT ON TABLES TO lythaus_jobs','ALTER DEFAULT PRIVILEGES REVOKE SELECT ON TABLES FROM lythaus_jobs','lythaus_jobs'],
    ['REVOKE DELETE ON system.audit_events FROM lythaus_privacy','GRANT DELETE ON system.audit_events TO lythaus_privacy','lythaus_privacy'],
  ]) {
    await db.query(change); await qualify(label,false); await db.query(revoke); await qualify(label,true);
  }
  await db.query(`GRANT lythaus_jobs TO pscale_api_000000000001 WITH INHERIT FALSE, SET TRUE;
    CREATE TABLE public.fixture_owned(id integer); ALTER TABLE public.fixture_owned OWNER TO pscale_api_000000000001;
    GRANT SELECT (password_hash) ON identity.email_credentials TO pscale_api_000000000001;
    GRANT EXECUTE ON FUNCTION identity.bootstrap_first_administrator(uuid,bytea,uuid,text) TO pscale_api_000000000001;`);
  const changed = await inspect();
  const compromised = changed.find(row => row.role_class === 'lythaus_runtime');
  assert.equal(changed.some(row => row.role_class === 'lythaus_jobs' && !row.inherit_only_edge), true);
  assert.equal(compromised.candidate_parent_edges, '2');
  assert.equal(compromised.candidate_assumable_roles, '1');
  assert.equal(compromised.candidate_owned_objects, '1');
  assert.ok(Number(compromised.candidate_direct_acl_dependencies) >= 2);
  assert.equal(compromised.credential_hash_read && compromised.bootstrap_execute, true);
  await qualify('lythaus_runtime',false);
  console.log('PG17 verified four role classes, Privacy erasure, per-role credential columns, denied SET, ownership and direct grants.');
} finally {
  await db.end();
}
