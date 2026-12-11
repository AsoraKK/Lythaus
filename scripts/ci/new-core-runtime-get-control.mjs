import { createHash } from 'node:crypto';
import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { assertOwnerMainDispatch, verifyProductionReviewGate } from './lythaus-new-core-secret-preflight.mjs';
import { githubRead } from './planetscale-native-restore-evidence.mjs';

const workflow = '.github/workflows/new-core-runtime-get-apply.yml';
const forecast = '48872600385';
const forecastJob = '150292904323';
const forecastSha = '119e7795b2c3872b0267342c8860e93971fae438';
const owner = 211295889;
const environmentId = 18972418184;
export const packet = 'ab5029692042c25c4ba59ae75c2d2d11fab8182263cf1bbf695c4b0ce3c2f66f';

export function reviewedStatements() {
  const sql = readFileSync(new URL('../../database/planetscale/proposals/new-core-runtime-news-rewards-reads.sql.proposal',
    import.meta.url),'utf8').replaceAll('\r\n','\n');
  const statements = sql.trim().split(';').map(s=>s.trim());
  if (createHash('sha256').update(sql).digest('hex') !== packet || statements.length !== 6
    || statements[0] !== 'BEGIN' || statements[4] !== 'COMMIT' || statements[5] !== '') throw Error('packet_changed');
  return statements.slice(1,4);
}

function matches(run,id,path,sha) {
  return String(run?.id) === id && run.repository?.id === 1010752912 && run.path === path
    && run.head_branch === 'main' && run.head_sha === sha && run.event === 'workflow_dispatch'
    && run.run_attempt === 1 && run.actor?.id === owner && run.triggering_actor?.id === owner;
}

export async function verifyGetControl(env, mode, {
  read = path=>githubRead(env,path), gate = verifyProductionReviewGate, now = Date.now,
} = {}) {
  assertOwnerMainDispatch(env);
  const id = env.GITHUB_RUN_ID;
  const plan = mode === 'plan';
  if (!['plan','review','before','apply','after'].includes(mode) || env.CONFIRM_READS !== 'true'
    || env.REQUESTED_PACKET !== packet || !/^[1-9][0-9]*$/.test(id ?? '') || id === forecast
    || env.GITHUB_WORKFLOW_SHA !== env.GITHUB_SHA || env.GITHUB_JOB !== (plan?'plan':'apply')
    || env.GITHUB_WORKFLOW_REF !== env.GITHUB_REPOSITORY+'/'+workflow+'@refs/heads/main') throw Error('dispatch_changed');
  reviewedStatements();
  const comment = 'Approve new-core Runtime GET grants '+packet+' at '+env.GITHUB_SHA+' run '+id;
  const [ref,current,prior,job,reviews,review] = await Promise.all([
    read('/git/ref/heads/main'),read('/actions/runs/'+id),read('/actions/runs/'+forecast),
    read('/actions/jobs/'+forecastJob),read('/actions/runs/'+forecast+'/approvals'),
    gate({env,environmentId,requireApproval:!plan,approvalComment:comment}),
  ]);
  const started = Date.parse(current?.created_at);
  const expires = started + 30*60*1000;
  const withinWindow = () => { const t = now(); return t >= started && t < expires; };
  if (ref?.ref !== 'refs/heads/main' || ref.object?.sha !== env.GITHUB_SHA
    || !matches(current,id,workflow,env.GITHUB_SHA) || current.status !== 'in_progress'
    || !withinWindow()) throw Error('source_or_window_changed');
  const passed = name => job?.steps?.some(step=>step.name===name && step.conclusion==='success');
  if (!matches(prior,forecast,'.github/workflows/lythaus-new-core-secret-preflight.yml',forecastSha)
    || prior.status !== 'completed' || prior.conclusion !== 'success'
    || String(job?.id) !== forecastJob || String(job.run_id) !== forecast || job.head_sha !== forecastSha
    || job.name !== 'Forecast the new-core Runtime GET grants' || job.run_attempt !== 1
    || job.status !== 'completed' || job.conclusion !== 'success'
    || !passed('Check the scoped migration session and Runtime access in a read-only transaction')
    || !passed('Confirm both reads are denied in the independent Runtime session')
    || !Array.isArray(reviews) || !reviews.some(r=>r.state==='approved' && r.user?.id===owner
      && r.environments?.some(e=>e.id===environmentId && e.name==='production'))
    || review?.existing_owner_review_gate_verified !== true || (!plan && review.owner_approval_recorded !== true)) {
    throw Error('forecast_or_review_missing');
  }
  return {comment,withinWindow,expires:new Date(expires).toISOString()};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const mode = process.argv[2];
    const control = await verifyGetControl(process.env,mode);
    if (mode === 'plan') appendFileSync(process.env.GITHUB_STEP_SUMMARY,
      'Only lythaus/lythaus-new-core/main (87dbkhprjh30 / xwkb9quljkzd / postgres). '+
      'One schema USAGE and eleven column SELECTs for lythaus_runtime. No redemption writes.\n\n'+
      'Before '+control.expires+', paste this line in Review deployments → production → Comment.\n\n'+
      '    '+control.comment+'\n');
  } catch (error) {
    console.error(['packet_changed','dispatch_changed','source_or_window_changed','forecast_or_review_missing',
      'owner_review_not_recorded'].includes(error.message)?error.message:'runtime_get_control_unverified');
    process.exitCode=1;
  }
}
