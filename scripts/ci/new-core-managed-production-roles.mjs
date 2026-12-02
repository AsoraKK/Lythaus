import { createHash } from 'node:crypto';
import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { planetScaleServiceTokenAuthorizationHeader } from '../planetscale/service-token-auth.mjs';
import { TARGET } from './lythaus-new-core-isolation-review.mjs';
import { installedSchemaMatchesReceipt, verifiedOriginIssuers } from './lythaus-new-core-admin-inputs.mjs';
import { adminDatabaseConnectionConfig, branchQualifiedDatabaseTarget } from './planetscale-0021-target-identity.mjs';
import { verifyExistingGate } from './lythaus-new-core-secret-preflight.mjs';
import { GROUP, matchesInitialOverlay, readPreOverlayBaseline, sourceDigest, validBeforeReceipt, validInitialReceipt, validPrivateDelivery, verifyInitialSources, verifyPrivateCustody } from './new-core-initial-admin-overlay.mjs';
import { APPLICATION_SCHEMAS } from './product-integrity-schema-contract.mjs';

const read = file => readFileSync(new URL(file, import.meta.url), 'utf8');
const destination = JSON.parse(read('../../infrastructure/cloudflare/production-database-transition.json')).destination;
const inventory = read('../../database/planetscale/verification/new-core-managed-role-inventory.sql');
const contract = read('../../database/planetscale/verification/new-core-managed-production-contract.sql');
const unprivilegedSession = read('../../database/planetscale/verification/new-core-initial-admin-private-session.sql');
const classes = {
  lythaus_admin: { secret:'LYTHAUS_NEW_CORE_PRODUCTION_ADMIN_DATABASE_URL', reads:[
    'SELECT user_id, role, active FROM identity.admin_memberships LIMIT 0',
    'SELECT id, state FROM moderation.cases LIMIT 0'] },
  lythaus_privacy: { secret:'LYTHAUS_NEW_CORE_PRIVACY_DATABASE_URL', reads:['SELECT id, active FROM privacy.legal_holds LIMIT 0'] },
  lythaus_runtime: { secret:'LYTHAUS_NEW_CORE_RUNTIME_DATABASE_URL', reads:['SELECT id, expires_at FROM identity.auth_sessions LIMIT 0'] },
  lythaus_jobs: { secret:'LYTHAUS_NEW_CORE_JOBS_DATABASE_URL', reads:['SELECT id, dispatched_at FROM system.outbox_events LIMIT 0'] },
};
const hex = /^[a-f0-9]{64}$/;
const roleId = /^[a-z0-9]{12}$/;
function requireEvidence(condition) {
  if (!condition) throw new Error('managed_production_role_unverified');
}

function reviewedPins(target, scope) {
  const pins = target.managedProductionRoles;
  requireEvidence(target.database === 'lythaus-new-core' && target.databaseId === '87dbkhprjh30'
    && target.branchId === TARGET.branch && target.originSha256 === TARGET.origin
    && pins && Object.keys(pins).length === Object.keys(classes).length);
  requireEvidence(Object.keys(classes).every(label => Object.hasOwn(pins,label)));
  for (const label of scope === 'all' ? Object.keys(classes) : ['lythaus_admin']) {
    const pin = pins[label];
    requireEvidence(pin && roleId.test(pin.roleId) && pin.roleId !== '1rggg2c6gwtc'
      && typeof pin.providerName === 'string' && pin.providerName.trim().length > 0
      && pin.providerName !== 'lythaus-isolated-admin');
    if (scope === 'initial' || scope === 'all') requireEvidence(hex.test(pin.grantSha256) && hex.test(pin.graphSha256));
  }
  const supplied = Object.values(pins).filter(pin => pin !== null);
  requireEvidence(new Set(supplied.map(pin => pin.roleId)).size === supplied.length
    && new Set(supplied.map(pin => pin.providerName)).size === supplied.length
    && pins.lythaus_admin.roleId === target.productionAdminDiagnostic?.managedRoleId);
  if (scope !== 'all') requireEvidence(validPrivateDelivery(target.initialAdminPrivateDelivery,pins.lythaus_admin.roleId));
  if (scope === 'initial') requireEvidence(target.isolatedSchemaPhase === 'initial-admin-only'
    && validInitialReceipt(target.initialAdminGrantReceipt,pins.lythaus_admin.roleId));
  if (scope === 'all') requireEvidence(target.isolatedSchemaPhase === 'clean-install');
  if (scope === 'delivery' || scope === 'forecast') requireEvidence(target.isolatedSchemaPhase === 'clean-install'
    && pins.lythaus_admin.grantSha256 === null && pins.lythaus_admin.graphSha256 === null && target.initialAdminGrantReceipt === null);
  if (scope === 'forecast') requireEvidence(validBeforeReceipt(target.initialAdminOverlayProposal,pins.lythaus_admin.roleId));
  return pins;
}

