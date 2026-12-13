import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import pg from 'pg';
import {renderServiceMemberships,serviceMembershipChecks} from '../ci/new-core-production-service-memberships.mjs';

const address = new URL(process.env.SYNTHETIC_PG_URL);
assert.equal(address.hostname,'127.0.0.1');
assert.equal(address.pathname,'/postgres');
assert.equal(address.username,'fixture_root');
const root = new pg.Client({connectionString:address.href});
await root.connect();
try {
  const {rows:[server]} = await root.query(`SELECT current_setting('cluster_name') AS cluster, current_user AS executor,
    inet_server_addr()='127.0.0.1'::inet AND inet_client_addr()='127.0.0.1'::inet AS loopback,
    current_setting('server_version_num')::int / 10000 AS major,
    NOT EXISTS (SELECT FROM pg_roles WHERE rolname='postgres') AS fresh`);
  assert.deepEqual(server,{cluster:'fixture-xwkb9quljkzd',executor:'fixture_root',loopback:true,major:17,fresh:true});
  const read = file => readFileSync(new URL('../../database/planetscale/verification/'+file,import.meta.url),'utf8');
  const plan = JSON.parse(read('new-core-production-service-memberships.json'));
  const catalog = read('new-core-managed-production-contract.sql');
  await root.query(`CREATE ROLE postgres CREATEROLE NOINHERIT; ALTER DATABASE postgres OWNER TO postgres;
    SET ROLE postgres; CREATE SCHEMA identity; CREATE SCHEMA system; CREATE SCHEMA privacy;
    CREATE TYPE public.fixture_state AS ENUM ('active');
    CREATE FUNCTION public.fixture_active(public.fixture_state) RETURNS boolean LANGUAGE sql AS 'SELECT true';
    CREATE TABLE identity.users(id int,status text,deleted_at timestamptz);
    CREATE TABLE identity.admin_memberships(user_id int,role text,active boolean,revoked_at timestamptz,access_subject_hmac bytea);
    CREATE TABLE identity.email_credentials(user_id int); CREATE TABLE identity.provider_links(user_id int);
    CREATE TABLE privacy.legal_holds(active boolean); CREATE TABLE system.feature_flags(flag_key text,enabled boolean);
    CREATE TABLE system.audit_events(action text,actor_id int,target_type text,target_id int);
    INSERT INTO identity.users VALUES(1,'locked',NULL);
    INSERT INTO identity.admin_memberships VALUES(1,'administrator',true,NULL,decode(repeat('11',32),'hex'));
    INSERT INTO system.feature_flags VALUES('identity.first_admin_bootstrap_consumed',true);
    INSERT INTO system.audit_events VALUES('identity.first_admin_bootstrapped',1,'admin_membership',1)`);
  const pins=[];
  for (const p of plan) {
    const login='pscale_api_'+p.roleId;
    await root.query(`CREATE ROLE ${p.group} NOLOGIN NOINHERIT; CREATE ROLE ${login} LOGIN NOINHERIT`);
    const values=[login,p.group,'xwkb9quljkzd'];
    await root.query('SET search_path=pg_catalog,public');
    const {rows:[publicPath]}=await root.query(catalog,values);
    await root.query('SET search_path=pg_catalog');
    const {rows:[before]}=await root.query(catalog,values);
    assert.equal(before.class_boundary,true);
    assert.notEqual(publicPath.grant_sha256,before.grant_sha256);
    assert.equal(publicPath.graph_sha256,before.graph_sha256);
    const edge=`GRANT ${p.group} TO ${login} WITH INHERIT TRUE, SET FALSE, ADMIN FALSE GRANTED BY postgres`;
    await root.query('BEGIN');
    await root.query(edge);
    const {rows:[after]}=await root.query(catalog,values);
    assert.equal(after.candidate_boundary && after.class_boundary,true);
    assert.equal(before.grant_sha256,after.grant_sha256);
    await root.query('ROLLBACK');
    pins.push([p,before,after,publicPath]);
  }
  const exact=renderServiceMemberships('transaction');
  const invoke=async packet => {
    try { await root.query(packet); } catch(error) {await root.query('ROLLBACK');throw error;}
  };
  const edges=async()=>Number((await root.query(`SELECT count(*) AS n FROM pg_auth_members m
    JOIN pg_roles g ON g.oid=m.roleid JOIN pg_roles c ON c.oid=m.member
    WHERE g.rolname=ANY($1::text[]) AND c.rolname=ANY($2::text[])`,[plan.map(p=>p.group),plan.map(p=>'pscale_api_'+p.roleId)])).rows[0].n);
  await assert.rejects(invoke(exact),/service_role_before_drift/);
  assert.equal(await edges(),0);
  const useFixturePins = text => {
    for (const [p,before,after] of pins) text=text.replaceAll(p.classAclSha256,before.grant_sha256)
      .replaceAll(p.beforeGraphSha256,before.graph_sha256).replaceAll(p.forecastGraphSha256,after.graph_sha256);
    return text;
  };
  const fixture=useFixturePins(exact);
  const afterCheck=useFixturePins(serviceMembershipChecks(true));
  const beforeCheck=useFixturePins(serviceMembershipChecks(false));
  const publicPins=(text)=>pins.reduce((sql,[,before,,publicPath])=>
    sql.replaceAll(before.grant_sha256,publicPath.grant_sha256),text);
  await root.query('SET search_path=pg_catalog,public');
  assert.equal((await root.query(publicPins(beforeCheck))).rows[0].accepted,false);
  await assert.rejects(invoke(publicPins(fixture)),/service_role_before_drift/);
  assert.equal(await edges(),0);
  await root.query('SET search_path=pg_catalog');
  assert.equal((await root.query(beforeCheck)).rows[0].accepted,true);
  assert.equal((await root.query(afterCheck)).rows[0].accepted,false);
  await assert.rejects(invoke(fixture.replaceAll(pins.at(-1)[2].graph_sha256,'0'.repeat(64))),/service_role_after_drift/);
  assert.equal(await edges(),0);
  await invoke(fixture);
  assert.equal(await edges(),3);
  assert.equal((await root.query(afterCheck)).rows[0].accepted,true);
  await assert.rejects(invoke(fixture),/service_role_before_drift/);
  assert.equal(await edges(),3);
  console.log(JSON.stringify({packetSha256:createHash('sha256').update(exact).digest('hex'),livePinsRejectedFixture:true,
    fixtureCommitEdges:3,afterFailureRolledBackAll:true,replayDenied:true,enrollmentPreserved:true}));
} finally {await root.end();}
