import { contract, permissions, branch, requirements, getProposalHash, redemptionProposalHash,
  reviewedViewTypes, projectedServices } from './new-core-service-session-inputs.mjs';
import { columns, connectorEntries, runtimeCatalog } from './new-core-service-session-runtime.mjs';
import { coordinatorProbes, verifyCoordinatorViews } from './new-core-service-session-coordinator.mjs';

export const reads = {
  lythaus_runtime: 'SELECT id, expires_at FROM identity.auth_sessions LIMIT 0',
  lythaus_jobs: 'SELECT id, dispatched_at FROM system.outbox_events LIMIT 0',
  lythaus_privacy: 'SELECT id, active FROM privacy.legal_holds LIMIT 0',
  lythaus_auth_acceptance: 'SELECT id,status,expires_at FROM system.production_auth_acceptance_runs LIMIT 0',
};
function requireCheck(value, stage) {
  if (!value) throw new Error(stage);
}

export async function canReadZeroRows(client, select) {
  await client.query('SAVEPOINT read_probe');
  try {
    if ((await client.query(select)).rowCount !== 0) throw Error('unexpected_rows');
  } catch (error) {
    await client.query('ROLLBACK TO SAVEPOINT read_probe');
    if (error.code !== '42501') throw error;
    return false;
  } finally {
    await client.query('RELEASE SAVEPOINT read_probe');
  }
  return true;
}

export async function verifyServiceIdentity(client, pin) {
  const login = 'pscale_api_' + pin.roleId;
  const {rows:[identity]} = await client.query(`SELECT current_user=$1 AND session_user=current_user
    AND current_setting('search_path')='pg_catalog' AND c.rolcanlogin
    AND NOT (c.rolsuper OR c.rolcreatedb OR c.rolcreaterole OR c.rolreplication OR c.rolbypassrls)
    AND NOT (g.rolcanlogin OR g.rolinherit OR g.rolsuper OR g.rolcreatedb OR g.rolcreaterole OR g.rolreplication OR g.rolbypassrls)
    AND m.inherit_option AND NOT m.set_option AND NOT m.admin_option AND m.grantor='postgres'::regrole
    AND NOT EXISTS (SELECT FROM pg_db_role_setting WHERE setrole IN (g.oid,c.oid))
    AND NOT EXISTS (SELECT FROM pg_user_mappings WHERE umuser IN (0,g.oid,c.oid)) AS verified
    FROM pg_roles c JOIN pg_roles g ON g.rolname=$2 JOIN pg_auth_members m ON m.roleid=g.oid AND m.member=c.oid
    WHERE c.rolname=$1`, [login,pin.group]);
  requireCheck(identity?.verified,'login_or_group');
}

export async function inspectSession(client, pin) {
  return inspectPrivileges(client,pin,false);
}

export async function inspectConnectorSession(client, pin) {
  return inspectPrivileges(client,pin,true);
}

export function inspectInstalledViewSession(client,pin,projections=projectedServices) {
  const projection=projections[pin.group];
  requireCheck(['lythaus_jobs','lythaus_privacy','lythaus_runtime'].includes(pin.group)
    && projection?.graph===pin.forecastGraphSha256 && projection.before!==projection.projected
    && /^[0-9a-f]{64}$/.test(projection.projected) && /^[0-9a-f]{64}$/.test(projection.before),'view_forecast_changed');
  return inspectPrivileges(client,pin,true,projection);
}

