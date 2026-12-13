import {createHash} from 'node:crypto';
import {appendFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {assertOwnerMainDispatch,verifyProductionReviewGate} from './lythaus-new-core-secret-preflight.mjs';
import {githubRead} from './planetscale-native-restore-evidence.mjs';
import {expectedDelta} from './new-core-coordinator-view-projection.mjs';
import packet from '../../database/planetscale/proposals/new-core-auth-acceptance-views.json' with {type:'json'};
import receipt from '../../docs/runbooks/receipts/coordinator-view-forecast-49016778554.json' with {type:'json'};

export {receipt};
export const forecastSha256='71b98b72baafcf2eab055a6150f29d38fdcd39a26a626e682ae96c2d3512b927';
const workflow='.github/workflows/new-core-coordinator-views.yml';
const source='.github/workflows/lythaus-new-core-secret-preflight.yml';
const priorRun='49016778554',priorJob='150768711788',priorSha='4ed814d30ed49aa60fdb14aa49f7df7bd8b2c508';
const environmentId=18972418184,owner=211295889;
const priorComment='Forecast new-core coordinator views read-only at '+priorSha+' run '+priorRun;

function matches(run,id,path,sha) {
  return String(run?.id)===id && run.path===path && run.run_attempt===1 && run.event==='workflow_dispatch'
    && run.repository?.id===1010752912 && run.actor?.id===owner && run.triggering_actor?.id===owner
    && run.head_branch==='main' && run.head_sha===sha;
}

export function requireForecastSource(run,job,decisions) {
  const passed=name=>job?.steps?.some(step=>step.name===name && step.conclusion==='success');
  if (!matches(run,priorRun,source,priorSha) || run.status!=='completed' || run.conclusion!=='success'
    || String(job?.id)!==priorJob || String(job.run_id)!==priorRun || job.head_sha!==priorSha
    || job.run_attempt!==1 || job.status!=='completed' || job.conclusion!=='success'
    || job.name!=='Forecast the six coordinator views without changing privileges'
    || !passed('Verify recorded owner review and main before credential injection')
    || !passed('Inspect the catalog through the existing read-only migration session')
    || !Array.isArray(decisions) || decisions.length!==1 || decisions[0].state!=='approved'
    || decisions[0].comment!==priorComment || decisions[0].user?.id!==owner
    || decisions[0].environments?.length!==1 || decisions[0].environments[0].id!==environmentId
    || decisions[0].environments[0].name!=='production') throw Error('forecast_source_changed');
}

export async function viewControl(env,mode,{
  read=path=>githubRead(env,path),gate=verifyProductionReviewGate,now=Date.now
}={}) {
  assertOwnerMainDispatch(env);
  const id=env.GITHUB_RUN_ID,plan=mode==='plan';
  if (!['plan','review','apply','after'].includes(mode) || env.CONFIRM_VIEWS!=='true'
    || !/^[1-9][0-9]*$/.test(id??'') || id===priorRun || env.GITHUB_JOB!==(plan?'plan':'install')
    || env.GITHUB_WORKFLOW_SHA!==env.GITHUB_SHA || env.GITHUB_SHA===priorSha
    || env.GITHUB_WORKFLOW_REF!==env.GITHUB_REPOSITORY+'/'+workflow+'@refs/heads/main') throw Error('dispatch_changed');
  if (receipt.status!=='COORDINATOR_VIEW_FORECAST_READ_ONLY' || receipt.roleId!=='zz9u4vjqr8j6'
    || receipt.packetSha256!==packet.statementsSha256 || env.REQUESTED_PACKET!==receipt.packetSha256
    || env.REQUESTED_FORECAST!==forecastSha256 || expectedDelta(packet,'lythaus_auth_acceptance').length!==88
    || createHash('sha256').update(JSON.stringify(receipt)).digest('hex')!==forecastSha256) throw Error('review_changed');
  const comment='Approve six new-core coordinator views and 76 privileges on the empty group only at '+env.GITHUB_SHA
    +' run '+id+' forecast '+forecastSha256;
  const [head,current,prior,job,decisions,review]=await Promise.all([
    read('/git/ref/heads/main'),read('/actions/runs/'+id),read('/actions/runs/'+priorRun),
    read('/actions/jobs/'+priorJob),read('/actions/runs/'+priorRun+'/approvals'),
    gate({env,environmentId,requireApproval:!plan,approvalComment:comment})
  ]);
  requireForecastSource(prior,job,decisions);
  const started=Date.parse(current?.created_at),end=started+30*60*1000;
  const withinWindow=()=>{const t=now();return t>=started && t<end;};
  if (head?.ref!=='refs/heads/main' || head.object?.sha!==env.GITHUB_SHA || !withinWindow()
    || !matches(current,id,workflow,env.GITHUB_SHA) || current.status!=='in_progress') throw Error('source_or_window_changed');
  if (review?.existing_owner_review_gate_verified!==true || (!plan && review.owner_approval_recorded!==true)) {
    throw Error('owner_review_not_recorded');
  }
  return {packetSha256:receipt.packetSha256,forecastSha256,comment,withinWindow,expires:new Date(end).toISOString()};
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  try {
    const mode=process.argv[2];
    if (!['plan','review'].includes(mode)) throw Error('dispatch_changed');
    const control=await viewControl(process.env,mode);
    if (mode==='plan') appendFileSync(process.env.GITHUB_STEP_SUMMARY,
      'Only lythaus/lythaus-new-core/main, database postgres. Six security-barrier views and 76 privileges for '+
      'the empty lythaus_auth_acceptance group. Twelve default PUBLIC type entries. No service membership, '+
      'Admin changes, data writes, connector or traffic changes. Exclude concurrent schema, credential and role changes.\n\n'+
      'SQL packet `'+control.packetSha256+'`. Review before '+control.expires+'.\n\n    '+control.comment+'\n');
  } catch (error) {
    const safe=['forecast_source_changed','review_changed','owner_review_not_recorded','source_or_window_changed','dispatch_changed'];
    console.error(safe.includes(error?.message)?error.message:'coordinator_view_control_unverified');
    process.exitCode=1;
  }
}
