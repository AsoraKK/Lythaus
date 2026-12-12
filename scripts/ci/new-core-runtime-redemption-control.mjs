import { createHash } from 'node:crypto';
import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { assertOwnerMainDispatch, verifyProductionReviewGate } from './lythaus-new-core-secret-preflight.mjs';
import { githubRead } from './planetscale-native-restore-evidence.mjs';
import { packet as getPacket } from './new-core-runtime-get-control.mjs';

const workflow = '.github/workflows/new-core-runtime-redemption-apply.yml';
const getRun = '48941733301';
const getRunJob = '150528155550';
const getRunSha = '33a7968bfb3f3e24265395cf6115ac77afb35e2e';
const owner = 211295889;
const environmentId = 18972418184;
export const packet = 'ce67544d96ea1737bbc22b5d430347fdaad269884323d26118ff53b00ba6f9de';
const getApproval = 'Approve new-core Runtime GET grants '+getPacket+' at '+getRunSha+' run '+getRun;

// Job 150528155550 recorded identical commit and independent readback fingerprints.
// Require a fresh restricted Runtime session to reproduce that state before migration.
export function requireVerifiedGetBaseline(receipt) {
  if (receipt?.status!=='RUNTIME_GET_GRANTS_VERIFIED_READ_ONLY' || receipt.packetSha256!==getPacket
    || receipt.schemaUsage!==1 || receipt.columnSelects!==11
    || receipt.aclSha256!=='4f9ea6d868e8fd49a50b62e8d9d369968818c9bbeaad1d2ade99433f8d7a13fc'
    || receipt.membershipSha256!=='dcbaac7659193021c8751631d03fead37197aa9af93b50a5e243e9549ac69e8c') {
    throw Error('runtime_get_receipt_changed');
  }
}

export function reviewedStatements() {
  const sql = readFileSync(new URL('../../database/planetscale/proposals/new-core-runtime-reward-redemption.sql.proposal',
    import.meta.url),'utf8').replaceAll('\r\n','\n');
  const statements = sql.trim().split(';').map(s=>s.trim());
  if (createHash('sha256').update(sql).digest('hex') !== packet || statements.length !== 4
    || statements[0] !== 'BEGIN' || statements[2] !== 'COMMIT' || statements[3] !== '') throw Error('packet_changed');
  return statements.slice(1,2);
}

function matches(run,id,path,sha) {
  return String(run?.id) === id && run.repository?.id === 1010752912 && run.path === path
    && run.head_branch === 'main' && run.head_sha === sha && run.event === 'workflow_dispatch'
    && run.run_attempt === 1 && run.actor?.id === owner && run.triggering_actor?.id === owner;
}

export async function verifyRedemptionControl(env, mode, {
  read = path=>githubRead(env,path), gate = verifyProductionReviewGate, now = Date.now,
} = {}) {
  assertOwnerMainDispatch(env);
  const id = env.GITHUB_RUN_ID;
  const plan = mode === 'plan';
  if (!['plan','review','before','apply','after'].includes(mode) || env.CONFIRM_REDEMPTION !== 'true'
    || env.REQUESTED_PACKET !== packet || !/^[1-9][0-9]*$/.test(id ?? '') || id === getRun
    || env.GITHUB_WORKFLOW_SHA !== env.GITHUB_SHA || env.GITHUB_JOB !== (plan?'plan':'apply')
    || env.GITHUB_WORKFLOW_REF !== env.GITHUB_REPOSITORY+'/'+workflow+'@refs/heads/main') throw Error('dispatch_changed');
  reviewedStatements();
  const comment = 'Approve new-core Runtime redemption inserts '+packet+' at '+env.GITHUB_SHA+' run '+id;
  const [ref,current,prior,job,reviews,review] = await Promise.all([
    read('/git/ref/heads/main'),read('/actions/runs/'+id),read('/actions/runs/'+getRun),
    read('/actions/jobs/'+getRunJob),read('/actions/runs/'+getRun+'/approvals'),
    gate({env,environmentId,requireApproval:!plan,approvalComment:comment}),
  ]);
  const started = Date.parse(current?.created_at);
  const expires = started + 30*60*1000;
  const withinWindow = () => { const t = now(); return t >= started && t < expires; };
  if (ref?.ref !== 'refs/heads/main' || ref.object?.sha !== env.GITHUB_SHA
    || !matches(current,id,workflow,env.GITHUB_SHA) || current.status !== 'in_progress'
    || !withinWindow()) throw Error('source_or_window_changed');
  requireGetEvidence(prior,job,reviews);
  if (review?.existing_owner_review_gate_verified !== true || (!plan && review.owner_approval_recorded !== true)) {
    throw Error('get_readback_or_review_missing');
  }
  return {comment,withinWindow,expires:new Date(expires).toISOString()};
}

// Check the pinned, completed GET job separately from the new operation's review.
export function requireGetEvidence(prior,job,reviews) {
  const passed = name => job?.steps?.some(step=>step.name===name && step.conclusion==='success');
  if (!matches(prior,getRun,'.github/workflows/new-core-runtime-get-apply.yml',getRunSha)
    || prior.status !== 'completed' || prior.conclusion !== 'success'
    || String(job?.id) !== getRunJob || String(job.run_id) !== getRun || job.head_sha !== getRunSha
    || job.name !== 'Grant only the twelve new-core Runtime read privileges' || job.run_attempt !== 1
    || job.status !== 'completed' || job.conclusion !== 'success'
    || !passed('Require the original Runtime ACL and both denials')
    || !passed('Recheck grantor and recipient and commit only the reviewed GET privileges')
    || !passed('Independently read back as Runtime even if the commit reply was lost')
    || !Array.isArray(reviews) || !reviews.some(r=>r.state==='approved' && r.user?.id===owner && r.comment===getApproval
      && r.environments?.some(e=>e.id===environmentId && e.name==='production'))) {
    throw Error('get_readback_or_review_missing');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const mode = process.argv[2];
    const control = await verifyRedemptionControl(process.env,mode);
    if (mode === 'plan') appendFileSync(process.env.GITHUB_STEP_SUMMARY,
      'Only lythaus/lythaus-new-core/main (87dbkhprjh30 / xwkb9quljkzd / postgres). '+
      'Only five column INSERT privileges on trust.reward_redemptions for lythaus_runtime. No data changes.\n\n'+
      'Before '+control.expires+', paste this line in Review deployments → production → Comment.\n\n'+
      '    '+control.comment+'\n');
  } catch (error) {
    console.error(['packet_changed','dispatch_changed','source_or_window_changed','get_readback_or_review_missing',
      'owner_review_not_recorded'].includes(error.message)?error.message:'runtime_redemption_control_unverified');
    process.exitCode=1;
  }
}
