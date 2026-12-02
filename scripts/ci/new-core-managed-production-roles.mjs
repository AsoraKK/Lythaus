import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { planetScaleServiceTokenAuthorizationHeader } from '../planetscale/service-token-auth.mjs';
import { TARGET } from './lythaus-new-core-isolation-review.mjs';
import { installedSchemaMatchesReceipt, verifiedOriginIssuers } from './lythaus-new-core-admin-inputs.mjs';
import { adminDatabaseConnectionConfig, branchQualifiedDatabaseTarget } from './planetscale-0021-target-identity.mjs';
import { verifyExistingGate } from './lythaus-new-core-secret-preflight.mjs';

const read = file => readFileSync(new URL(file, import.meta.url), 'utf8');
const destination = JSON.parse(read('../../infrastructure/cloudflare/production-database-transition.json')).destination;
const inventory = read('../../database/planetscale/verification/new-core-managed-role-inventory.sql');
const contract = read('../../database/planetscale/verification/new-core-managed-production-contract.sql');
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

function reviewedPins(target) {
  const pins = target.managedProductionRoles;
  requireEvidence(target.database === 'lythaus-new-core' && target.databaseId === '87dbkhprjh30'
    && target.branchId === TARGET.branch && target.originSha256 === TARGET.origin
    && pins && Object.keys(pins).length === Object.keys(classes).length);
  for (const label of Object.keys(classes)) {
    const pin = pins[label];
    requireEvidence(pin && roleId.test(pin.roleId) && pin.roleId !== '1rggg2c6gwtc'
      && typeof pin.providerName === 'string' && pin.providerName.trim().length > 0
      && pin.providerName !== 'lythaus-isolated-admin' && hex.test(pin.grantSha256) && hex.test(pin.graphSha256));
  }
  requireEvidence(new Set(Object.values(pins).map(pin => pin.roleId)).size === Object.keys(classes).length
    && new Set(Object.values(pins).map(pin => pin.providerName)).size === Object.keys(classes).length
    && pins.lythaus_admin.roleId === target.productionAdminDiagnostic?.managedRoleId);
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
  const {rows} = await client.query(inventory);
  const matches = rows.filter(row => row.role_class === label && row.candidate_login_sha256 === hash);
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
  const details = await client.query(contract,[username,label,TARGET.branch]);
  requireEvidence(details.rows.length === 1);
  const [checks] = details.rows;
  requireEvidence(checks.primary_session === true && checks.candidate_boundary === true && checks.class_boundary === true
    && hex.test(pin.grantSha256) && hex.test(pin.graphSha256) && checks.grant_sha256 === pin.grantSha256
    && checks.graph_sha256 === pin.graphSha256);
}

export async function inspectManagedProductionRoles(env, {
  target = destination, fetchImpl = fetch, parseTarget = branchQualifiedDatabaseTarget,
  createClient = async config => new (await import('pg')).default.Client(config),
  verifyPeer = verifiedOriginIssuers, matchesReceipt = installedSchemaMatchesReceipt,
} = {}) {
  const inputs = {};
  try {
    const pins = reviewedPins(target);
    const auth = planetScaleServiceTokenAuthorizationHeader(env.PLANETSCALE_API_TOKEN);
    const [db,branch] = await Promise.all(['','/branches/main'].map(path => readProvider(path,auth,fetchImpl)));
    requireEvidence(db.id === target.databaseId && db.name === target.database && db.kind === 'postgresql'
      && branch.id === TARGET.branch && branch.name === 'main' && branch.production === true && branch.ready === true);
    for (const [label,role] of Object.entries(classes)) {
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
        await verifyProductionClass(client,label,username,pin);
        requireEvidence(await matchesReceipt(client) === true);
        for (const sql of role.reads) requireEvidence((await client.query(sql)).rowCount === 0);
        await client.query('ROLLBACK');
      } finally { await client.end(); }
      requireEvidence(!connectionFailed);
      inputs[label] = true;
    }
    return {passed:true,inputs};
  } catch {
    // Drivers and providers can echo credentials or SQL. Export booleans only.
    return {passed:false,inputs};
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const env = process.env;
    requireEvidence(env.REQUESTED_INSPECTION === 'managed-production-roles'
      && env.GITHUB_WORKFLOW_REF === env.GITHUB_REPOSITORY + '/.github/workflows/lythaus-new-core-secret-preflight.yml@refs/heads/main');
    await verifyExistingGate({env,requireApproval:true});
    const report = await inspectManagedProductionRoles(env);
    console.log(JSON.stringify(report));
    if (!report.passed) process.exitCode = 1;
  } catch {
    console.error(JSON.stringify({passed:false}));
    process.exitCode = 1;
  }
}
