import { contract, permissions, branch, requirements, getProposalHash, redemptionProposalHash } from './new-core-service-session-inputs.mjs';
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
    AND NOT EXISTS (SELECT FROM pg_user_mappings WHERE umuser IN (0,g.oid,c.oid)) AS verified,
    current_user=$1 AND session_user=current_user AS identity_matches,
    m.inherit_option AND NOT m.set_option AND NOT m.admin_option AND m.grantor='postgres'::regrole AS membership_matches
    FROM pg_roles c JOIN pg_roles g ON g.rolname=$2 JOIN pg_auth_members m ON m.roleid=g.oid AND m.member=c.oid
    WHERE c.rolname=$1`, [login,pin.group]);
  requireCheck(identity,'login_or_group_missing_membership_or_role');
  requireCheck(identity.identity_matches!==false,'login_or_group_identity_changed');
  requireCheck(identity.membership_matches!==false,'login_or_group_membership_changed');
  requireCheck(identity.verified,'login_or_group');
}

export async function inspectSession(client, pin) {
  return inspectPrivileges(client,pin,false);
}

export async function inspectConnectorSession(client, pin, stage) {
  return inspectPrivileges(client,pin,true,stage);
}

// Read-only evidence after the coordinator views and ledger reads. Never use
// this result to qualify a connector or to replace the original login pins.
export async function inspectReviewedServiceAccess(client, pin, stage=()=>{}) {
  const {matchesReviewedChanges} = await import('./new-core-service-acl-diagnostic.mjs');
  const {deletesMatchReviewedGroup} = await import('./new-core-service-hyperdrive-permissions.mjs');
  stage('effective_identity_and_membership');
  await verifyServiceIdentity(client,pin);
  stage('session_boundary');
  const {rowCount,rows:[boundary]} = await client.query(contract,['pscale_api_'+pin.roleId,pin.group,branch]);
  requireCheck(rowCount===1 && boundary?.primary_session===true && boundary.candidate_boundary===true
    && boundary.class_boundary===true,'session_or_fingerprint_boundary');
  stage('graph_fingerprint');
  requireCheck(boundary.graph_sha256===pin.forecastGraphSha256,'session_or_fingerprint_graph');
  stage('reviewed_acl_history');
  requireCheck(await matchesReviewedChanges(client,pin,boundary.grant_sha256),'unverified_acl_history');
  const {checks,monthlyJobs} = await inspectEffectivePermissions(client,pin,true,stage);
  if (pin.group==='lythaus_runtime') {
    stage('ledger_read');
    const {ledgerReads} = await import('./new-core-admin-actions-sql.mjs');
    checks.push({category:'application read',kind:'query',object:'trust.reputation_events',privilege:'projected SELECT',
      expected:true,actual:await canReadZeroRows(client,'SELECT '+ledgerReads.join(',')+' FROM trust.reputation_events LIMIT 0')});
  }
  stage('access_audit');
  // Compare DELETE inventory against the authenticated group, including
  // Privacy. Check protected DELETE and every TRUNCATE independently.
  const inventory = c=>c.category==='deletion inventory' && c.privilege==='DELETE';
  const truncates = checks.filter(c=>c.category==='deletion inventory' && c.privilege==='TRUNCATE');
  const relations = new Set(truncates.map(c=>c.object));
  requireCheck(truncates.length===relations.size && relations.size===checks.filter(inventory).length
    && checks.filter(inventory).every(c=>relations.has(c.object))
    && truncates.every(c=>c.expected===false)
    && ['credential boundary','hold boundary'].every(category=>checks.filter(c=>c.category===category).length===1),
  'incomplete_audit');
  const groupDeletesMatch = deletesMatchReviewedGroup(checks);
  const failures = checks.filter(c=>!inventory(c) && (typeof c.expected!=='boolean' || c.actual!==c.expected));
  const monthlyReads = checks.filter(c=>c.category==='monthly jobs');
  const boundaryFailures = failures.filter(c=>['protected data','protected read','hold boundary','credential boundary',
    'deletion inventory'].includes(c.category)).length;
  const monthly = monthlyJobs && {schemaInstalled:monthlyJobs.schemaInstalled,
    flagReadsAllowed:monthlyReads.filter(c=>c.actual===true).length,flagReadsChecked:monthlyReads.length};
  return {auditOnly:true,releaseAuthorized:false,reviewedHistoryMatched:true,individualChecks:checks.length,
    effectiveDeleteRelations:checks.filter(c=>inventory(c) && c.actual===true).length,groupDeletesMatch,
    boundaryFailures,permissionMismatches:failures.length,monthly,
    accessMatches:groupDeletesMatch && failures.length===0};
}

async function inspectPrivileges(client, pin, cleanCutover, stage=()=>{}) {
  const login = 'pscale_api_' + pin.roleId;
  stage('effective_identity_and_membership');
  await verifyServiceIdentity(client,pin);
  stage('session_acl_and_graph');
  const runtimeConnector = cleanCutover && pin.group==='lythaus_runtime';
  const args = [login,pin.group,branch];
  if (runtimeConnector) {
    requireCheck(pin.roleId==='ewk14m4mlqyx'
      && getProposalHash==='ab5029692042c25c4ba59ae75c2d2d11fab8182263cf1bbf695c4b0ce3c2f66f'
      && redemptionProposalHash==='ce67544d96ea1737bbc22b5d430347fdaad269884323d26118ff53b00ba6f9de',
    'runtime_proposals_changed');
    args.push(JSON.stringify(connectorEntries));
  }
  const {rowCount,rows:[boundary]} = await client.query(runtimeConnector ? runtimeCatalog(contract) : contract,args);
  requireCheck(rowCount===1 && boundary?.primary_session && boundary.candidate_boundary && boundary.class_boundary,
    'session_or_fingerprint_boundary');
  stage('graph_fingerprint');
  requireCheck(boundary.graph_sha256 === pin.forecastGraphSha256,'session_or_fingerprint_graph');
  stage('acl_fingerprint');
  requireCheck(runtimeConnector
      ? boundary.original_acl_sha256===pin.classAclSha256 && boundary.grant_sha256!==pin.classAclSha256
        && boundary.packet_entries===connectorEntries.length && boundary.distinct_entries===connectorEntries.length
      : boundary.grant_sha256===pin.classAclSha256,
  'session_or_fingerprint_acl');
  return inspectEffectivePermissions(client,pin,cleanCutover,stage);
}

async function inspectEffectivePermissions(client, pin, cleanCutover, stage) {
  const runtimeConnector = cleanCutover && pin.group==='lythaus_runtime';
  stage('permission_catalog');
  const {rows:checks} = await client.query(permissions, [pin.group]);
  requireCheck(checks.filter(c => c.category === 'protected data').length === 8
    && checks.some(c => c.category === 'reviewed grant') && checks.some(c => c.category === 'deletion inventory'),
  'incomplete_catalog');
  stage('positive_probe');
  checks.push({category:'application read',kind:'query',object:pin.group,privilege:'representative SELECT',
    expected:true,actual:await canReadZeroRows(client,reads[pin.group])});
  stage(['lythaus_runtime','lythaus_jobs'].includes(pin.group)?'positive_probe':'negative_probe');
  checks.push({category:'protected read',kind:'column',object:'identity.email_credentials.password_hash',privilege:'SELECT',
    expected:['lythaus_runtime','lythaus_jobs'].includes(pin.group),actual:await canReadZeroRows(client,'SELECT password_hash FROM identity.email_credentials LIMIT 0')});
  if (pin.group==='lythaus_auth_acceptance') {
    stage('coordinator_views_and_grants');
    await verifyCoordinatorViews(client,checks);
    for (const [query,expected] of coordinatorProbes) {
      stage(expected?'positive_probe':'negative_probe');
      checks.push({category:expected?'application read':'protected read',kind:'query',object:query.split(' FROM ')[1].split(' ')[0],
        privilege:'projected SELECT',expected,actual:await canReadZeroRows(client,query)});
    }
  }
  if (pin.group === 'lythaus_runtime') {
    stage('runtime_product_permissions');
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
    stage('monthly_jobs_permissions');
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
