import {readFileSync} from 'node:fs';
import {isDeepStrictEqual} from 'node:util';
import packet from '../../database/planetscale/proposals/new-core-auth-acceptance-views.json' with {type:'json'};
import pins from '../../database/planetscale/verification/new-core-production-service-memberships.json' with {type:'json'};
import {expectedDelta, projectedCatalog} from './new-core-coordinator-view-projection.mjs';
import {capacityLogins} from './new-core-physical-capacity-budget.mjs';
import {enrollmentSql} from './new-core-initial-admin-overlay.mjs';
import {inspectCoordinatorCatalog} from './new-core-coordinator-inventory.mjs';
import {APPLICATION_SCHEMAS} from './product-integrity-schema-contract.mjs';
import {contract, branch} from './new-core-service-session-inputs.mjs';
import {redemptionCatalog} from './new-core-runtime-redemption-privileges.mjs';

export const managedRoleId='zz9u4vjqr8j6';
const logins=capacityLogins({managedRoleId});
const groups={isolated:'lythaus_admin',admin:'lythaus_production_admin',jobs:'lythaus_jobs',
  privacy:'lythaus_privacy',runtime:'lythaus_runtime',coordinator:'lythaus_auth_acceptance'};
const cleanLogin=readFileSync(new URL('../../database/planetscale/verification/new-core-initial-admin-private-session.sql',import.meta.url),'utf8');
const guard=`SELECT current_user='lythaus_migrations' AND session_user=current_user
    AND current_setting('transaction_isolation')='repeatable read'
    AND current_setting('transaction_read_only')=$1 AND current_setting('search_path')='pg_catalog'
    AND current_database()='postgres' AND NOT pg_is_in_recovery()
    AND current_setting('server_version_num')::integer/10000=17
    AND 'xwkb9quljkzd'=ANY(regexp_split_to_array(current_setting('cluster_name'),'[^a-z0-9]+'))
    AND (${enrollmentSql})
    AND NOT EXISTS (SELECT FROM pg_type WHERE typnamespace='system'::regnamespace
      AND starts_with(typname::text,'_acceptance_'))
    AND NOT EXISTS (SELECT FROM pg_default_acl WHERE defaclrole=current_user::regrole
      AND defaclobjtype='T' AND defaclnamespace IN (0,'system'::regnamespace))
    AND NOT (g.rolcanlogin OR g.rolinherit OR g.rolsuper OR g.rolcreatedb OR g.rolcreaterole
      OR g.rolreplication OR g.rolbypassrls)
    AND NOT EXISTS (SELECT FROM pg_auth_members WHERE member=g.oid)
    AND (SELECT count(*) FROM pg_auth_members WHERE roleid=g.oid)=1
    AND EXISTS (SELECT FROM pg_auth_members WHERE roleid=g.oid AND member='postgres'::regrole
      AND admin_option AND NOT set_option AND NOT inherit_option)
    AND NOT EXISTS (SELECT FROM pg_shdepend WHERE refclassid='pg_authid'::regclass AND refobjid=g.oid)
    AND NOT EXISTS (SELECT FROM pg_db_role_setting WHERE setrole=g.oid)
    AND NOT EXISTS (SELECT FROM pg_default_acl WHERE defaclrole=g.oid)
    AND NOT EXISTS (SELECT FROM pg_user_mappings WHERE umuser=g.oid) AS ready
  FROM pg_roles g WHERE g.rolname='lythaus_auth_acceptance'`;

const hash=value=>typeof value==='string' && /^[0-9a-f]{64}$/.test(value);
async function single(client,sql,parameters) {
  const {rows}=await client.query(sql,parameters);
  if (rows.length!==1) throw Error('catalog_cardinality');
  return rows[0];
}

// This is a forecast under a catalog observer. It cannot authenticate service
// sessions. Require independent review of actual and projected digests.
export function forecastViews(client,servicePins=pins) {
  return projectViews(client,servicePins,'on');
}

export async function requireUnchangedForecast(client,receipt,servicePins=pins) {
  const current=await projectViews(client,servicePins,'off');
  if (!isDeepStrictEqual(current,receipt)) throw Error('forecast_changed');
}

async function projectViews(client,servicePins,readOnly) {
  const catalog=await inspectCoordinatorCatalog(client);
  if (catalog.failed.length!==1 || catalog.failed[0]!=='group_absent'
    || (await single(client,guard,[readOnly])).ready!==true) throw Error('coordinator_group_or_source_drift');
  const login=await single(client,cleanLogin,[logins.coordinator,branch,APPLICATION_SCHEMAS]);
  if (login.clean_login!==true || login.no_application_authority!==true) throw Error('coordinator_login_drift');
  const sql=projectedCatalog(contract);
  const roles={};
  for (const [label,group] of Object.entries(groups)) {
    const delta=expectedDelta(packet,group);
    const permission=await single(client,sql,[logins[label],group,branch,JSON.stringify(delta)]);
    const {grant_sha256:before,projected_grant_sha256:projected,graph_sha256:graph,membership_forecast:future}=permission;
    const coordinator=label==='coordinator';
    if (![before,projected,graph,future].every(hash) || before===projected || permission.collisions!==0
      || permission.class_boundary!==true || permission.candidate_boundary!==!coordinator
      || (future!==graph)!==coordinator || delta.length!==(coordinator?88:12)) throw Error('coordinator_projection_drift');
    if (['runtime','jobs','privacy'].includes(label)) {
      const pin=servicePins.find(p=>p.group===group);
      if (!pin || 'pscale_api_'+pin.roleId!==logins[label] || pin.forecastGraphSha256!==graph
        || (label==='runtime' ? (await redemptionCatalog(client,pin)).grant_sha256 : pin.classAclSha256)!==before) {
        throw Error('service_baseline_drift');
      }
    }
    roles[label]={before,projected,graph};
    if (coordinator) roles[label].separateMembershipForecast=future;
  }
  return {status:'COORDINATOR_VIEW_FORECAST_READ_ONLY',packetSha256:packet.statementsSha256,
    ordinarySlots:catalog.ordinarySlots,roleId:managedRoleId,views:6,typeEntries:12,coordinatorGrants:76,roles};
}
