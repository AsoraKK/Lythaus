import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { planetScaleServiceTokenAuthorizationHeader } from '../planetscale/service-token-auth.mjs';
import { TARGET } from './lythaus-new-core-isolation-review.mjs';
import { verifiedOriginIssuers } from './lythaus-new-core-admin-inputs.mjs';
import { adminDatabaseConnectionConfig, branchQualifiedDatabaseTarget } from './planetscale-0021-target-identity.mjs';
import { verifyExistingGate } from './lythaus-new-core-secret-preflight.mjs';
import { destination, readInitialGrantForecast, readPreOverlayBaseline, sourceDigest, validPrivateDelivery, verifyForecastSource, verifyPrivateCustody } from './new-core-initial-admin-overlay.mjs';
import { membershipChecks } from './new-core-production-admin-stage-3.mjs';
import { APPLICATION_SCHEMAS } from './product-integrity-schema-contract.mjs';

const read = file => readFileSync(new URL(file, import.meta.url), 'utf8');
export { destination };
const unprivilegedSession = read('../../database/planetscale/verification/new-core-initial-admin-private-session.sql');
const labels = ['lythaus_admin','lythaus_privacy','lythaus_runtime','lythaus_jobs'];
const roleId = /^[a-z0-9]{12}$/;
function requireEvidence(condition) {
  if (!condition) throw new Error('managed_production_role_unverified');
}

export function reviewedPin(target) {
  const pins = target.managedProductionRoles;
  requireEvidence(target.database === 'lythaus-new-core' && target.databaseId === '87dbkhprjh30'
    && target.branchId === TARGET.branch && target.originSha256 === TARGET.origin
    && pins && Object.keys(pins).length === labels.length && labels.every(label => Object.hasOwn(pins,label)));
  const pin = pins.lythaus_admin;
  requireEvidence(pin && roleId.test(pin.roleId) && pin.roleId !== '1rggg2c6gwtc'
    && typeof pin.providerName === 'string' && pin.providerName.trim().length > 0 && pin.providerName !== 'lythaus-isolated-admin');
  const supplied = Object.values(pins).filter(pin => pin !== null);
  requireEvidence(new Set(supplied.map(pin => pin.roleId)).size === supplied.length
    && new Set(supplied.map(pin => pin.providerName)).size === supplied.length
    && pins.lythaus_admin.roleId === target.productionAdminDiagnostic?.managedRoleId);
  requireEvidence(validPrivateDelivery(target.initialAdminPrivateDelivery,pin.roleId));
  requireEvidence(target.isolatedSchemaPhase === 'clean-install'
    && pin.grantSha256 === null && pin.graphSha256 === null && target.initialAdminGrantReceipt === null);
  return pin;
}

async function readProvider(suffix, authorization, fetchImpl) {
  const url = 'https://api.planetscale.com/v1/organizations/lythaus/databases/lythaus-new-core' + suffix;
  const response = await fetchImpl(url, {method:'GET', redirect:'error', cache:'no-store',
    headers:{Authorization:authorization, Accept:'application/json'}, signal:AbortSignal.timeout(15000)});
  requireEvidence(response.status === 200 && !response.redirected && (!response.url || response.url === url));
  return response.json();
}

