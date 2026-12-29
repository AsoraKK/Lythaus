import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import pg from 'pg';
import { verifyExistingGate } from './lythaus-new-core-secret-preflight.mjs';
import { destination, readReviewedProviderLogin, verifyProviderPrimary } from './new-core-managed-production-roles.mjs';
import { TARGET } from './lythaus-new-core-isolation-review.mjs';
import { verifiedOriginIssuers } from './lythaus-new-core-admin-inputs.mjs';
import { branchQualifiedDatabaseTarget } from './planetscale-0021-target-identity.mjs';
import { planetScaleServiceTokenAuthorizationHeader } from '../planetscale/service-token-auth.mjs';
import { PRODUCT_PRIVILEGE_REQUIREMENTS } from './product-privilege-preflight.mjs';
import { canReadZeroRows as canRead, readRuntimeGetPermissions } from './new-core-runtime-get-readback.mjs';
import { githubRead } from './planetscale-native-restore-evidence.mjs';

const read = path => readFileSync(new URL('../../database/planetscale/verification/' + path, import.meta.url), 'utf8');
const pins = JSON.parse(read('new-core-production-service-memberships.json'));
const contract = read('new-core-managed-production-contract.sql');
const permissions = read('new-core-service-login-permissions.sql');
const accessAudit = 'production-service-access-audit';
const reads = {
  lythaus_runtime: 'SELECT id, expires_at FROM identity.auth_sessions LIMIT 0',
  lythaus_jobs: 'SELECT id, dispatched_at FROM system.outbox_events LIMIT 0',
  lythaus_privacy: 'SELECT id, active FROM privacy.legal_holds LIMIT 0',
};
function requireCheck(value, stage) {
  if (!value) throw new Error(stage);
}

const runtimeGetChecks = new Map([
  ['runtime-get-grantor-forecast',{job:'inspect-runtime-get-grantor',expected:'RUNTIME_GET_GRANTS_ABSENT'}],
  ['runtime-get-readback',{job:'inspect-runtime-get-readback',expected:'RUNTIME_GET_GRANTS_VERIFIED_READ_ONLY'}],
]);

