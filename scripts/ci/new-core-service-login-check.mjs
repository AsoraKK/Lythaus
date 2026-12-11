import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import pg from 'pg';
import { verifyExistingGate } from './lythaus-new-core-secret-preflight.mjs';
import { destination, readReviewedProviderLogin, verifyProviderPrimary } from './new-core-managed-production-roles.mjs';
import { TARGET } from './lythaus-new-core-isolation-review.mjs';
import { verifiedOriginIssuers } from './lythaus-new-core-admin-inputs.mjs';
import { branchQualifiedDatabaseTarget } from './planetscale-0021-target-identity.mjs';
import { planetScaleServiceTokenAuthorizationHeader } from '../planetscale/service-token-auth.mjs';
import { inspectSession, reads } from './new-core-service-session.mjs';

const read = path => readFileSync(new URL('../../database/planetscale/verification/' + path, import.meta.url), 'utf8');
const pins = JSON.parse(read('new-core-production-service-memberships.json'));
export { inspectSession };

function requireCheck(value, stage) {
  if (!value) throw new Error(stage);
}

export async function inspectServiceLogin(loginClass, env, {
  fetchImpl=fetch, createClient=config=>new pg.Client(config), verifyPeer=verifiedOriginIssuers,
}={}) {
  const pin = pins.find(p => p.group === loginClass);
  requireCheck(Object.hasOwn(reads,loginClass) && pin
    && env.REQUESTED_INSPECTION === 'production-service-logins' && env.GITHUB_JOB === 'inspect-service-logins'
    && env.GITHUB_WORKFLOW_REF === 'AsoraKK/Lythaus/.github/workflows/lythaus-new-core-secret-preflight.yml@refs/heads/main',
  'job_context');
  await verifyExistingGate({env,fetchImpl,requireApproval:true});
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
    const report = await inspectSession(client,pin);
    await client.query('ROLLBACK');
    requireCheck(!disconnected,'connection_lost');
    return report;
  } finally { await client.end(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const service = process.argv[2];
  try {
    const {checks,monthlyJobs} = await inspectServiceLogin(service,process.env);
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
  } catch { console.error('Service qualification stopped before a complete receipt.'); process.exitCode = 1; }
}
