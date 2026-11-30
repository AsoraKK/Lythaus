import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import pg from 'pg';
import { grantManagedAdminSql } from '../ci/issue-isolated-managed-admin.mjs';
import { managedAdminPin, qualifyManagedAdmin } from '../ci/isolated-managed-admin-role.mjs';

const id = 'fixture00001', login = 'pscale_api_' + id;
const schemas = ['identity','system','moderation'];
const roles = [login,'lythaus_admin','lythaus_migrations','lythaus_jobs','lythaus_privacy','lythaus_runtime'];
const pin = managedAdminPin({id,name:'lythaus-isolated-admin',base_username:login,username:login + '.xwkb9quljkzd',
  database_name:'postgres',branch:{id:'xwkb9quljkzd',name:'main'},ready:true,default:false,expired:false,
  with_replication:false,ttl:null,expires_at:null,deleted_at:null,disabled_at:null,dropped_at:null,
  drop_failed:null,inherited_roles:[]},id);

async function connect(user, password, options) {
  const port = Number(process.env.ISOLATED_MANAGED_PG17_PORT);
  assert.ok(Number.isInteger(port) && port > 0 && port < 65536);
  const client = new pg.Client({host:'127.0.0.1',port,database:'postgres',user,password,options,
    ssl:false,connectionTimeoutMillis:4000});
  await client.connect();
  return client;
}

