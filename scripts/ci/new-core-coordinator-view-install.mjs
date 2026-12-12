import {appendFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import pg from 'pg';
import {planetScaleServiceTokenAuthorizationHeader} from '../planetscale/service-token-auth.mjs';
import {verifiedOriginIssuers} from './lythaus-new-core-admin-inputs.mjs';
import {TARGET} from './lythaus-new-core-isolation-review.mjs';
import {adminDatabaseConnectionConfig,branchQualifiedDatabaseTarget} from './planetscale-0021-target-identity.mjs';
import {destination,readReviewedProviderLogin,verifyProviderPrimary,withReadOnlyMigrationOwner} from './new-core-managed-production-roles.mjs';
import {viewControl,receipt} from './new-core-coordinator-view-control.mjs';
import {forecastDigest,installedCoordinatorViews} from './new-core-coordinator-view-readback.mjs';
import {commitCoordinatorViews} from './new-core-coordinator-view-transaction.mjs';

export async function runViewStep(env,mode,{
  verify=viewControl,fetchImpl=fetch,parse=branchQualifiedDatabaseTarget,
  createClient=config=>new pg.Client(config),verifyPeer=verifiedOriginIssuers,
  commit=commitCoordinatorViews,observe=withReadOnlyMigrationOwner,readback=installedCoordinatorViews
}={}) {
  if (!['apply','after'].includes(mode) || env.SERVICE_DATABASE_URL) throw Error('dispatch_changed');
  const control=await verify(env,mode);
  if (forecastDigest(receipt)!==control.forecastSha256 || receipt.packetSha256!==control.packetSha256) throw Error('review_changed');
  const auth=planetScaleServiceTokenAuthorizationHeader(env.PLANETSCALE_API_TOKEN);
  const raw=env.LYTHAUS_NEW_CORE_MIGRATION_DATABASE_URL;
  const target=parse(raw);
  if (!new URL(raw).password || target.role!=='lythaus_migrations' || target.branchId!==TARGET.branch
    || target.sqlDatabaseName!=='postgres' || target.originFingerprint!==TARGET.origin || target.origin.port!==5432
    || destination.databaseId!=='87dbkhprjh30' || destination.branchId!=='xwkb9quljkzd') throw Error('wrong_migration_target');
  const pin={providerName:'lythaus-production-auth-acceptance',roleId:receipt.roleId};
  const provider=async()=>{
    try {
      await verifyProviderPrimary(destination,auth,fetchImpl);
      const role=await readReviewedProviderLogin(pin,auth,fetchImpl);
      if (role!=='pscale_api_'+pin.roleId) throw Error('provider_changed');
    } catch {throw Error('provider_changed');}
  };
  const recheck=async()=>{
    const current=await verify(env,mode);
    await provider();
    return current.packetSha256===control.packetSha256 && current.forecastSha256===control.forecastSha256
      && current.expires===control.expires && current.comment===control.comment
      && current.withinWindow() && control.withinWindow();
  };
  await provider();
  let result;
  if (mode==='after') {
    result=await observe(env,client=>readback(client,receipt));
    if (!await recheck()) throw Error('review_changed');
  } else {
    const client=createClient({...adminDatabaseConnectionConfig(raw),options:'-c search_path=pg_catalog -c row_security=off',
      statement_timeout:15000,query_timeout:17000,connectionTimeoutMillis:10000});
    try {
      await client.connect();
      verifyPeer(client.connection.stream,target.origin.host);
      result=await commit(client,{...control,recheck},receipt);
    } finally {await client.end();}
  }
  const status=mode==='apply'?'COORDINATOR_VIEWS_COMMITTED_WITHOUT_MEMBERSHIP':'COORDINATOR_VIEWS_VERIFIED_WITHOUT_MEMBERSHIP';
  if (result?.status!==status || result.packetSha256!==control.packetSha256 || result.forecastSha256!==control.forecastSha256
    || result.roleId!==receipt.roleId || result.groups!==6 || result.views!==6 || result.coordinatorGrants!==76
    || result.serviceMembership!==false) throw Error('readback_mismatch');
  return {status,packetSha256:control.packetSha256,forecastSha256:control.forecastSha256,
    groups:6,views:6,coordinatorGrants:76,serviceMembership:false};
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  try {
    const mode=process.argv[2],result=await runViewStep(process.env,mode);
    const summary=JSON.stringify(result);
    appendFileSync(process.env.GITHUB_STEP_SUMMARY,'~~~json\n'+summary+'\n~~~\n');
    console.log(summary);
    if (mode==='apply') appendFileSync(process.env.GITHUB_OUTPUT,'verified='+result.forecastSha256+'\n');
    if (mode==='after' && process.env.COMMITTED_FORECAST!==result.forecastSha256) throw Error('commit_unconfirmed');
  } catch (error) {
    const safe=['dispatch_changed','review_changed','source_or_window_changed','owner_review_not_recorded',
      'forecast_source_changed','wrong_migration_target','provider_changed','packet_changed','grantor_changed',
      'schema_operation_active','window_or_connection_closed','forecast_changed','coordinator_group_or_source_drift',
      'coordinator_login_drift','coordinator_projection_drift','service_baseline_drift','redemption_delta_changed',
      'unexpected_command','boundary_drift','permission_or_graph_drift','membership_forecast_changed',
      'coordinator_grants_changed','coordinator_views_changed','readback_mismatch','rollback_unconfirmed',
      'commit_outcome_unknown','commit_unconfirmed'];
    console.error(safe.includes(error?.message)?error.message:'coordinator_view_operation_unverified');
    console.error('Stop and reconcile the independent readback. Do not retry.');
    process.exitCode=1;
  }
}
