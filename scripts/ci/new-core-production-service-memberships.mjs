import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {enrollmentSql} from './new-core-initial-admin-overlay.mjs';

const read = file => readFileSync(new URL('../../' + file, import.meta.url), 'utf8').replaceAll('\r\n','\n');
const manifest = JSON.parse(read('infrastructure/cloudflare/production-database-transition.json')).destination;
const plan = JSON.parse(read('database/planetscale/verification/new-core-production-service-memberships.json'));
const contract = read('database/planetscale/verification/new-core-managed-production-contract.sql').trim().replace(/;$/, '');
const approvedGroups = ['lythaus_jobs','lythaus_privacy','lythaus_runtime'];

function checkedPlan() {
  if (manifest.databaseId !== '87dbkhprjh30' || manifest.branchId !== 'xwkb9quljkzd'
    || plan.length !== approvedGroups.length || new Set(plan.map(p => p.roleId)).size !== plan.length) throw Error('service_role_plan_target');
  return plan.map((p,i) => {
    const identity = manifest.managedProductionRoles[p.group];
    if (p.group !== approvedGroups[i] || !/^[a-z0-9]{12}$/.test(p.roleId) || identity?.roleId !== p.roleId
      || identity.providerName !== 'lythaus-production-' + p.group.slice('lythaus_'.length)
      || [manifest.productionAdminDiagnostic.managedRoleId,'1rggg2c6gwtc'].includes(p.roleId)
      || ![p.classAclSha256,p.beforeGraphSha256,p.forecastGraphSha256].every(v => /^[a-f0-9]{64}$/.test(v))
      || p.beforeGraphSha256 === p.forecastGraphSha256) throw Error('service_role_plan_pin');
    return {...p,login:'pscale_api_' + p.roleId};
  });
}

export function serviceMembershipChecks(after) {
  if (typeof after !== 'boolean') throw Error('service_role_phase');
  const rows = checkedPlan().map(p => `('${p.group}','${p.login}','${p.classAclSha256}','${after ? p.forecastGraphSha256 : p.beforeGraphSha256}')`);
  const catalog = contract.replaceAll('$1','p.login').replaceAll('$2','p.grp').replaceAll('$3',"'xwkb9quljkzd'");
  return `WITH proposed(grp,login,acl,graph) AS (VALUES ${rows.join(',\n')}),
    checks AS (
      SELECT p.grp, c.rolcanlogin AND NOT (c.rolsuper OR c.rolcreaterole OR c.rolcreatedb OR c.rolreplication OR c.rolbypassrls)
        AND NOT (g.rolcanlogin OR g.rolinherit OR g.rolsuper OR g.rolcreaterole OR g.rolcreatedb OR g.rolreplication OR g.rolbypassrls)
        AND NOT EXISTS (SELECT FROM pg_auth_members WHERE member=g.oid)
        AND NOT EXISTS (SELECT FROM pg_db_role_setting WHERE setrole IN (g.oid,c.oid))
        AND NOT EXISTS (SELECT FROM pg_user_mappings WHERE umuser IN (0,g.oid,c.oid))
        AND NOT EXISTS (SELECT FROM pg_shdepend WHERE refclassid='pg_authid'::regclass AND refobjid=c.oid)
        AND (c.rolvaliduntil IS NULL OR c.rolvaliduntil='infinity'::timestamptz)
        AND x.class_boundary AND x.grant_sha256=p.acl AND x.graph_sha256=p.graph
        AND ${after ? 'x.candidate_boundary' : 'NOT EXISTS (SELECT FROM pg_auth_members WHERE member=c.oid)'} AS accepted
      FROM proposed p JOIN pg_roles c ON c.rolname=p.login JOIN pg_roles g ON g.rolname=p.grp
      CROSS JOIN LATERAL (${catalog}) x
    ) SELECT current_database()='postgres' AND NOT pg_is_in_recovery()
        AND current_setting('search_path')='pg_catalog'
        AND current_setting('server_version_num')::int / 10000=17
        AND 'xwkb9quljkzd'=ANY(regexp_split_to_array(current_setting('cluster_name'),'[^a-z0-9]+'))
        AND count(*)=3 AND count(*) FILTER (WHERE accepted)=3
        AND (${enrollmentSql}) AS accepted FROM checks`;
}

export function renderServiceMemberships(mode) {
  const setup = "SET LOCAL search_path=pg_catalog;\nSET LOCAL row_security=off;\nSET LOCAL lock_timeout='3s';\nSET LOCAL statement_timeout='30s';";
  if (['before','after'].includes(mode)) {
    return `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;\n${setup}\n${serviceMembershipChecks(mode === 'after')};\nCOMMIT;\n`;
  }
  if (mode !== 'transaction') throw Error('expected_before_transaction_or_after');
  const grants = checkedPlan().map(p => `GRANT ${p.group} TO ${p.login} WITH INHERIT TRUE, SET FALSE, ADMIN FALSE GRANTED BY postgres;`);
  return `BEGIN ISOLATION LEVEL REPEATABLE READ READ WRITE;
${setup}
DO $service_roles$
BEGIN
  IF NOT pg_has_role(session_user,'postgres','SET') THEN RAISE EXCEPTION 'service_role_operator'; END IF;
  SET LOCAL ROLE postgres;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname=current_user AND rolcreaterole AND NOT rolsuper)
    OR NOT EXISTS (SELECT FROM pg_database WHERE datname=current_database() AND datdba=current_user::regrole)
    OR NOT pg_try_advisory_xact_lock(hashtext('lythaus-schema-migrations')) THEN RAISE EXCEPTION 'service_role_grantor_or_lock'; END IF;
  IF (${serviceMembershipChecks(false)}) IS DISTINCT FROM true THEN RAISE EXCEPTION 'service_role_before_drift'; END IF;
  ${grants.join('\n  ')}
  IF (${serviceMembershipChecks(true)}) IS DISTINCT FROM true THEN RAISE EXCEPTION 'service_role_after_drift'; END IF;
END $service_roles$;
COMMIT;
`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 3) throw Error('expected_single_mode');
  process.stdout.write(renderServiceMemberships(process.argv[2]));
}