test('PG17 generated login inherits only the application contract and bootstraps once', async () => {
  const root = await connect('fixture_root','postgres');
  const clients = [];
  let committed = false;
  try {
    const observed = await root.query(`SELECT current_user='fixture_root' AND current_database()='postgres'
      AND current_setting('cluster_name')='fixture-vqa2g2xc9wsl'
      AND current_setting('server_version_num')::int / 10000=17
      AND EXISTS (SELECT FROM pg_roles WHERE rolname='postgres' AND rolsuper AND NOT rolcreaterole)
      AND NOT EXISTS (SELECT FROM pg_namespace WHERE nspname=ANY($1))
      AND NOT EXISTS (SELECT FROM pg_roles WHERE rolname=ANY($2)) AS disposable`, [schemas,roles]);
    assert.equal(observed.rows[0].disposable,true,'isolated empty loopback fixture required');
    await root.query('BEGIN');
    await root.query(`
      ALTER ROLE postgres NOSUPERUSER CREATEROLE;
      CREATE ROLE lythaus_admin LOGIN NOINHERIT PASSWORD 'fixture-admin-only';
      CREATE ROLE lythaus_migrations;
      CREATE ROLE lythaus_jobs;
      CREATE ROLE lythaus_privacy LOGIN PASSWORD 'fixture-outsider-only';
      CREATE ROLE lythaus_runtime;
      CREATE ROLE pscale_api_fixture00001 LOGIN PASSWORD 'fixture-managed-only';
      GRANT lythaus_admin TO postgres WITH ADMIN TRUE, INHERIT FALSE, SET FALSE;
      CREATE SCHEMA identity;
      CREATE SCHEMA system;
      CREATE SCHEMA moderation;
      CREATE TABLE identity.users(id uuid PRIMARY KEY,status text,display_name text);
      CREATE TABLE identity.admin_memberships(user_id uuid REFERENCES identity.users,access_subject_hmac bytea,role text,active boolean);
      CREATE TABLE system.feature_flags(flag_key text PRIMARY KEY,enabled boolean,policy_version text,updated_at timestamptz);
      CREATE TABLE system.audit_events(id uuid,actor_id uuid,action text,target_type text,target_id uuid,
        reason_code text,correlation_id text,metadata jsonb,created_at timestamptz);
      CREATE TABLE system.rate_limit_windows(request_count int);
      CREATE TABLE moderation.cases(id uuid);
      CREATE TABLE moderation.content_flags(id uuid);
      CREATE TABLE moderation.decisions(id uuid);
      CREATE FUNCTION system.read_first_admin_bootstrap_state() RETURNS boolean LANGUAGE sql AS 'SELECT false';
      REVOKE ALL ON FUNCTION system.read_first_admin_bootstrap_state() FROM PUBLIC;
      GRANT CONNECT ON DATABASE postgres TO lythaus_admin;
      GRANT USAGE ON SCHEMA moderation,identity,system TO lythaus_admin;
      GRANT USAGE ON SCHEMA identity TO lythaus_privacy;
      GRANT SELECT ON identity.admin_memberships,system.audit_events,moderation.cases,moderation.content_flags,moderation.decisions TO lythaus_admin;
      GRANT SELECT,INSERT,UPDATE ON system.rate_limit_windows TO lythaus_admin;
      INSERT INTO system.feature_flags VALUES ('identity.first_admin_bootstrap_consumed',false,'bootstrap-v1',now());
    `);
    const grants = readFileSync(new URL('../../database/planetscale/grants/roles.sql',import.meta.url),'utf8');
    const at = grants.indexOf('CREATE OR REPLACE FUNCTION identity.bootstrap_first_administrator(');
    assert.ok(at >= 0);
    await root.query(grants.slice(at));
    await root.query('COMMIT');
    committed = true;
    const managed = await connect(login,'fixture-managed-only','-c default_transaction_read_only=on -c search_path=pg_catalog');
    clients.push(managed);
    await assert.rejects(qualifyManagedAdmin(managed,pin,{session:true}),/boundary_failed/);
    const appAcls = () => root.query(`SELECT n.nspname,c.relname,c.relacl::text FROM pg_class c
      JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=ANY($1) ORDER BY 1,2`,[schemas]);
    const before = await appAcls();
    const operator = await connect('postgres','postgres');
    clients.push(operator);
    await operator.query(grantManagedAdminSql(pin));
    await qualifyManagedAdmin(managed,pin,{session:true});
    assert.deepEqual((await appAcls()).rows,before.rows);
    await assert.rejects(managed.query('SET ROLE lythaus_admin'),{code:'42501'});
    await assert.rejects(managed.query('GRANT lythaus_admin TO lythaus_privacy'),{code:/42501|25006/});
    for (const [alter,undo] of [
      ['GRANT SELECT ON identity.users TO ' + login,'REVOKE SELECT ON identity.users FROM ' + login],
      ['GRANT SELECT (status) ON identity.users TO ' + login,'REVOKE SELECT (status) ON identity.users FROM ' + login],
      ["ALTER ROLE " + login + " SET work_mem TO '16MB'",'ALTER ROLE ' + login + ' RESET work_mem'],
      ['CREATE SCHEMA fixture_owned AUTHORIZATION ' + login,'DROP SCHEMA fixture_owned'],
      ['GRANT pg_read_all_data TO ' + login,'REVOKE pg_read_all_data FROM ' + login],
      ['GRANT lythaus_admin TO ' + login + ' WITH SET TRUE GRANTED BY postgres',
       'GRANT lythaus_admin TO ' + login + ' WITH SET FALSE GRANTED BY postgres'],
      ['GRANT lythaus_admin TO ' + login + ' WITH ADMIN TRUE GRANTED BY postgres',
       'GRANT lythaus_admin TO ' + login + ' WITH ADMIN FALSE GRANTED BY postgres'],
    ]) {
      await root.query(alter);
      try { await assert.rejects(qualifyManagedAdmin(managed,pin,{session:true}),/boundary_failed/,alter); }
      finally { await root.query(undo); }
      await qualifyManagedAdmin(managed,pin,{session:true});
    }
    const outsider = await connect('lythaus_privacy','fixture-outsider-only');
    clients.push(outsider);
    const bootstrap = 'SELECT identity.bootstrap_first_administrator($1,$2,$3,$4) AS created';
    const params = ['019386ea-03c0-7000-8000-000000000001',Buffer.alloc(32,1),
      '019386ea-03c0-7000-8000-000000000002','isolated-ci'];
    await assert.rejects(outsider.query(bootstrap,params),{code:'42501'});
    const actor = await connect(login,'fixture-managed-only');
    clients.push(actor);
    await assert.rejects(actor.query('GRANT lythaus_admin TO lythaus_privacy'),{code:'42501'});
    await assert.rejects(actor.query('INSERT INTO identity.admin_memberships DEFAULT VALUES'),{code:'42501'});
    assert.equal((await actor.query(bootstrap,params)).rows[0].created,true);
    assert.equal((await actor.query(bootstrap,['019386ea-03c0-7000-8000-000000000003',Buffer.alloc(32,2),
      '019386ea-03c0-7000-8000-000000000004','isolated-repeat'])).rows[0].created,false);
    assert.equal((await actor.query('SELECT role FROM identity.admin_memberships WHERE access_subject_hmac=$1',[params[1]])).rows[0].role,'administrator');
    assert.equal((await actor.query('SELECT role FROM identity.admin_memberships WHERE access_subject_hmac=$1',[Buffer.alloc(32,9)])).rowCount,0);
    assert.deepEqual((await root.query(`SELECT (SELECT count(*)::int FROM identity.admin_memberships) AS members,
      (SELECT count(*)::int FROM system.feature_flags WHERE enabled) AS consumed,
      (SELECT count(*)::int FROM system.audit_events WHERE action='identity.first_admin_bootstrapped') AS events`)).rows[0],
    {members:1,consumed:1,events:1});
    await root.query('ALTER ROLE lythaus_admin NOLOGIN');
    await qualifyManagedAdmin(managed,pin,{session:true});
  } finally {
    await Promise.all(clients.map(client => client.end()));
    try {
      await root.query('ROLLBACK');
      if (committed) await root.query(`BEGIN;
        DROP SCHEMA moderation,identity,system CASCADE;
        REVOKE CONNECT ON DATABASE postgres FROM lythaus_admin;
        DROP ROLE pscale_api_fixture00001,lythaus_admin,lythaus_migrations,lythaus_jobs,lythaus_privacy,lythaus_runtime;
        ALTER ROLE postgres SUPERUSER NOCREATEROLE; COMMIT;`);
    } finally { await root.end(); }
  }
});