async function readProvider(suffix, authorization, fetchImpl) {
  const url = 'https://api.planetscale.com/v1/organizations/lythaus/databases/lythaus-new-core' + suffix;
  const response = await fetchImpl(url, {method:'GET', redirect:'error', cache:'no-store',
    headers:{Authorization:authorization, Accept:'application/json'}, signal:AbortSignal.timeout(15000)});
  requireEvidence(response.status === 200 && !response.redirected && (!response.url || response.url === url));
  return response.json();
}

function checkProviderRole(record, pin) {
  const username = 'pscale_api_' + pin.roleId;
  requireEvidence(record?.id === pin.roleId && record.name === pin.providerName && record.base_username === username
    && record.username === username + '.' + TARGET.branch && record.database_name === 'postgres'
    && record.branch?.name === 'main' && record.branch.id === TARGET.branch && record.ready === true
    && record.default === false && record.expired === false && record.with_replication === false
    && (record.ttl === null || record.ttl === 0) && Array.isArray(record.inherited_roles) && !record.inherited_roles.length
    && ['expires_at','disabled_at','dropped_at','drop_failed','deleted_at'].every(key => record[key] === null));
  return username;
}

export async function verifyProductionClass(client, label, username, pin) {
  requireEvidence(Object.hasOwn(classes,label) && username === 'pscale_api_' + pin.roleId && roleId.test(pin.roleId));
  const hash = createHash('sha256').update(username).digest('hex');
  const physical = label === 'lythaus_admin' ? GROUP : label;
  const {rows} = await client.query(inventory);
  const matches = rows.filter(row => row.role_class === physical && row.candidate_login_sha256 === hash);
  requireEvidence(matches.length === 1);
  const [row] = matches;
  const noEdgesOrAuthority = ['class_parent_edges','class_owned_objects','candidate_assumable_roles','candidate_owned_objects',
    'candidate_direct_acl_dependencies','candidate_default_acls','role_settings','user_mappings'];
  requireEvidence(row.class_present === true && row.class_restricted === true && row.candidate_restricted === true
    && row.inherit_only_edge === true && row.candidate_parent_edges === '1' && row.representative_read === true
    && noEdgesOrAuthority.every(key => row[key] === '0') && row.membership_insert_or_update === false
    && row.audit_update === false && row.bootstrap_execute === false && row.membership_delete === (label === 'lythaus_privacy')
    && row.audit_delete === (label === 'lythaus_privacy') && row.credential_hash_read === ['lythaus_jobs','lythaus_runtime'].includes(label)
    && (label !== 'lythaus_runtime' || row.legal_hold_table_read === false));
  const details = await client.query(contract,[username,physical,TARGET.branch]);
  requireEvidence(details.rows.length === 1);
  const [checks] = details.rows;
  requireEvidence(checks.primary_session === true && checks.candidate_boundary === true && checks.class_boundary === true
    && hex.test(pin.grantSha256) && hex.test(pin.graphSha256) && checks.grant_sha256 === pin.grantSha256
    && checks.graph_sha256 === pin.graphSha256);
}

