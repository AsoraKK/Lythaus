import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import pg from 'pg';
import { verifyExistingGate } from './lythaus-new-core-secret-preflight.mjs';
import { destination, readReviewedProviderLogin, verifyProviderPrimary } from './new-core-managed-production-roles.mjs';
import { TARGET } from './lythaus-new-core-isolation-review.mjs';
import { verifiedOriginIssuers } from './lythaus-new-core-admin-inputs.mjs';
import { branchQualifiedDatabaseTarget } from './planetscale-0021-target-identity.mjs';
import { planetScaleServiceTokenAuthorizationHeader } from '../planetscale/service-token-auth.mjs';
import { inspectSession, reads, verifyServiceIdentity } from './new-core-service-session.mjs';
import { readRuntimeGetPermissions } from './new-core-runtime-get-readback.mjs';
import { githubRead } from './planetscale-native-restore-evidence.mjs';

const read = path => readFileSync(new URL('../../database/planetscale/verification/' + path, import.meta.url), 'utf8');
const pins = JSON.parse(read('new-core-production-service-memberships.json'));
export { inspectSession };

function requireCheck(value, stage) {
  if (!value) throw new Error(stage);
}

const runtimeGetChecks = new Map([
  ['runtime-get-grantor-forecast',{job:'inspect-runtime-get-grantor',expected:'RUNTIME_GET_GRANTS_ABSENT'}],
  ['runtime-get-readback',{job:'inspect-runtime-get-readback',expected:'RUNTIME_GET_GRANTS_VERIFIED_READ_ONLY'}],
]);

export async function inspectServiceLogin(loginClass, env, {
  fetchImpl=fetch, createClient=config=>new pg.Client(config), verifyPeer=verifiedOriginIssuers,
}={}) {
  const pin = pins.find(p => p.group === loginClass);
  const readback = runtimeGetChecks.get(env.REQUESTED_INSPECTION);
  const expectedJob = readback
    ? loginClass === 'lythaus_runtime' && env.GITHUB_JOB === readback.job && env.GITHUB_WORKFLOW_SHA === env.GITHUB_SHA
    : env.REQUESTED_INSPECTION === 'production-service-logins' && env.GITHUB_JOB === 'inspect-service-logins';
  requireCheck(Object.hasOwn(reads,loginClass) && pin
    && expectedJob
    && env.GITHUB_WORKFLOW_REF === 'AsoraKK/Lythaus/.github/workflows/lythaus-new-core-secret-preflight.yml@refs/heads/main',
  'job_context');
  await verifyExistingGate({env,fetchImpl,requireApproval:true});
  if (readback) {
    const main = await githubRead(env,'/git/ref/heads/main',fetchImpl);
    requireCheck(main.ref === 'refs/heads/main' && main.object?.sha === env.GITHUB_SHA,'protected_main_changed');
  }
  return inspectAuthenticatedService(loginClass,pin,env,readback,fetchImpl,createClient,verifyPeer);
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

async function inspectAuthenticatedService(loginClass,pin,env,readback,fetchImpl,createClient,verifyPeer) {
  const auth = planetScaleServiceTokenAuthorizationHeader(env.PLANETSCALE_API_TOKEN);
  await verifyProviderPrimary(destination,auth,fetchImpl);
  const username = await readReviewedProviderLogin({roleId:pin.roleId,providerName:'lythaus-production-' + loginClass.slice('lythaus_'.length)},auth,fetchImpl);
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
    await client.connect();
    verifyPeer(client.connection.stream,parsed.origin.host);
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    let report;
    if (readback==='redemption') {
      const {readRuntimeRedemption} = await import('./new-core-runtime-redemption-privileges.mjs');
      report = await readRuntimeRedemption(client,pin);
    } else if (readback) {
      await verifyServiceIdentity(client,pin);
      report = await readRuntimeGetPermissions(client,pin);
    } else {
      report = await inspectSession(client,pin);
    }
    await client.query('ROLLBACK');
    requireCheck(!disconnected,'connection_lost');
    return report;
  } finally { await client.end(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const service = process.argv[2];
  const getCheck = runtimeGetChecks.get(process.env.REQUESTED_INSPECTION);
  try {
    const result = await inspectServiceLogin(service,process.env);
    if (getCheck) {
      appendFileSync(process.env.GITHUB_STEP_SUMMARY,JSON.stringify(result) + '\n');
      if (result.status !== getCheck.expected) process.exitCode = 1;
    } else {
      const {checks,monthlyJobs} = result;
      const failures = checks.filter(c => c.expected !== null && c.actual !== c.expected);
      const deletes = checks.filter(c => c.category === 'deletion inventory' && c.privilege === 'DELETE' && c.actual);
      // Only reviewed catalog identifiers, privilege names and booleans reach the run log.
      for (const check of checks) console.log(JSON.stringify(check));
      const report = {service,authenticatedReadOnly:true,individualChecks:checks.length,failed:failures.length,
        directDeleteRelations:deletes.length,monthlyJobs,passed:failures.length===0};
      console.log(JSON.stringify(report));
      appendFileSync(process.env.GITHUB_STEP_SUMMARY, '\n\n`'+service+'`: '+checks.length+' checks, '+failures.length
        +' mismatches, '+deletes.length+' relations with direct DELETE. See the individual check results in the step log.\n');
      if (failures.length) process.exitCode = 1;
    }
  } catch (error) {
    const safeReadbackErrors = ['runtime_get_packet_changed','runtime_get_boundary_changed','runtime_get_partial_grant',
      'runtime_get_effective_access_changed','unexpected_rows','protected_main_changed','login_or_group'];
    console.error(getCheck && safeReadbackErrors.includes(error.message)
      ? error.message : 'Service qualification stopped before a complete receipt.');
    process.exitCode = 1;
  }
}
