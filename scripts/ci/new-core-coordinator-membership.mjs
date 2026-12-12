// Offline renderer for the existing PlanetScale database owner. No connection or API client.
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {receipt,forecastSha256} from './new-core-coordinator-view-control.mjs';
import {capacityLogins,coordinatorPin} from './new-core-physical-capacity-budget.mjs';
import {destination,enrollmentSql} from './new-core-initial-admin-overlay.mjs';
import {branch,contract} from './new-core-service-session-inputs.mjs';

const groups={isolated:'lythaus_admin',admin:'lythaus_production_admin',jobs:'lythaus_jobs',
  privacy:'lythaus_privacy',runtime:'lythaus_runtime',coordinator:'lythaus_auth_acceptance'};
const sha=text=>createHash('sha256').update(text).digest('hex');
const logins=capacityLogins();
const settings=`SET LOCAL search_path=pg_catalog;
SET LOCAL TIME ZONE 'UTC';
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';
SET LOCAL row_security=off;
SET LOCAL ROLE postgres;`;

function stateQuery() {
  const sql=contract.replaceAll('\r\n','\n');
  const expected=receipt.roles.coordinator;
  if (destination.database!=='lythaus-new-core' || destination.databaseId!=='87dbkhprjh30'
    || destination.branchId!==branch || branch!=='xwkb9quljkzd'
    || sha(sql)!=='f91c615b75d9c0e0299db6daa01a7681eb22ecbefab7115625cfa1b6dea3211b'
    || sha(JSON.stringify(receipt))!==forecastSha256 || coordinatorPin.managedRoleId!==receipt.roleId
    || coordinatorPin.classAclSha256!==expected.projected || coordinatorPin.connectorId!==null
    || coordinatorPin.forecastGraphSha256!==expected.separateMembershipForecast) throw Error('membership_source_drift');
  const pins=Object.entries(groups).map(([key,group])=>{
    const pin=receipt.roles[key];
    return `('${logins[key]}','${group}','${pin.projected}','${pin.graph}')`;
  }).join(',\n  ');
  // This session is the owner, never the provider login. Check the target here and
  // use the common contract for the six candidates' grants and role memberships.
  const catalog=sql.trim().replace(/;$/,'').replaceAll('$1','pin.login').replaceAll('$2','pin.class_name')
    .replaceAll('$3',"'"+branch+"'");
  return `WITH pins(login,class_name,acl,graph) AS (VALUES
  ${pins}
), measured AS (
  SELECT pin.*,x.* FROM pins pin CROSS JOIN LATERAL (
${catalog}
  ) x
), views AS (
  SELECT oid,relname,relowner,reloptions,relacl FROM pg_class
  WHERE relnamespace='system'::regnamespace AND relkind='v' AND starts_with(relname::text,'acceptance_')
), definitions AS (
  SELECT relname,pg_get_userbyid(relowner) AS owner,reloptions,pg_get_viewdef(oid,false) AS definition FROM views
), rights AS (
  SELECT a.* FROM views v CROSS JOIN LATERAL aclexplode(v.relacl) a
  UNION ALL SELECT a.* FROM views v JOIN pg_attribute t ON t.attrelid=v.oid
    CROSS JOIN LATERAL aclexplode(t.attacl) a WHERE t.attnum>0 AND NOT t.attisdropped
), verified AS (
  SELECT m.graph_sha256,m.graph,m.candidate_boundary,c.oid AS login_id,g.oid AS group_id
  FROM measured m JOIN pg_roles c ON c.rolname=m.login JOIN pg_roles g ON g.rolname=m.class_name
  WHERE m.class_name='lythaus_auth_acceptance'
    AND current_user='postgres' AND pg_has_role(session_user,'postgres','SET')
    AND EXISTS (SELECT FROM pg_roles WHERE rolname=current_user AND rolcreaterole AND NOT rolsuper)
    AND current_database()='postgres' AND NOT pg_is_in_recovery()
    AND current_setting('server_version_num')::int/10000=17
    AND current_setting('transaction_isolation')='repeatable read'
    AND '${branch}'=ANY(regexp_split_to_array(current_setting('cluster_name'),'[^a-z0-9]+'))
    AND EXISTS (SELECT FROM pg_database WHERE datname=current_database() AND datdba=current_user::regrole)
    AND (${enrollmentSql})
    AND (SELECT count(*)=6 AND encode(sha256(convert_to(array_to_json(array_agg(d ORDER BY d.relname COLLATE "C"))::text,
      'UTF8')),'hex')='d31aecbe0e4f4267053d1775fe4b9cd1962b298ddf3c8ad9beecb84028bf12da' FROM definitions d)
    AND NOT EXISTS (SELECT FROM rights WHERE grantee NOT IN ('lythaus_migrations'::regrole,g.oid)
      OR grantor<>'lythaus_migrations'::regrole OR is_grantable)
    AND (SELECT count(*)=6 AND count(*) FILTER (WHERE class_boundary AND grant_sha256=acl
      AND (class_name='lythaus_auth_acceptance' OR (candidate_boundary AND graph_sha256=graph)))=6 FROM measured)
    AND NOT (g.rolcanlogin OR g.rolinherit OR g.rolsuper OR g.rolcreatedb OR g.rolcreaterole OR g.rolreplication OR g.rolbypassrls)
    AND NOT EXISTS (SELECT FROM pg_auth_members WHERE member=g.oid)
    AND NOT EXISTS (SELECT FROM pg_user_mappings WHERE umuser IN (0,c.oid,g.oid))
    AND NOT EXISTS (SELECT FROM pg_db_role_setting WHERE setrole IN (c.oid,g.oid))
    AND NOT EXISTS (SELECT FROM pg_default_acl WHERE defaclrole IN (c.oid,g.oid))
    AND c.rolcanlogin AND NOT (c.rolsuper OR c.rolbypassrls OR c.rolcreatedb OR c.rolcreaterole OR c.rolreplication)
    AND (c.rolvaliduntil IS NULL OR c.rolvaliduntil='infinity'::timestamptz)
    AND NOT EXISTS (SELECT FROM pg_shdepend WHERE refclassid='pg_authid'::regclass AND refobjid=c.oid)
)
SELECT coalesce((SELECT CASE
  WHEN graph_sha256=graph AND NOT candidate_boundary
    AND NOT EXISTS (SELECT FROM pg_auth_members WHERE member=login_id)
    AND (SELECT count(*) FROM pg_auth_members WHERE roleid=group_id)=1 THEN 'READY'
  WHEN graph_sha256='${expected.separateMembershipForecast}' AND candidate_boundary
    AND (SELECT count(*) FROM pg_auth_members WHERE roleid=group_id)=2
    AND EXISTS (SELECT FROM pg_auth_members WHERE roleid=group_id AND member=login_id
      AND grantor='postgres'::regrole AND inherit_option AND NOT set_option AND NOT admin_option)
    THEN 'MEMBER_VERIFIED' END FROM verified),'STOP_DRIFT') AS state`;
}