async function inspectRoles(env, scope, {
  target = destination, fetchImpl = fetch, parseTarget = branchQualifiedDatabaseTarget,
  createClient = async config => new (await import('pg')).default.Client(config),
  verifyPeer = verifiedOriginIssuers, matchesReceipt = installedSchemaMatchesReceipt, matchesOverlay = matchesInitialOverlay,
  preOverlayBaseline = readPreOverlayBaseline,
  verifySources = verifyInitialSources,
  verifyCustody = verifyPrivateCustody,
} = {}) {
  const inputs = {};
  let privateDelivery;
  let forecast;
  try {
    const pins = reviewedPins(target,scope);
    if (scope !== 'all') requireEvidence(await verifyCustody(env,target.initialAdminPrivateDelivery,pins.lythaus_admin.roleId));
    if (scope === 'initial') requireEvidence(await verifySources(env,target.initialAdminGrantReceipt));
    if (scope === 'forecast') requireEvidence(await verifySources(env,target.initialAdminOverlayProposal,undefined,true));
    const auth = planetScaleServiceTokenAuthorizationHeader(env.PLANETSCALE_API_TOKEN);
    const [db,branch] = await Promise.all(['','/branches/main'].map(path => readProvider(path,auth,fetchImpl)));
    requireEvidence(db.id === target.databaseId && db.name === target.database && db.kind === 'postgresql'
      && branch.id === TARGET.branch && branch.name === 'main' && branch.production === true && branch.ready === true);
    for (const [label,role] of Object.entries(classes)) {
      if (scope !== 'all' && label !== 'lythaus_admin') continue;
      const pin = pins[label];
      const raw = env[role.secret];
      const record = await readProvider('/branches/main/roles/' + pin.roleId,auth,fetchImpl);
      const username = checkProviderRole(record,pin);
      const parsed = parseTarget(raw);
      requireEvidence(Boolean(new URL(raw).password) && parsed.role === username && parsed.branchId === TARGET.branch
        && parsed.sqlDatabaseName === 'postgres' && parsed.originFingerprint === TARGET.origin && parsed.origin.port === 5432);
      const client = await createClient({...adminDatabaseConnectionConfig(raw),
        options:'-c default_transaction_read_only=on -c search_path=pg_catalog',
        statement_timeout:15000, query_timeout:17000, connectionTimeoutMillis:10000});
      let connectionFailed = false;
      client.on('error', () => { connectionFailed = true; });
      try {
        await client.connect();
        verifyPeer(client.connection.stream,parsed.origin.host);
        await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
        if (scope === 'delivery' || scope === 'forecast') {
          const {rows} = await client.query(unprivilegedSession,[username,TARGET.branch,APPLICATION_SCHEMAS]);
          requireEvidence(rows.length === 1 && rows[0].primary_session === true
            && rows[0].clean_login === true && rows[0].no_application_authority === true);
          const identity = {roleId:pin.roleId,databaseId:target.databaseId,branchId:target.branchId};
          if (scope === 'delivery') privateDelivery = {...identity,baseline:await preOverlayBaseline(client)};
          else forecast = {...identity,expected:await preOverlayBaseline(client,undefined,target.initialAdminOverlayProposal)};
        } else {
          await verifyProductionClass(client,label,username,pin);
          if (scope === 'initial') requireEvidence(await matchesOverlay(client,target.initialAdminGrantReceipt,pin.roleId) === true);
          else requireEvidence(await matchesReceipt(client) === true);
          for (const sql of role.reads) requireEvidence((await client.query(sql)).rowCount === 0);
        }
        await client.query('ROLLBACK');
      } finally { await client.end(); }
      requireEvidence(!connectionFailed);
      inputs[label] = true;
    }
    return {passed:true,inputs,...(privateDelivery && {privateDelivery}),...(forecast && {forecast})};
  } catch {
    // Drivers and providers can echo credentials or SQL. Export booleans only.
    return {passed:false,inputs};
  }
}

export const inspectManagedProductionRoles = (env, deps) => inspectRoles(env,'all',deps);
export async function inspectInitialProductionAdmin(env,deps) {
  const result = await inspectRoles(env,'initial',deps);
  return {scope:'initial-admin-only',...result};
}
export async function inspectInitialPrivateDelivery(env,deps) {
  return {scope:'initial-admin-private-delivery',...await inspectRoles(env,'delivery',deps)};
}
export async function inspectInitialForecast(env,deps) {
  return {scope:'initial-admin-read-only-forecast',...await inspectRoles(env,'forecast',deps)};
}

export function belongsToInspectionJob(operation, job) {
  switch (operation) {
    case 'initial-production-admin-delivery': return job === 'inspect-initial-production-admin';
    case 'managed-production-roles': return job === 'inspect-managed-production-roles';
    case 'initial-production-admin':
    case 'initial-production-admin-forecast': return job === 'inspect-initial-production-admin-grants';
    default: return false;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const env = process.env;
    const operations = {'managed-production-roles':inspectManagedProductionRoles,
      'initial-production-admin':inspectInitialProductionAdmin,'initial-production-admin-delivery':inspectInitialPrivateDelivery,
      'initial-production-admin-forecast':inspectInitialForecast};
    requireEvidence(Object.hasOwn(operations,env.REQUESTED_INSPECTION)
      && belongsToInspectionJob(env.REQUESTED_INSPECTION,env.GITHUB_JOB)
      && env.GITHUB_WORKFLOW_REF === env.GITHUB_REPOSITORY + '/.github/workflows/lythaus-new-core-secret-preflight.yml@refs/heads/main');
    await verifyExistingGate({env,requireApproval:true});
    const report = await operations[env.REQUESTED_INSPECTION](env);
    if (report.passed && report.scope === 'initial-admin-private-delivery') {
      const observed = report.privateDelivery;
      appendFileSync(env.GITHUB_OUTPUT,'before_digest='+sourceDigest('before',observed,observed.baseline)+'\n');
    }
    if (report.passed && report.scope === 'initial-admin-read-only-forecast') {
      appendFileSync(env.GITHUB_OUTPUT,'after_digest='+sourceDigest('after',report.forecast,report.forecast.expected)+'\n');
    }
    console.log(JSON.stringify(report));
    if (!report.passed) process.exitCode = 1;
  } catch {
    console.error(JSON.stringify({passed:false}));
    process.exitCode = 1;
  }
}
