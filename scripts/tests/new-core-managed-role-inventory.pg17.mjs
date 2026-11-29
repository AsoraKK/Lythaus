import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import pg from 'pg';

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
    inet_server_addr() = '127.0.0.1'::inet AS loopback`);
  assert.deepEqual(server, {name: 'fixture-xwkb9quljkzd', major: 17, executor: 'postgres', loopback: true});
  assert.equal((await db.query("SELECT count(*)::int AS n FROM pg_namespace WHERE nspname IN ('privacy','identity','system')")).rows[0].n, 0);
  await db.query(`CREATE SCHEMA privacy; CREATE SCHEMA identity; CREATE SCHEMA system;
    CREATE TABLE privacy.legal_holds (active boolean);
    CREATE TABLE identity.auth_sessions (expires_at timestamptz);
    CREATE TABLE identity.email_credentials (password_hash jsonb);
    CREATE TABLE identity.admin_memberships (id integer);
    CREATE TABLE system.audit_events (id integer);
    CREATE TABLE system.outbox_events (dispatched_at timestamptz);
    CREATE FUNCTION identity.bootstrap_first_administrator(uuid,bytea,uuid,text) RETURNS boolean LANGUAGE SQL AS 'SELECT false';
    REVOKE EXECUTE ON FUNCTION identity.bootstrap_first_administrator(uuid,bytea,uuid,text) FROM PUBLIC;
    CREATE ROLE lythaus_runtime NOLOGIN NOINHERIT; CREATE ROLE lythaus_jobs NOLOGIN NOINHERIT;
    CREATE ROLE lythaus_privacy NOLOGIN NOINHERIT;
    CREATE ROLE pscale_api_000000000001 LOGIN; CREATE ROLE pscale_api_000000000002 LOGIN;
    GRANT lythaus_runtime TO pscale_api_000000000001 WITH INHERIT TRUE, SET FALSE;
    GRANT lythaus_privacy TO pscale_api_000000000002 WITH INHERIT TRUE, SET FALSE;
    GRANT SELECT ON identity.auth_sessions TO lythaus_runtime;
    GRANT SELECT ON privacy.legal_holds TO lythaus_privacy;
    GRANT DELETE ON identity.admin_memberships,system.audit_events TO lythaus_privacy;`);
  async function inspect() {
    await db.query('BEGIN READ ONLY');
    try { return (await db.query(sql)).rows; }
    finally { await db.query('ROLLBACK'); }
  }
  assert.equal((await db.query(sql)).rows.length, 0, 'read-write session is ineligible');
  const [jobs, privacy, runtime] = await inspect();
  assert.equal(jobs.candidate_count, '0');
  assert.equal(jobs.candidate_login_sha256, null);
  for (const row of [privacy, runtime]) {
    assert.equal(row.candidate_count, '1');
    assert.match(row.candidate_login_sha256, /^[0-9a-f]{64}$/);
    assert.equal(row.class_restricted && row.candidate_restricted && row.inherit_only_edge && row.representative_read, true);
    assert.equal(row.credential_hash_read || row.bootstrap_execute || row.audit_update || row.membership_insert_or_update, false);
    assert.equal(row.candidate_assumable_roles, '0');
    assert.equal(row.candidate_owned_objects, '0');
    assert.equal(row.candidate_direct_acl_dependencies, '0');
  }
  assert.equal(privacy.membership_delete && privacy.audit_delete && privacy.legal_hold_table_read, true);
  assert.equal(runtime.membership_delete || runtime.audit_delete || runtime.legal_hold_table_read, false);
  await db.query(`GRANT lythaus_jobs TO pscale_api_000000000001 WITH INHERIT FALSE, SET TRUE;
    CREATE TABLE public.fixture_owned(id integer); ALTER TABLE public.fixture_owned OWNER TO pscale_api_000000000001;
    GRANT SELECT (password_hash) ON identity.email_credentials TO pscale_api_000000000001;
    GRANT EXECUTE ON FUNCTION identity.bootstrap_first_administrator(uuid,bytea,uuid,text) TO pscale_api_000000000001;`);
  const changed = await inspect();
  assert.equal(changed[0].inherit_only_edge, false);
  assert.equal(changed[2].candidate_parent_edges, '2');
  assert.equal(changed[2].candidate_assumable_roles, '1');
  assert.equal(changed[2].candidate_owned_objects, '1');
  assert.ok(Number(changed[2].candidate_direct_acl_dependencies) >= 2);
  assert.equal(changed[2].credential_hash_read && changed[2].bootstrap_execute, true);
  console.log('PG17 managed class inventory verified missing candidates, class-specific denials, SET, ownership and direct grants.');
} finally {
  await db.end();
}
