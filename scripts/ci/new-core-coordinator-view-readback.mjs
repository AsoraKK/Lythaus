import {createHash} from 'node:crypto';
import packet from '../../database/planetscale/proposals/new-core-auth-acceptance-views.json' with {type:'json'};
import {managedRoleId} from './new-core-coordinator-view-forecast.mjs';
import {expectedDelta,projectedCatalog} from './new-core-coordinator-view-projection.mjs';
import {capacityLogins} from './new-core-physical-capacity-budget.mjs';
import {enrollmentSql} from './new-core-initial-admin-overlay.mjs';
import {branch,contract,permissions} from './new-core-service-session-inputs.mjs';
import {runtimeCatalog} from './new-core-service-session-runtime.mjs';
import {verifyCoordinatorViews} from './new-core-service-session-coordinator.mjs';

const groups={isolated:'lythaus_admin',admin:'lythaus_production_admin',jobs:'lythaus_jobs',
  privacy:'lythaus_privacy',runtime:'lythaus_runtime',coordinator:'lythaus_auth_acceptance'};
const logins=capacityLogins({managedRoleId});
const hash=value=>typeof value==='string' && /^[0-9a-f]{64}$/.test(value);
const check=(valid,code)=>{if (!valid) throw Error(code);};
const fields=(value,keys)=>value && Object.keys(value).length===keys.length && keys.every(key=>Object.hasOwn(value,key));

export function forecastDigest(receipt) {
  requireForecast(receipt);
  return createHash('sha256').update(JSON.stringify(receipt)).digest('hex');
}

function requireForecast(receipt) {
  check(fields(receipt,['status','packetSha256','ordinarySlots','roleId','views','typeEntries','coordinatorGrants','roles'])
    && receipt.status==='COORDINATOR_VIEW_FORECAST_READ_ONLY' && receipt.roleId===managedRoleId
    && receipt.packetSha256===packet.statementsSha256 && receipt.views===6
    && receipt.typeEntries===12 && receipt.coordinatorGrants===76
    && Number.isSafeInteger(receipt.ordinarySlots) && receipt.ordinarySlots>0
    && fields(receipt.roles,Object.keys(groups)),'unreviewed_forecast');
  for(const label of Object.keys(groups)) {
    const pin=receipt.roles[label];
    const keys=['before','projected','graph'];
    if (label==='coordinator') keys.push('separateMembershipForecast');
    check(fields(pin,keys) && [pin.before,pin.projected,pin.graph].every(hash) && pin.before!==pin.projected &&
      (label==='coordinator'?hash(pin.separateMembershipForecast) && pin.graph!==pin.separateMembershipForecast
        :!Object.hasOwn(pin,'separateMembershipForecast')),'missing_forecast_fingerprint');
  }
}

