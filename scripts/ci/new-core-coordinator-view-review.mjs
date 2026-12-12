import {appendFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {planetScaleServiceTokenAuthorizationHeader} from '../planetscale/service-token-auth.mjs';
import {assertContext, verifyProductionReviewGate} from './lythaus-new-core-secret-preflight.mjs';
import {githubRead} from './planetscale-native-restore-evidence.mjs';
import {readReviewedProviderLogin, withReadOnlyMigrationOwner} from './new-core-managed-production-roles.mjs';

const providerName='lythaus-production-auth-acceptance';
export function forecastReview(env) {
  assertContext(env);
  if (env.GITHUB_WORKFLOW_SHA!==env.GITHUB_SHA || !/^[1-9][0-9]*$/.test(env.GITHUB_RUN_ID)
    || env.REQUESTED_INSPECTION!=='coordinator-view-forecast'
    || env.GITHUB_WORKFLOW_REF!=='AsoraKK/Lythaus/.github/workflows/lythaus-new-core-secret-preflight.yml@refs/heads/main') {
    throw Error('wrong_dispatch');
  }
  return 'Forecast new-core coordinator views read-only at '+env.GITHUB_SHA+' run '+env.GITHUB_RUN_ID;
}

export async function reviewForecast(env,mode,{read=githubRead,review=verifyProductionReviewGate,
  session=withReadOnlyMigrationOwner,provider=readReviewedProviderLogin}={}) {
  const approvalComment=forecastReview(env);
  if (env.GITHUB_JOB!=='inspect-coordinator-views' || !['gate','inspect'].includes(mode)) throw Error('wrong_job');
  const gate=async()=>{
    await review({env,requireApproval:true,environmentId:18972418184,approvalComment});
    const head=await read(env,'/git/ref/heads/main');
    if (head?.ref!=='refs/heads/main' || head.object?.sha!==env.GITHUB_SHA) throw Error('main_changed');
  };
  await gate();
  if (mode==='gate') return;
  // The no-secret planning job runs before npm dependencies are installed.
  const {managedRoleId,forecastViews}=await import('./new-core-coordinator-view-forecast.mjs');
  const authorization=planetScaleServiceTokenAuthorizationHeader(env.PLANETSCALE_API_TOKEN);
  const check=async()=>{
    if (await provider({providerName,roleId:managedRoleId},authorization)!=='pscale_api_'+managedRoleId) {
      throw Error('provider_role_changed');
    }
  };
  await check();
  const receipt=await session(env,client=>forecastViews(client));
  await check();
  await gate();
  return receipt;
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  try {
    const env=process.env,mode=process.argv[2];
    if (mode==='plan' && env.GITHUB_JOB==='verify-gate') {
      appendFileSync(env.GITHUB_STEP_SUMMARY,'Review production with this exact comment\n\n~~~text\n'+forecastReview(env)+'\n~~~\n');
    } else {
      const receipt=await reviewForecast(env,mode);
      if (receipt) appendFileSync(env.GITHUB_STEP_SUMMARY,'~~~json\n'+JSON.stringify(receipt)+'\n~~~\n');
    }
  } catch {
    console.error('coordinator_view_forecast_unverified');
    process.exitCode=1;
  }
}