async function verifyServiceIdentity(client, pin) {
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

export async function inspectSession(client, pin, stage = () => {}) {
  const login = 'pscale_api_' + pin.roleId;
  stage('identity_and_membership');
  await verifyServiceIdentity(client,pin);
  stage('session_catalog');
  const {rows:[boundary]} = await client.query(contract, [login, pin.group, TARGET.branch]);
  stage('session_boundary');
  requireCheck(boundary?.primary_session && boundary.candidate_boundary && boundary.class_boundary, 'session_or_fingerprint');
  stage('graph_fingerprint');
  requireCheck(boundary.graph_sha256 === pin.forecastGraphSha256, 'session_or_fingerprint');
  stage('acl_fingerprint');
  if (boundary.grant_sha256 !== pin.classAclSha256) {
    const {matchesReviewedChanges} = await import('./new-core-service-acl-diagnostic.mjs');
    const explained = await matchesReviewedChanges(client,pin,boundary.grant_sha256);
    stage(explained ? 'acl_fingerprint_reviewed_changes' : 'acl_fingerprint_unexplained');
  }
  requireCheck(boundary.grant_sha256 === pin.classAclSha256, 'session_or_fingerprint');
  stage('permission_catalog');
  const {rows:checks} = await client.query(permissions, [pin.group]);
  requireCheck(checks.filter(c => c.category === 'protected data').length === 8
    && checks.some(c => c.category === 'reviewed grant') && checks.some(c => c.category === 'deletion inventory'),
  'incomplete_catalog');
  stage('read_probes');
  checks.push({category:'application read',kind:'query',object:pin.group,privilege:'representative SELECT',
    expected:true,actual:await canRead(client,reads[pin.group])});
  checks.push({category:'protected read',kind:'column',object:'identity.email_credentials.password_hash',privilege:'SELECT',
    expected:pin.group!=='lythaus_privacy',actual:await canRead(client,'SELECT password_hash FROM identity.email_credentials LIMIT 0')});
  if (pin.group === 'lythaus_runtime') {
    stage('runtime_privileges');
    const needed = PRODUCT_PRIVILEGE_REQUIREMENTS.flatMap(r => Object.entries(r.columns).flatMap(([privilege, columns]) =>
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
    stage('jobs_privileges');
    const {rows:[monthly]} = await client.query("SELECT to_regclass('trust.monthly_reputation_sources') IS NOT NULL AS installed");
    for (const column of ['flag_key','enabled','policy_version']) {
      checks.push({category:'monthly jobs',kind:'column',object:'system.feature_flags.'+column,privilege:'SELECT',
        expected:true,actual:await canRead(client,'SELECT '+column+' FROM system.feature_flags LIMIT 0')});
    }
    monthlyJobs = {schemaInstalled:monthly.installed};
  }
  return {checks,monthlyJobs};
}

export async function inspectServiceLogin(loginClass, env, {
  fetchImpl=fetch, createClient=config=>new pg.Client(config), verifyPeer=verifiedOriginIssuers,
}={}, stage = () => {}) {
  const pin = pins.find(p => p.group === loginClass);
  const readback = runtimeGetChecks.get(env.REQUESTED_INSPECTION);
  const audit = env.REQUESTED_INSPECTION===accessAudit;
  const expectedJob = readback
    ? loginClass === 'lythaus_runtime' && env.GITHUB_JOB === readback.job && env.GITHUB_WORKFLOW_SHA === env.GITHUB_SHA
    : env.GITHUB_JOB === 'inspect-service-logins' && (env.REQUESTED_INSPECTION === 'production-service-logins'
      || (audit && env.GITHUB_WORKFLOW_SHA===env.GITHUB_SHA));
  requireCheck(Object.hasOwn(reads,loginClass) && pin
    && expectedJob
    && env.GITHUB_WORKFLOW_REF === 'AsoraKK/Lythaus/.github/workflows/lythaus-new-core-secret-preflight.yml@refs/heads/main',
  'job_context');
  stage('owner_review');
  await verifyExistingGate({env,fetchImpl,requireApproval:true});
  if (readback || audit) {
    const main = await githubRead(env,'/git/ref/heads/main',fetchImpl);
    requireCheck(main.ref === 'refs/heads/main' && main.object?.sha === env.GITHUB_SHA,'protected_main_changed');
  }
  return inspectAuthenticatedService(loginClass,pin,env,readback,fetchImpl,createClient,verifyPeer,stage);
}

export async function inspectRuntimeGetStep(env, mode) {
  requireCheck(['before','after'].includes(mode) && !env.LYTHAUS_NEW_CORE_MIGRATION_DATABASE_URL,'job_context');
  const {verifyGetControl} = await import('./new-core-runtime-get-control.mjs');
  await verifyGetControl(env,mode);
  const pin = pins.find(p=>p.group==='lythaus_runtime');
  return inspectAuthenticatedService(pin.group,pin,env,true,fetch,config=>new pg.Client(config),verifiedOriginIssuers);
}

export async function inspectRuntimeRedemptionStep(env,mode) {
  requireCheck(['before','after'].includes(mode) && !env.LYTHAUS_NEW_CORE_MIGRATION_DATABASE_URL,'job_context');
  const {verifyRedemptionControl} = await import('./new-core-runtime-redemption-control.mjs');
  await verifyRedemptionControl(env,mode);
  const pin = pins.find(p=>p.group==='lythaus_runtime');
  return inspectAuthenticatedService(pin.group,pin,env,mode==='after'?'redemption':true,fetch,
    config=>new pg.Client(config),verifiedOriginIssuers);
}

async function inspectAuthenticatedService(loginClass,pin,env,readback,fetchImpl,createClient,verifyPeer,stage = () => {}) {
  stage('provider_token_format');
  const auth = planetScaleServiceTokenAuthorizationHeader(env.PLANETSCALE_API_TOKEN);
  stage('provider_primary');
  await verifyProviderPrimary(destination,auth,fetchImpl);
  stage('provider_role');
  const username = await readReviewedProviderLogin({roleId:pin.roleId,providerName:'lythaus-production-' + loginClass.slice('lythaus_'.length)},auth,fetchImpl);
  stage('service_target');
  const parsed = branchQualifiedDatabaseTarget(env.SERVICE_DATABASE_URL);
  const url = new URL(env.SERVICE_DATABASE_URL);
  requireCheck(url.password && parsed.role === username && parsed.branchId === TARGET.branch && parsed.originFingerprint === TARGET.origin
    && parsed.sqlDatabaseName === 'postgres' && parsed.origin.port === 5432, 'origin');
  const client = createClient({host:parsed.origin.host,port:parsed.origin.port,database:'postgres',user:parsed.username,
    password:decodeURIComponent(url.password),ssl:{rejectUnauthorized:true,servername:parsed.origin.host},
    options:'-c default_transaction_read_only=on -c search_path=pg_catalog',connectionTimeoutMillis:10000,
    statement_timeout:15000,query_timeout:17000});
  let disconnected = false;
  client.on('error',() => { disconnected = true; });
  try {
    stage('postgres_connect_and_authenticate');
    await client.connect();
    stage('tls_peer');
    verifyPeer(client.connection.stream,parsed.origin.host);
    stage('read_only_transaction');
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    let report;
    if (readback==='redemption') {
      const {readRuntimeRedemption} = await import('./new-core-runtime-redemption-privileges.mjs');
      report = await readRuntimeRedemption(client,pin);
    } else if (readback) {
      await verifyServiceIdentity(client,pin);
      report = await readRuntimeGetPermissions(client,pin);
    } else if (env.REQUESTED_INSPECTION===accessAudit) {
      const {inspectReviewedServiceAccess} = await import('./new-core-service-session.mjs');
      report = await inspectReviewedServiceAccess(client,pin,stage);
    } else {
      report = await inspectSession(client,pin,stage);
    }
    stage('read_only_rollback');
    await client.query('ROLLBACK');
    requireCheck(!disconnected,'connection_lost');
    stage('disconnect');
    return report;
  } finally { await client.end(); }
}

export async function runServiceLoginCheck(service, env, options) {
  const getCheck = runtimeGetChecks.get(env.REQUESTED_INSPECTION);
  let stage = 'job_context';
  try {
    const result = await inspectServiceLogin(service,env,options,label => { stage = label; });
    stage = 'receipt';
    if (env.REQUESTED_INSPECTION===accessAudit) {
      requireCheck(result.auditOnly===true && result.releaseAuthorized===false,'audit_receipt');
      const receipt = JSON.stringify({service,authenticatedReadOnly:true,...result});
      appendFileSync(env.GITHUB_STEP_SUMMARY,'\n\nRead-only access audit. No release approval.\n\n`'+receipt+'`\n');
      console.log(receipt);
      return result.accessMatches===true ? 0 : 1;
    } else if (getCheck) {
      appendFileSync(env.GITHUB_STEP_SUMMARY,JSON.stringify(result) + '\n');
      if (result.status !== getCheck.expected) return 1;
    } else {
      const {checks,monthlyJobs} = result;
      const failures = checks.filter(c => c.expected !== null && c.actual !== c.expected);
      const deletes = checks.filter(c => c.category === 'deletion inventory' && c.privilege === 'DELETE' && c.actual);
      // Only reviewed catalog identifiers, privilege names and booleans reach the run log.
      for (const check of checks) console.log(JSON.stringify(check));
      const report = {service,authenticatedReadOnly:true,individualChecks:checks.length,failed:failures.length,
        directDeleteRelations:deletes.length,monthlyJobs,passed:failures.length===0};
      console.log(JSON.stringify(report));
      appendFileSync(env.GITHUB_STEP_SUMMARY, '\n\n`'+service+'`: '+checks.length+' checks, '+failures.length
        +' mismatches, '+deletes.length+' relations with direct DELETE. See the individual check results in the step log.\n');
      if (failures.length) return 1;
    }
    return 0;
  } catch (error) {
    if (env.REQUESTED_INSPECTION === 'production-service-logins' || env.REQUESTED_INSPECTION===accessAudit) {
      console.error((env.REQUESTED_INSPECTION===accessAudit?'Service access audit':'Service qualification')
        +' stopped at ' + stage + '.');
      return 1;
    }
    const safeReadbackErrors = ['runtime_get_packet_changed','runtime_get_boundary_changed','runtime_get_partial_grant',
      'runtime_get_effective_access_changed','unexpected_rows','protected_main_changed','login_or_group'];
    console.error(getCheck && safeReadbackErrors.includes(error.message)
      ? error.message : 'Service qualification stopped before a complete receipt.');
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await runServiceLoginCheck(process.argv[2], process.env);
}