const boundaries=`WITH views AS (
    SELECT oid,relacl,relowner FROM pg_class WHERE relnamespace='system'::regnamespace
      AND relkind='v' AND starts_with(relname::text,'acceptance_')
  ), rights AS (
    SELECT a.* FROM views v CROSS JOIN LATERAL aclexplode(v.relacl) a
    UNION ALL SELECT a.* FROM views v JOIN pg_attribute c ON c.attrelid=v.oid
      CROSS JOIN LATERAL aclexplode(c.attacl) a WHERE c.attnum>0 AND NOT c.attisdropped
  )
  SELECT current_user='lythaus_migrations' AND session_user=current_user
    AND current_setting('transaction_isolation')='repeatable read'
    AND current_setting('transaction_read_only')=$2
    AND current_setting('search_path')='pg_catalog'
    AND current_database()='postgres' AND NOT pg_is_in_recovery()
    AND current_setting('server_version_num')::integer/10000=17
    AND 'xwkb9quljkzd'=ANY(regexp_split_to_array(current_setting('cluster_name'),'[^a-z0-9]+'))
    AND (${enrollmentSql})
    AND (SELECT count(*)=6 AND bool_and(relowner=current_user::regrole) FROM views)
    AND NOT EXISTS (SELECT FROM rights WHERE grantee NOT IN (current_user::regrole,g.oid)
      OR grantor<>current_user::regrole OR is_grantable)
    AND NOT (g.rolcanlogin OR g.rolinherit OR g.rolsuper OR g.rolcreaterole
      OR g.rolcreatedb OR g.rolreplication OR g.rolbypassrls)
    AND NOT EXISTS (SELECT FROM pg_auth_members WHERE member=g.oid)
    AND NOT EXISTS (SELECT FROM pg_auth_members WHERE member=c.oid)
    AND (SELECT count(*) FROM pg_auth_members WHERE roleid=g.oid)=1
    AND EXISTS (SELECT FROM pg_auth_members WHERE roleid=g.oid AND member='postgres'::regrole
      AND admin_option AND NOT inherit_option AND NOT set_option)
    AND NOT EXISTS (SELECT FROM pg_user_mappings WHERE umuser IN (0,g.oid,c.oid))
    AND NOT EXISTS (SELECT FROM pg_db_role_setting WHERE setrole IN (g.oid,c.oid))
    AND NOT EXISTS (SELECT FROM pg_default_acl WHERE defaclrole IN (g.oid,c.oid))
    AND c.rolcanlogin AND NOT (c.rolsuper OR c.rolbypassrls OR c.rolcreatedb OR c.rolcreaterole OR c.rolreplication)
    AND (c.rolvaliduntil IS NULL OR c.rolvaliduntil='infinity'::timestamptz)
    AND NOT EXISTS (SELECT FROM pg_shdepend WHERE refclassid='pg_authid'::regclass AND refobjid=c.oid)
    AS verified, current_setting('max_connections')::int - current_setting('reserved_connections')::int
      - current_setting('superuser_reserved_connections')::int AS slots
  FROM pg_roles g CROSS JOIN pg_roles c WHERE g.rolname='lythaus_auth_acceptance' AND c.rolname=$1`;

export function installedCoordinatorViews(client,receipt) {
  return verifyInstallation(client,receipt,'on');
}

export function verifyUncommittedViews(client,receipt) {
  return verifyInstallation(client,receipt,'off');
}

async function verifyInstallation(client,receipt,readOnly) {
  requireForecast(receipt);
  const {rows}=await client.query(boundaries,[logins.coordinator,readOnly]);
  check(rows.length===1 && rows[0].verified===true && rows[0].slots===receipt.ordinarySlots,'boundary_drift');
  const catalog=runtimeCatalog(contract);
  for(const [label,group] of Object.entries(groups)) {
    const delta=expectedDelta(packet,group);
    const args=[logins[label],group,branch,JSON.stringify(delta)];
    const pin=receipt.roles[label];
    const {rows:results}=await client.query(catalog,args);
    const row=results[0];
    check(results.length===1 && row.class_boundary===true && row.candidate_boundary===(label!=='coordinator')
      && row.packet_entries===delta.length && row.distinct_entries===delta.length
      && row.grant_sha256===pin.projected && row.original_acl_sha256===pin.before
      && row.graph_sha256===pin.graph,'permission_or_graph_drift');
    if(label==='coordinator') {
      const {rows:future}=await client.query(projectedCatalog(contract),args);
      check(future.length===1 && future[0].membership_forecast===pin.separateMembershipForecast,'membership_forecast_changed');
    }
  }
  const {rows:checks}=await client.query(permissions,[groups.coordinator]);
  await verifyCoordinatorViews(client,checks);
  return {status:readOnly==='on'?'COORDINATOR_VIEWS_VERIFIED_WITHOUT_MEMBERSHIP':'COORDINATOR_VIEWS_UNCOMMITTED',
    packetSha256:packet.statementsSha256,
    roleId:managedRoleId,groups:6,views:6,coordinatorGrants:76,serviceMembership:false,
    forecastSha256:forecastDigest(receipt)};
}