export function membershipSql(mode,start) {
  const state=stateQuery();
  if (mode==='check' && start===undefined) {
    return `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
${settings}
${state};
COMMIT;
`;
  }
  if (mode!=='transaction' || typeof start!=='string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(start)
    || !Number.isFinite(Date.parse(start)) || new Date(start).toISOString()!==start.replace('Z','.000Z')) {
    throw Error('invalid_membership_window');
  }
  return `BEGIN ISOLATION LEVEL REPEATABLE READ READ WRITE;
${settings}
DO $coordinator$
DECLARE
  opens CONSTANT timestamptz := '${start}';
  closes CONSTANT timestamptz := opens + interval '30 minutes';
  observed text;
BEGIN
  IF NOT pg_try_advisory_xact_lock(hashtext('lythaus-schema-migrations')) THEN
    RAISE EXCEPTION 'schema_operation_active';
  END IF;
  FOR phase IN 0..1 LOOP
    IF clock_timestamp()<opens OR clock_timestamp()>=closes THEN RAISE EXCEPTION 'outside_window'; END IF;
    SELECT state INTO STRICT observed FROM (
${state}
    ) snapshot;
    IF clock_timestamp()>=closes THEN RAISE EXCEPTION 'outside_window'; END IF;
    IF phase=0 THEN
      IF observed IS DISTINCT FROM 'READY' THEN RAISE EXCEPTION 'membership_precondition'; END IF;
      GRANT lythaus_auth_acceptance TO ${logins.coordinator} WITH INHERIT TRUE, SET FALSE, ADMIN FALSE GRANTED BY postgres;
    ELSIF observed IS DISTINCT FROM 'MEMBER_VERIFIED' THEN
      RAISE EXCEPTION 'membership_postcondition';
    END IF;
  END LOOP;
END
$coordinator$;
COMMIT;
`;
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  if (process.argv.length>4) throw Error('unexpected_argument');
  process.stdout.write(membershipSql(process.argv[2],process.argv[3]));
}
