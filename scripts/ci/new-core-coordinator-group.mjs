// Offline only. This renderer has no database client or deployment capability.
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {capacityLogins} from './new-core-physical-capacity-budget.mjs';
import {enrollmentSql,destination} from './new-core-initial-admin-overlay.mjs';
import {APPLICATION_SCHEMAS} from './product-integrity-schema-contract.mjs';

const session=readFileSync(new URL('../../database/planetscale/verification/new-core-initial-admin-private-session.sql',import.meta.url),'utf8')
  .replaceAll('\r\n','\n').trim().replace(/;$/,'');
const settings=`SET LOCAL search_path=pg_catalog;
SET LOCAL TIME ZONE 'UTC';
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';
SET LOCAL row_security=off;
SET LOCAL ROLE postgres;`;

function checks(roleId,after) {
  const {coordinator}=capacityLogins({managedRoleId:roleId});
  if (destination.database!=='lythaus-new-core' || destination.databaseId!=='87dbkhprjh30'
    || destination.branchId!=='xwkb9quljkzd') throw Error('wrong_coordinator_destination');
  const schemas='ARRAY['+APPLICATION_SCHEMAS.map(s=>"'"+s+"'").join(',')+']';
  const login=session.replaceAll('$1',"'"+coordinator+"'").replaceAll('$2',"'xwkb9quljkzd'").replaceAll('$3',schemas);
  // The session belongs to the console operator. Use only the candidate's role
  // and authority checks here. Direct TLS authentication is a separate receipt.
  const group=after ? `EXISTS (SELECT FROM recipient g WHERE NOT (g.rolcanlogin OR g.rolinherit OR g.rolsuper
      OR g.rolcreatedb OR g.rolcreaterole OR g.rolreplication OR g.rolbypassrls)
    AND NOT EXISTS (SELECT FROM pg_auth_members WHERE member=g.oid)
    AND (SELECT count(*) FROM pg_auth_members WHERE roleid=g.oid)=1
    AND EXISTS (SELECT FROM pg_auth_members WHERE roleid=g.oid AND member='postgres'::regrole
      AND admin_option AND NOT set_option AND NOT inherit_option)
    AND NOT EXISTS (SELECT FROM pg_shdepend WHERE refclassid='pg_authid'::regclass AND refobjid=g.oid)
    AND NOT EXISTS (SELECT FROM pg_db_role_setting WHERE setrole=g.oid)
    AND NOT EXISTS (SELECT FROM pg_default_acl WHERE defaclrole=g.oid)
    AND NOT EXISTS (SELECT FROM pg_user_mappings WHERE umuser=g.oid))` : 'NOT EXISTS (SELECT FROM recipient)';
  return `WITH recipient AS (SELECT * FROM pg_roles WHERE rolname='lythaus_auth_acceptance'),
    candidate_state AS (${login})
SELECT current_user='postgres' AND pg_has_role(session_user,'postgres','SET')
    AND EXISTS (SELECT FROM pg_roles WHERE rolname=current_user AND rolcreaterole AND NOT rolsuper)
    AND current_database()='postgres' AND NOT pg_is_in_recovery()
    AND current_setting('server_version_num')::int/10000=17
    AND 'xwkb9quljkzd'=ANY(regexp_split_to_array(current_setting('cluster_name'),'[^a-z0-9]+'))
    AND EXISTS (SELECT FROM pg_database WHERE datname=current_database() AND datdba=current_user::regrole)
    AND NOT EXISTS (SELECT FROM pg_class WHERE relnamespace='system'::regnamespace AND starts_with(relname::text,'acceptance_'))
    AND NOT EXISTS (SELECT FROM pg_type WHERE typnamespace='system'::regnamespace AND starts_with(typname::text,'acceptance_'))
    AND EXISTS (SELECT FROM candidate_state WHERE clean_login AND no_application_authority)
    AND (${enrollmentSql})
    AND ${group} AS accepted`;
}

export function renderCoordinatorGroup(mode,roleId,start) {
  if (['before','after'].includes(mode) && start===undefined) {
    return `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
${settings}
${checks(roleId,mode==='after')};
COMMIT;
`;
  }
  if (mode!=='transaction' || typeof start!=='string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(start)
    || !Number.isFinite(Date.parse(start)) || new Date(start).toISOString()!==start.replace('Z','.000Z')) {
    throw Error('expected_exact_coordinator_group_window');
  }
  return `BEGIN ISOLATION LEVEL REPEATABLE READ READ WRITE;
${settings}
DO $coordinator_group$
DECLARE starts CONSTANT timestamptz := '${start}';
BEGIN
  IF clock_timestamp()<starts OR clock_timestamp()>=starts+interval '30 minutes'
    OR NOT pg_try_advisory_xact_lock(hashtext('lythaus-schema-migrations'))
    THEN RAISE EXCEPTION 'coordinator_group_window_or_conflict'; END IF;
  IF (${checks(roleId,false)}) IS DISTINCT FROM true THEN RAISE EXCEPTION 'coordinator_group_before'; END IF;
  CREATE ROLE lythaus_auth_acceptance NOLOGIN NOINHERIT;
  IF (${checks(roleId,true)}) IS DISTINCT FROM true THEN RAISE EXCEPTION 'coordinator_group_after'; END IF;
  IF clock_timestamp()>=starts+interval '30 minutes' THEN RAISE EXCEPTION 'coordinator_group_expired'; END IF;
END $coordinator_group$;
COMMIT;
`;
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  if (process.argv.length>5) throw Error('unexpected_argument');
  process.stdout.write(renderCoordinatorGroup(...process.argv.slice(2)));
}
