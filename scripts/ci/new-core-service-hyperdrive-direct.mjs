import { readFileSync } from 'node:fs';
import { branchQualifiedDatabaseTarget } from './planetscale-0021-target-identity.mjs';
import { verifiedOriginIssuers } from './lythaus-new-core-admin-inputs.mjs';
import { TARGET } from './lythaus-new-core-isolation-review.mjs';
import { check } from './new-core-admin-hyperdrive-inventory.mjs';
import { servicePin } from './new-core-service-hyperdrive-create.mjs';
import { deletesMatchReviewedGroup } from './new-core-service-hyperdrive-permissions.mjs';
import { inspectConnectorSession } from './new-core-service-session.mjs';
import { coordinatorServicePin } from './new-core-service-session-coordinator.mjs';

const pins = JSON.parse(readFileSync(new URL('../../database/planetscale/verification/new-core-production-service-memberships.json',import.meta.url)));
export async function qualifyServiceDirect(role,raw,{
  createClient:makeClient = async config => new (await import('pg')).default.Client(config),
  verifyPeer = verifiedOriginIssuers,
  inspect = inspectConnectorSession,
  stage = ()=>{},
} = {}) {
  const expected = servicePin(role);
  const pin = role==='coordinator'?coordinatorServicePin():pins.find(p=>p.group==='lythaus_'+role);
  const parsed = branchQualifiedDatabaseTarget(raw), url = new URL(raw);
  check(pin && parsed.username === expected.user && parsed.branchId === TARGET.branch
    && parsed.originFingerprint === TARGET.origin && parsed.sqlDatabaseName === 'postgres' && !!url.password,'service_target_changed');
  const client = await makeClient({host:parsed.origin.host,port:parsed.origin.port,database:'postgres',user:parsed.username,
    password:decodeURIComponent(url.password),ssl:{rejectUnauthorized:true,servername:parsed.origin.host},
    options:'-c default_transaction_read_only=on -c search_path=pg_catalog',connectionTimeoutMillis:10000,
    statement_timeout:15000,query_timeout:17000});
  let failed = false;
  client.on('error',()=>{failed=true;});
  try {
    stage('postgres_connect_and_authenticate');
    await client.connect();
    stage('tls_peer');
    verifyPeer(client.connection.stream,parsed.origin.host);
    stage('read_only_transaction');
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const result = await inspect(client,pin,stage);
    stage('effective_permissions');
    const checks = result.checks;
    check(Array.isArray(checks) && checks.some(c=>c.category==='protected data')
      && checks.some(c=>c.category==='reviewed grant') && checks.some(c=>c.category==='application read')
      && deletesMatchReviewedGroup(checks)
      && checks.filter(c=>!(c.category==='deletion inventory' && c.privilege==='DELETE') && c.expected !== null)
        .every(c=>c.actual === c.expected),
    'service_permissions_unqualified');
    // Broad deletion inventory is separately reviewed; protected erasure checks above remain mandatory.
    stage('read_only_rollback');
    await client.query('ROLLBACK');
    check(!failed,'service_connection_lost');
    return {role,authenticatedReadOnly:true,checks:checks.length,protectedBoundary:true};
  } finally { await client.end(); }
}