async function inspectPrivileges(client, pin, cleanCutover, projection) {
  const login = 'pscale_api_' + pin.roleId;
  await verifyServiceIdentity(client,pin);
  const runtimeConnector = cleanCutover && pin.group==='lythaus_runtime';
  const args = [login,pin.group,branch];
  if (runtimeConnector) {
    requireCheck(pin.roleId==='ewk14m4mlqyx'
      && getProposalHash==='ab5029692042c25c4ba59ae75c2d2d11fab8182263cf1bbf695c4b0ce3c2f66f'
      && redemptionProposalHash==='ce67544d96ea1737bbc22b5d430347fdaad269884323d26118ff53b00ba6f9de',
    'runtime_proposals_changed');
  }
  const additions=[...(projection?reviewedViewTypes:[]),...(runtimeConnector?connectorEntries:[])];
  if (additions.length) args.push(JSON.stringify(additions));
  const {rowCount,rows:[boundary]} = await client.query(additions.length ? runtimeCatalog(contract) : contract,args);
  if (projection) {
    requireCheck(boundary?.grant_sha256===projection.projected,'session_or_fingerprint');
    if (runtimeConnector) {
      const {rows:original}=await client.query(runtimeCatalog(contract),[login,pin.group,branch,JSON.stringify(reviewedViewTypes)]);
      requireCheck(original.length===1 && original[0].original_acl_sha256===projection.before
        && original[0].grant_sha256===projection.projected && original[0].graph_sha256===projection.graph
        && original[0].packet_entries===12 && original[0].distinct_entries===12,'session_or_fingerprint');
    } else requireCheck(projection.before===pin.classAclSha256,'session_or_fingerprint');
  }
  requireCheck(rowCount===1 && boundary?.primary_session && boundary.candidate_boundary && boundary.class_boundary
    && boundary.graph_sha256 === pin.forecastGraphSha256 && (additions.length
      ? boundary.original_acl_sha256===pin.classAclSha256 && boundary.grant_sha256!==pin.classAclSha256
        && boundary.packet_entries===additions.length && boundary.distinct_entries===additions.length
      : boundary.grant_sha256===pin.classAclSha256),
  'session_or_fingerprint');
  const {rows:checks} = await client.query(permissions, [pin.group]);
  requireCheck(checks.filter(c => c.category === 'protected data').length === 8
    && checks.some(c => c.category === 'reviewed grant') && checks.some(c => c.category === 'deletion inventory'),
  'incomplete_catalog');
  checks.push({category:'application read',kind:'query',object:pin.group,privilege:'representative SELECT',
    expected:true,actual:await canReadZeroRows(client,reads[pin.group])});
  checks.push({category:'protected read',kind:'column',object:'identity.email_credentials.password_hash',privilege:'SELECT',
    expected:['lythaus_runtime','lythaus_jobs'].includes(pin.group),actual:await canReadZeroRows(client,'SELECT password_hash FROM identity.email_credentials LIMIT 0')});
  if (pin.group==='lythaus_auth_acceptance') {
    await verifyCoordinatorViews(client,checks);
    for (const [query,expected] of coordinatorProbes) {
      checks.push({category:expected?'application read':'protected read',kind:'query',object:query.split(' FROM ')[1].split(' ')[0],
        privilege:'projected SELECT',expected,actual:await canReadZeroRows(client,query)});
    }
  }
  if (pin.group === 'lythaus_runtime') {
    if (runtimeConnector) {
      for (const [table,names] of Object.entries(columns)) {
        checks.push({category:'application read',kind:'query',object:table,privilege:'projected SELECT',
          expected:true,actual:await canReadZeroRows(client,'SELECT '+names.join(',')+' FROM '+table+' LIMIT 0')});
      }
    }
    const needed = requirements.flatMap(r => Object.entries(r.columns).flatMap(([privilege, columns]) =>
      columns.map(column => ({schema:r.schema, relation:r.relation, column, privilege, scope:r.scope}))));
    const result = await client.query(`SELECT n.scope AS category,'column' AS kind,
      format('%I.%I.%I',n.schema,n.relation,n.col) AS object,n.privilege,true AS expected,
      coalesce(has_schema_privilege(current_user,s.oid,'USAGE')
        AND has_column_privilege(current_user,c.oid,a.attnum,n.privilege),false) AS actual
      FROM jsonb_to_recordset($1::jsonb) AS n(schema text,relation text,col text,privilege text,scope text)
      LEFT JOIN pg_namespace s ON s.nspname=n.schema LEFT JOIN pg_class c ON c.relnamespace=s.oid AND c.relname=n.relation
      LEFT JOIN pg_attribute a ON a.attrelid=c.oid AND a.attname=n.col AND a.attnum>0 AND NOT a.attisdropped`,
    [JSON.stringify(needed.map(({column,...row}) => ({...row,col:column})))]);
    requireCheck(result.rowCount === needed.length && needed.length > 0, 'product_requirements_incomplete');
    checks.push(...result.rows);
  }
  let monthlyJobs;
  if (pin.group === 'lythaus_jobs') {
    const {rows:[monthly]} = await client.query(`SELECT to_regclass('trust.monthly_reputation_sources') IS NOT NULL AS installed,
      NOT EXISTS (SELECT FROM pg_class WHERE relnamespace='trust'::regnamespace AND starts_with(relname::text,'monthly_')) AS absent`);
    if (cleanCutover) {
      requireCheck(monthly?.installed === false && monthly.absent === true,'monthly_schema_changed');
    }
    for (const column of ['flag_key','enabled','policy_version']) {
      checks.push({category:'monthly jobs',kind:'column',object:'system.feature_flags.'+column,privilege:'SELECT',
        expected:!cleanCutover,actual:await canReadZeroRows(client,'SELECT '+column+' FROM system.feature_flags LIMIT 0')});
    }
    monthlyJobs = {schemaInstalled:monthly.installed};
  }
  return {checks,monthlyJobs};
}
