import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {setTimeout as wait} from 'node:timers/promises';
import test from 'node:test';
import {renderCoordinatorGroup} from '../ci/new-core-coordinator-group.mjs';

const publicId='fixture00001';
const stamp=ms=>new Date(Date.now()+ms).toISOString().replace(/\.\d{3}Z$/,'Z');
const setup=`
CREATE ROLE postgres LOGIN NOSUPERUSER CREATEROLE;
ALTER DATABASE postgres OWNER TO postgres;
CREATE ROLE fixture_operator LOGIN NOINHERIT;
GRANT postgres TO fixture_operator WITH INHERIT FALSE, SET TRUE, ADMIN FALSE;
CREATE ROLE pscale_api_fixture00001 LOGIN NOINHERIT;
CREATE SCHEMA identity;
CREATE SCHEMA system;
CREATE TABLE identity.users(id int,status text,deleted_at timestamptz);
CREATE TABLE identity.admin_memberships(user_id int,role text,active boolean,revoked_at timestamptz,access_subject_hmac bytea);
CREATE TABLE identity.email_credentials(user_id int);
CREATE TABLE identity.provider_links(user_id int);
CREATE TABLE system.feature_flags(flag_key text,enabled boolean);
CREATE TABLE system.audit_events(action text,actor_id int,target_type text,target_id int);
INSERT INTO identity.users VALUES (1,'locked',NULL);
INSERT INTO identity.admin_memberships VALUES (1,'administrator',true,NULL,decode(repeat('aa',32),'hex'));
INSERT INTO system.feature_flags VALUES ('identity.first_admin_bootstrap_consumed',true);
INSERT INTO system.audit_events VALUES ('identity.first_admin_bootstrapped',1,'admin_membership',1);
GRANT USAGE ON SCHEMA identity,system TO postgres;
GRANT SELECT ON ALL TABLES IN SCHEMA identity,system TO postgres;`;

test('only the new empty coordinator group can be requested',()=>{
  for(const role of ['','1rggg2c6gwtc','llz7lfnin3rf','ewk14m4mlqyx','hmrt4jathnoj','vh7k6gc2ep8n',"invalid'"]){
    assert.throws(()=>renderCoordinatorGroup('before',role));
  }
  for(const start of [undefined,'2026-02-30T12:00:00Z',stamp(0)+"'"]) assert.throws(()=>renderCoordinatorGroup('transaction',publicId,start));
  assert.throws(()=>renderCoordinatorGroup('grant',publicId));
  const rendered=renderCoordinatorGroup('transaction',publicId,stamp(-10000));
  assert.deepEqual(rendered.match(/CREATE ROLE [^;]*;/g),['CREATE ROLE lythaus_auth_acceptance NOLOGIN NOINHERIT;']);
  assert.doesNotMatch(rendered,/\b(GRANT|REVOKE|ALTER|DROP|PASSWORD)\b/i);
});

test('non-superuser database owner can create only the approved empty group on isolated PostgreSQL 17',async()=>{
  const docker=(args,input)=>execFileSync('docker',args,{input,encoding:'utf8',stdio:['pipe','pipe','pipe'],timeout:20000}).trim();
  const cid=docker(['run','--pull=never','--rm','-d','--network','none','--tmpfs','/var/lib/postgresql/data',
    '-e','POSTGRES_USER=fixture_root','-e','POSTGRES_DB=postgres','-e','POSTGRES_HOST_AUTH_METHOD=trust',
    'postgres@sha256:d74eeac9a635390a49bc21bd49fccd973de707e2a53a76ac49b552b8712ec46f',
    '-c','cluster_name=fixture-service-xwkb9quljkzd','-c','listen_addresses=']);
  assert.match(cid,/^[a-f0-9]{64}$/);
  const sql=(input,user='fixture_operator')=>docker(['exec','-i',cid,'psql','-X','-qAt','-v','ON_ERROR_STOP=1','-U',user,'-d','postgres'],input);
  const root=input=>sql(input,'fixture_root');
  const read=phase=>sql(renderCoordinatorGroup(phase,publicId));
  const packet=()=>renderCoordinatorGroup('transaction',publicId,stamp(-60000));
  const absent=()=>assert.equal(root("SELECT count(*) FROM pg_roles WHERE rolname='lythaus_auth_acceptance'"),'0');
  try {
    for(let i=0;i<60;i++){
      try {
        if(docker(['exec',cid,'cat','/proc/1/comm'])==='postgres'
          && root("SELECT current_setting('server_version_num')::int/10000")==='17') break;
      } catch {}
      await wait(300);
    }
    assert.equal(root("SELECT current_setting('server_version_num')::int/10000"),'17');
    root(setup);
    assert.equal(read('before'),'t');assert.equal(read('after'),'f');
    for(const ms of [-1900000,60000]){
      assert.throws(()=>sql(renderCoordinatorGroup('transaction',publicId,stamp(ms))),/coordinator_group_window/);
      absent();
    }
    assert.throws(()=>sql(packet(),'pscale_api_fixture00001'),/permission denied/);
    assert.throws(()=>sql(packet().replaceAll('xwkb9quljkzd','fixtureother')),/coordinator_group_before/);
    assert.throws(()=>sql(packet().replace('NOLOGIN NOINHERIT','LOGIN NOINHERIT')),/coordinator_group_after/);
    absent();
    root('UPDATE system.feature_flags SET enabled=false');
    assert.equal(read('before'),'f');assert.throws(()=>sql(packet()),/coordinator_group_before/);
    root('UPDATE system.feature_flags SET enabled=true');
    root('GRANT SELECT(id) ON identity.users TO pscale_api_fixture00001');
    assert.throws(()=>sql(packet()),/coordinator_group_before/);absent();
    root('REVOKE SELECT(id) ON identity.users FROM pscale_api_fixture00001');
    sql(packet());
    assert.equal(read('after'),'t');assert.equal(read('before'),'f');
    assert.throws(()=>sql(packet()),/coordinator_group_before/);
    assert.equal(root("SELECT pg_has_role('pscale_api_fixture00001','lythaus_auth_acceptance','MEMBER')"),'f');
    root('GRANT lythaus_auth_acceptance TO pscale_api_fixture00001');
    assert.equal(read('after'),'f');
  } finally { docker(['stop','--time','4',cid]); }
});
