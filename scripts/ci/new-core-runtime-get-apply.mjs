import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import pg from 'pg';
import { planetScaleServiceTokenAuthorizationHeader } from '../planetscale/service-token-auth.mjs';
import { verifiedOriginIssuers } from './lythaus-new-core-admin-inputs.mjs';
import { TARGET } from './lythaus-new-core-isolation-review.mjs';
import { destination, verifyProviderPrimary } from './new-core-managed-production-roles.mjs';
import { packet, reviewedStatements, verifyGetControl } from './new-core-runtime-get-control.mjs';
import { readGetGrantForecast } from './new-core-runtime-get-grantor.mjs';
import { readRuntimeRecipientCatalog } from './new-core-runtime-get-readback.mjs';
import * as redemptionControl from './new-core-runtime-redemption-control.mjs';
import { requireRedemptionBaseline, redemptionCatalog } from './new-core-runtime-redemption-privileges.mjs';
import { inspectRuntimeGetStep } from './new-core-service-login-check.mjs';
import { adminDatabaseConnectionConfig, branchQualifiedDatabaseTarget } from './planetscale-0021-target-identity.mjs';

const pins = JSON.parse(readFileSync(new URL('../../database/planetscale/verification/new-core-production-service-memberships.json',
  import.meta.url),'utf8'));
const owner = 'lythaus_migrations';
const scope = `SELECT current_database()='postgres' AND NOT pg_is_in_recovery()
  AND current_setting('server_version_num')::int/10000=17 AND current_user=session_user AND current_user=$1
  AND $2=ANY(regexp_split_to_array(current_setting('cluster_name'),'[^a-z0-9]+'))
  AND current_setting('transaction_read_only')='off' AND current_setting('transaction_isolation')='repeatable read'
  AND current_schemas(false)=ARRAY['pg_catalog']::name[] AND rolcanlogin AND rolvaliduntil='infinity'::timestamptz
  AND NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls OR rolinherit)
  AND NOT EXISTS (SELECT FROM pg_auth_members WHERE member=r.oid)
  AND NOT pg_has_role(current_user,'postgres','SET') AS scoped FROM pg_roles r WHERE rolname=current_user`;

const runtime = pins.find(p=>p.group==='lythaus_runtime');
export function commitRuntimeReads(client,control,pin=runtime) {
  return commitPacket(client,control,pin,false);
}
export function commitRuntimeRedemption(client,control,pin=runtime) {
  return commitPacket(client,control,pin,true);
}

async function commitPacket(client,control,pin,redemption) {
  let disconnected = false;
  let open = false;
  let sent = false;
  client.on('error',()=>{ disconnected=true; });
  const check = () => {
    if (!control.withinWindow() || disconnected) throw Error('window_or_connection_closed');
  };
  try {
    const statements = redemption ? redemptionControl.reviewedStatements() : reviewedStatements();
    check();
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ WRITE');
    open = true;
    await client.query("SET LOCAL lock_timeout='3s'");
    await client.query("SET LOCAL idle_in_transaction_session_timeout='20s'");
    await client.query('SET LOCAL search_path=pg_catalog');
    const {rows:[identity]} = await client.query(scope,[owner,TARGET.branch]);
    if (!identity?.scoped) throw Error('grantor_changed');
    const {rows:[lock]} = await client.query("SELECT pg_try_advisory_xact_lock(hashtext('lythaus-schema-migrations')) AS ok");
    if (!lock?.ok) throw Error('schema_operation_active');
    await client.query('LOCK TABLE editorial.publications, trust.reward_redemptions IN ACCESS SHARE MODE');
    if (redemption) {
      await requireRedemptionBaseline(client,pin);
    } else {
      const forecast = await readGetGrantForecast(client);
      if (forecast.packetSha256 !== packet || !(await readRuntimeRecipientCatalog(client,pin)).absent) {
        throw Error('recipient_changed');
      }
    }
    for (const sql of statements) {
      check();
      if ((await client.query(sql)).command !== 'GRANT') throw Error('unexpected_grant_command');
    }
    const {absent,row} = redemption ? {row:await redemptionCatalog(client,pin)} : await readRuntimeRecipientCatalog(client,pin);
    if (absent) throw Error('missing_delta');
    await control.recheck();
    check();
    sent = true;
    if ((await client.query('COMMIT')).command !== 'COMMIT' || disconnected) throw Error('commit_unconfirmed');
    if (redemption) return {status:'REDEMPTION_COMMITTED',packetSha256:redemptionControl.packet,
      aclSha256:row.grant_sha256,membershipSha256:row.graph_sha256,columnInserts:5};
    return {status:'RUNTIME_GET_COMMITTED',packetSha256:packet,aclSha256:row.grant_sha256,
      membershipSha256:row.graph_sha256,schemaUsage:1,columnSelects:11};
  } catch (error) {
    if (sent) throw Error('commit_outcome_unknown');
    if (open) await client.query('ROLLBACK').catch(()=>{});
    throw error;
  }
}

export function applyRuntimeRedemption(env) {
  return apply(env,true);
}

async function apply(env,redemption=false) {
  const review = () => redemption ? redemptionControl.verifyRedemptionControl(env,'apply') : verifyGetControl(env,'apply');
  const control = await review();
  const raw = env.LYTHAUS_NEW_CORE_MIGRATION_DATABASE_URL;
  const parsed = branchQualifiedDatabaseTarget(raw);
  if (env.SERVICE_DATABASE_URL || !new URL(raw).password || parsed.role !== owner || parsed.branchId !== TARGET.branch
    || parsed.sqlDatabaseName !== 'postgres' || parsed.originFingerprint !== TARGET.origin || parsed.origin.port !== 5432
    || destination.databaseId !== '87dbkhprjh30' || destination.branchId !== 'xwkb9quljkzd') throw Error('wrong_migration_target');
  await verifyProviderPrimary(destination,planetScaleServiceTokenAuthorizationHeader(env.PLANETSCALE_API_TOKEN),fetch);
  const client = new pg.Client({...adminDatabaseConnectionConfig(raw),options:'-c search_path=pg_catalog -c row_security=off',
    statement_timeout:15000,query_timeout:17000,connectionTimeoutMillis:10000});
  try {
    await client.connect();
    verifiedOriginIssuers(client.connection.stream,parsed.origin.host);
    return await commitPacket(client,{...control,recheck:review},runtime,redemption);
  } finally { await client.end(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const mode = process.argv[2];
  try {
    const receipt = mode === 'apply' ? await apply(process.env) : await inspectRuntimeGetStep(process.env,mode);
    appendFileSync(process.env.GITHUB_STEP_SUMMARY,JSON.stringify(receipt)+'\n');
    const expected = {before:'RUNTIME_GET_GRANTS_ABSENT',apply:'RUNTIME_GET_COMMITTED',after:'RUNTIME_GET_GRANTS_VERIFIED_READ_ONLY'};
    if (receipt.packetSha256 !== packet || receipt.status !== expected[mode]) throw Error('unexpected_receipt');
  } catch (error) {
    const safe = ['grantor_changed','schema_operation_active','recipient_changed','window_or_connection_closed',
      'runtime_get_boundary_changed','runtime_get_partial_grant','runtime_get_preconditions_changed','wrong_migration_target',
      'commit_outcome_unknown','source_or_window_changed','owner_review_not_recorded','unexpected_receipt'];
    console.error(safe.includes(error.message)?error.message:'runtime_get_operation_unverified');
    console.error('Do not retry. Reconcile the Runtime readback before any further decision.');
    process.exitCode=1;
  }
}