export async function verifyProviderPrimary(target, authorization, fetchImpl) {
  const [db,branch] = await Promise.all(['','/branches/main'].map(path => readProvider(path,authorization,fetchImpl)));
  requireEvidence(db.id === target.databaseId && db.name === target.database && db.kind === 'postgresql'
    && branch.id === TARGET.branch && branch.name === 'main' && branch.production === true && branch.ready === true);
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

export async function readReviewedProviderLogin(pin, authorization, fetchImpl) {
  const record = await readProvider('/branches/main/roles/' + pin.roleId,authorization,fetchImpl);
  return checkProviderRole(record,pin);
}

async function inspectAdminCredential(env, operation, {
  target = destination, fetchImpl = fetch, parseTarget = branchQualifiedDatabaseTarget,
  createClient = async config => new (await import('pg')).default.Client(config),
  verifyPeer = verifiedOriginIssuers, preOverlayBaseline = readPreOverlayBaseline, verifyCustody = verifyPrivateCustody,
  verifyBefore = verifyForecastSource, readForecast = readInitialGrantForecast,
  directChecks = () => membershipChecks({directSession:true}),
} = {}) {
  const forecasting = operation === 'forecast';
  const direct = operation === 'direct';
  const scope = {delivery:'initial-admin-private-delivery', forecast:'initial-admin-read-only-forecast',
    direct:'post-stage-3-direct-admin'}[operation];
  let step = 'custody';
  try {
    const pin = reviewedPin(target);
    if (direct) requireEvidence(pin.roleId === 'llz7lfnin3rf');
    const identity = {roleId:pin.roleId,databaseId:target.databaseId,branchId:target.branchId};
    requireEvidence(await verifyCustody(env,target.initialAdminPrivateDelivery,pin.roleId));
    if (forecasting) requireEvidence(await verifyBefore(env,target.initialAdminOverlayProposal,identity));
    step = 'provider';
    const auth = planetScaleServiceTokenAuthorizationHeader(env.PLANETSCALE_API_TOKEN);
    await verifyProviderPrimary(target,auth,fetchImpl);
    const raw = env.LYTHAUS_NEW_CORE_PRODUCTION_ADMIN_DATABASE_URL;
    const username = await readReviewedProviderLogin(pin,auth,fetchImpl);
    step = 'connection_target';
    const parsed = parseTarget(raw);
    requireEvidence(Boolean(new URL(raw).password) && parsed.role === username && parsed.branchId === TARGET.branch
      && parsed.sqlDatabaseName === 'postgres' && parsed.originFingerprint === TARGET.origin && parsed.origin.port === 5432);
    let catalogQuery;
    if (direct) {
      step = 'catalog_prepare';
      catalogQuery = (await directChecks()).replaceAll('$1','true');
    }
    step = 'authentication';
    const client = await createClient({...adminDatabaseConnectionConfig(raw),
      options:'-c default_transaction_read_only=on -c search_path=pg_catalog' + (direct ? ' -c row_security=off -c timezone=UTC' : ''),
      statement_timeout:15000, query_timeout:17000, connectionTimeoutMillis:10000});
    let connectionFailed = false;
    let observed;
    client.on('error', () => { connectionFailed = true; });
    try {
      await client.connect();
      step = 'tls_peer';
      verifyPeer(client.connection.stream,parsed.origin.host);
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      if (direct) {
        step = 'catalog';
        const {rows} = await client.query(catalogQuery);
        requireEvidence(rows.length === 1);
        for (const name of ['target','authenticated_session','roles','membership','staged_fingerprints',
          'exact_column_access','privilege_boundary','membership_read']) {
          step = name;
          requireEvidence(rows[0][name] === true);
        }
        step = 'moderation_read';
        const read = await client.query(`SELECT count(*)<=1 AND count(id)=count(*) AS readable FROM
          (SELECT id,state FROM moderation.cases ORDER BY created_at DESC,id DESC LIMIT 1) sample`);
        requireEvidence(read.rows.length === 1 && read.rows[0].readable === true);
        observed = {identity};
      } else {
        const {rows} = await client.query(unprivilegedSession,[username,TARGET.branch,APPLICATION_SCHEMAS]);
        requireEvidence(rows.length === 1 && rows[0].primary_session === true
          && rows[0].clean_login === true && rows[0].no_application_authority === true);
        observed = forecasting
          ? {forecast:{...identity,expected:await readForecast(client,target.initialAdminOverlayProposal.before)}}
          : {privateDelivery:{...identity,baseline:await preOverlayBaseline(client)}};
      }
      step = 'session_close';
      await client.query('ROLLBACK');
    } finally { await client.end(); }
    requireEvidence(!connectionFailed);
    return {scope,passed:true,inputs:{lythaus_admin:true},...observed};
  } catch {
    return {scope,passed:false,inputs:{},...(direct && {failedCheck:step})};
  }
}

export const inspectInitialPrivateDelivery = (env, dependencies) => inspectAdminCredential(env,'delivery',dependencies);
export const inspectInitialForecast = (env, dependencies) => inspectAdminCredential(env,'forecast',dependencies);
export const inspectDirectAdmin = (env, dependencies) => inspectAdminCredential(env,'direct',dependencies);

export async function withReadOnlyMigrationOwner(env, inspect, {
  target=destination, fetchImpl=fetch, parseTarget=branchQualifiedDatabaseTarget,
  createClient=async config=>new (await import('pg')).default.Client(config), verifyPeer=verifiedOriginIssuers,
}={}) {
  const owner='lythaus_migrations';
  const auth = planetScaleServiceTokenAuthorizationHeader(env.PLANETSCALE_API_TOKEN);
  await verifyProviderPrimary(target,auth,fetchImpl);
  const raw = env.LYTHAUS_NEW_CORE_MIGRATION_DATABASE_URL;
  const parsed = parseTarget(raw);
  requireEvidence(Boolean(new URL(raw).password) && parsed.role === owner && parsed.branchId === TARGET.branch
    && parsed.sqlDatabaseName === 'postgres' && parsed.originFingerprint === TARGET.origin && parsed.origin.port === 5432);
  const client = await createClient({...adminDatabaseConnectionConfig(raw),
    options:'-c default_transaction_read_only=on -c search_path=pg_catalog',
    statement_timeout:15000, query_timeout:17000, connectionTimeoutMillis:10000});
  let connectionFailed = false;
  client.on('error', () => { connectionFailed = true; });
  let result;
  try {
    await client.connect();
    verifyPeer(client.connection.stream,parsed.origin.host);
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const {rows} = await client.query(`SELECT current_database()='postgres' AND NOT pg_is_in_recovery()
      AND current_setting('server_version_num')::int/10000=17 AND current_user=session_user AND current_user=$1
      AND $2=ANY(regexp_split_to_array(current_setting('cluster_name'),'[^a-z0-9]+'))
      AND current_setting('transaction_read_only')='on' AS primary_session,
      rolcanlogin AND rolvaliduntil='infinity'::timestamptz
      AND NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls OR rolinherit)
      AND NOT EXISTS (SELECT FROM pg_auth_members WHERE member=r.oid)
      AND NOT pg_has_role(current_user,'postgres','SET') AS scoped_migration_owner
      FROM pg_roles r WHERE rolname=current_user`,[owner,TARGET.branch]);
    requireEvidence(rows.length === 1 && rows[0].primary_session === true && rows[0].scoped_migration_owner === true);
    result=await inspect(client);
    await client.query('ROLLBACK');
  } finally {await client.end();}
  requireEvidence(!connectionFailed);
  return result;
}

export async function inspectInitialMigrationGrantor(env,{
  target = destination, fetchImpl = fetch, parseTarget = branchQualifiedDatabaseTarget,
  createClient = async config => new (await import('pg')).default.Client(config), verifyPeer = verifiedOriginIssuers,
  verifyCustody = verifyPrivateCustody, verifySource = verifyForecastSource, readForecast = readInitialGrantForecast,
} = {}) {
  const scope = 'initial-admin-migration-grantor';
  const owner = 'lythaus_migrations';
  try {
    const pin = reviewedPin(target);
    const identity = {roleId:pin.roleId,databaseId:target.databaseId,branchId:target.branchId};
    const proposal = target.initialAdminOverlayProposal;
    requireEvidence(await verifyCustody(env,target.initialAdminPrivateDelivery,pin.roleId)
      && await verifySource(env,proposal,identity)
      && await verifySource(env,proposal,identity,undefined,'after'));
    await withReadOnlyMigrationOwner(env,async client=>{
      const actual=await readForecast(client,proposal.before);
      requireEvidence(actual.databaseGrantor === 'postgres' && actual.schemaGrantor === owner && actual.columnGrantor === owner
        && sourceDigest('after',identity,actual) === sourceDigest('after',identity,proposal.after));
    },{target,fetchImpl,parseTarget,createClient,verifyPeer});
    return {scope,passed:true,identity,owner,forecastDigest:sourceDigest('after',identity,proposal.after)};
  } catch {
    return {scope,passed:false};
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const env = process.env;
    const delivery = env.REQUESTED_INSPECTION === 'initial-production-admin-delivery';
    const migrationGrantor = env.REQUESTED_INSPECTION === 'initial-production-admin-migration-grantor';
    const direct = env.REQUESTED_INSPECTION === 'post-stage-3-direct-admin';
    requireEvidence((delivery || migrationGrantor || direct || env.REQUESTED_INSPECTION === 'initial-production-admin-forecast')
      && env.GITHUB_JOB === 'inspect-initial-production-admin'
      && env.GITHUB_WORKFLOW_REF === env.GITHUB_REPOSITORY + '/.github/workflows/lythaus-new-core-secret-preflight.yml@refs/heads/main');
    await verifyExistingGate({env,requireApproval:true});
    const report = await (direct ? inspectDirectAdmin(env) : migrationGrantor ? inspectInitialMigrationGrantor(env)
      : delivery ? inspectInitialPrivateDelivery(env) : inspectInitialForecast(env));
    if (report.passed && !migrationGrantor && !direct) {
      const phase = delivery ? 'before' : 'after';
      const observed = delivery ? report.privateDelivery : report.forecast;
      const pin = delivery ? observed.baseline : observed.expected;
      appendFileSync(env.GITHUB_OUTPUT,phase+'_digest='+sourceDigest(phase,observed,pin)+'\n');
    }
    console.log(JSON.stringify(report));
    if (!report.passed) process.exitCode = 1;
  } catch {
    console.error(JSON.stringify({passed:false}));
    process.exitCode = 1;
  }
}
