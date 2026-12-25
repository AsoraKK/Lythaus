import {createHash,createHmac} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {isDeepStrictEqual as same} from 'node:util';
import {inlineDigest,inlineBytes} from './new-core-inline-review.mjs';
import {packet} from './new-core-owner-dispatch.mjs';
import {verifyRun,reviewedSuccessor,verifySuccessor,repairSource} from './new-core-owner-review.mjs';
import {assertOwnerMainDispatch,verifyProductionReviewGate} from './lythaus-new-core-secret-preflight.mjs';
import {githubRead} from './planetscale-native-restore-evidence.mjs';
import {cloudflare} from './new-core-candidates.mjs';
import {readNewCoreCheckpoint} from './new-core-recovery-reader.mjs';
import {measure} from '../recovery/native-integrity.mjs';
import {database} from '../owner-check/run.mjs';
import {observeOwnerMailboxProviders,ownerMailboxPair} from '../../apps/lythaus-auth-acceptance-coordinator/src/mailbox-provider.ts';
import {checkWindow} from '../owner-check/application-authority.mjs';
import {verifyOwnerEdge} from './new-core-owner-edge.mjs';
import {correctedPacket,correctedAudit,correctedPrimary,correctedRuntime} from './new-core-corrected-window.mjs';
import {TARGET} from './lythaus-new-core-isolation-review.mjs';

const guard=(ok,code)=>{if(!ok) throw Error('window_'+code);};
const workflow='.github/workflows/new-core-owner-window.yml';
const hash=value=>createHash('sha256').update(value).digest('hex');
const base='/accounts/'+TARGET.account+'/r2/buckets/lythaus-audit-archive-dev/objects';
const key='restricted-application%2Fcurrent.json';
const time=s=>typeof s==='string' && Number.isFinite(Date.parse(s)) && new Date(s).toISOString()===s?Date.parse(s):NaN;

export function opening(window,plan,run,now) {
  guard(Number.isSafeInteger(run) && run>0 && Number.isSafeInteger(plan.releaseRunId) && plan.releaseRunId>0
    && ![plan.releaseRunId,plan.restrictedStageRunId,plan.auditRunId,plan.decisionReadRunId,plan.accessRotationRunId].includes(run)
    && window.action==='OPEN_OWNER_ONLY' && window.placementRunId===plan.releaseRunId
    && window.publicTraffic===false && window.ordinaryBackground===false && window.ordinaryDelivery===false
    && window.exclusiveChangeWindow===true && window.allowTestMail===true && window.allowControlledWrites===true
    && /^[a-f0-9]{64}$/.test(window.placementDigest) && window.pages?.length===2 && Array.isArray(window.pages)
    && new Set(window.pages).size===2,'scope');
  guard(time(plan.approvedAt)<=now && now+30000<time(window.authorizedAt)
    && time(window.authorizedAt)+5000<time(window.expiresAt) && time(window.expiresAt)<=time(plan.expiresAt),'time');
  return 'Open owner '+run+' '+inlineDigest({run,window,placement:inlineDigest(plan)});
}

export function policyFor(plan,window,run,env,observed,commitment,authorityPlan=plan) {
  const pin=(name,value)=>hash('lythaus:'+name+':v1:'+plan.sha+':'+value.toLowerCase());
  const mailPins=[env.CODEX_TEST_EMAIL,env.CODEX_TEST_SECONDARY_EMAIL].map(s=>pin('owner-mail',s));
  const proof={sha:plan.sha,run:String(plan.restrictedStageRunId),observed:window.observed,mailPins};
  guard(env.CF_ACCESS_CLIENT_SECRET?.length>=32,'credentials');
  const challenge=createHmac('sha256',env.CF_ACCESS_CLIENT_SECRET)
    .update('lythaus:access-install:v1:'+repairSource('access',plan.accessRotationRunId,plan.sha)+':'+plan.accessRotationRunId).digest('hex');
  guard(ownerMailboxPair(observed.initial,observed.resend)
    && observed.source==='dns_mx_observation' && same({...observed,observedAt:window.observed.observedAt},window.observed)
    && hash(JSON.stringify(proof)+'\n')===plan.mailboxProofDigest
    && pin('owner-panel',env.LYTHAUS_NEW_CORE_OWNER_EMAIL)===plan.ownerPin
    && (commitment===undefined?challenge===plan.accessInstallationChallenge:hash(challenge)===commitment),'credentials');
  const policy={scope:'owner_only_new_core',publicTraffic:false,ownerTestingOnly:true,independentRecovery:'OUTSTANDING',
    successorRestored:false,acceptSuccessorRisk:true,database:'87dbkhprjh30',branch:TARGET.branch,successorId:plan.successorId,
    successorStartedAt:plan.successorStartedAt,successorExpiresAt:plan.successorExpiresAt,
    ordinaryBackground:false,ordinaryDelivery:false,enabled:true,allowTestMail:true,authorizedAt:window.authorizedAt,
    expiresAt:window.expiresAt,releaseDigest:inlineDigest({run,window,placement:inlineDigest(authorityPlan)}),
    ownerPin:plan.ownerPin,adminAudience:plan.audience,appAudience:plan.appAudience,sha:plan.sha,
    versions:plan.versions,mailPins,mailboxProofDigest:plan.mailboxProofDigest};
  const admin={id:plan.versions.admin,tag:plan.sha};
  for(const [service,id] of Object.entries(plan.versions))
    checkWindow(policy,{id,tag:plan.sha},service,admin,time(policy.authorizedAt));
  return policy;
}

export async function publish(policy,verify,empty,object,clock=Date.now,ready=empty) {
  const bytes=inlineBytes(policy);
  const safe=()=>clock()+30000<time(policy.authorizedAt);
  guard(bytes.length<=8192 && safe() && await ready(),'occupied');
  await verify();
  guard(await ready() && safe(),'precondition');
  try {
    await object('PUT',bytes);
    guard(bytes.equals(await object('GET')) && clock()+15000<time(policy.authorizedAt),'readback');
    return {enabledFrom:policy.authorizedAt,expires:policy.expiresAt,policyDigest:hash(bytes),publicTraffic:false};
  } catch {
    let cleared=false;
    try {
      if (bytes.equals(await object('GET'))) {
        await object('DELETE');
        cleared=await empty();
      }
    } catch {}
    throw Error(cleared?'window_refenced':'window_uncertain');
  }
}

function authority(input,run) {
  const {window}=input;
  if(window.placementRunId===51686605707) {
    const context=correctedPacket(input,run);
    return {...context,corrected:true,approvalComment:opening(window,context.plan,run,Date.now())};
  }
  const {plan,projection}=packet(input,window.placementRunId);
  const history=reviewedSuccessor(projection,plan);
  guard(plan.successorStartedAt===history.replacement.started && plan.successorExpiresAt===history.replacement.expires
    && history.replacement.required===true && plan.successorId===history.replacement.id
    && plan.independentRecovery==='OUTSTANDING','checkpoint');
  return {window,plan,history,approvalComment:opening(window,plan,run,Date.now())};
}

async function open(env) {
  assertOwnerMainDispatch(env);
  const run=Number(env.GITHUB_RUN_ID);
  const {window,plan,history,approvalComment,corrected,reviewedAt}=authority(JSON.parse(env.OWNER_PACKET),run);
  guard(env.GITHUB_JOB==='open' && env.GITHUB_WORKFLOW_SHA===env.GITHUB_SHA && plan.sha===env.GITHUB_SHA
    && env.GITHUB_WORKFLOW_REF===env.GITHUB_REPOSITORY+'/'+workflow+'@refs/heads/main','source');
  const read=path=>githubRead(env,path);
  const path='/actions/runs/'+plan.releaseRunId;
  async function approved() {
    const [placement,reviews,current,main,gate]=await Promise.all([read(path),read(path+'/approvals'),read('/actions/runs/'+run),
      read('/git/ref/heads/main'),verifyProductionReviewGate({env,requireApproval:true,environmentId:18972418184,approvalComment})]);
    const source=corrected?plan.placement.sha:plan.sha;
    const digest=corrected?plan.placement.digest:inlineDigest(plan);
    verifyRun(placement,reviews,plan.releaseRunId,source,'production-release','Place fenced '+plan.releaseRunId+' '+digest);
    if(corrected) await correctedAudit(read,plan,reviewedAt,placement);
    guard(main.object.sha===plan.sha && current.id===run && current.path===workflow && current.head_sha===plan.sha
      && current.status==='in_progress' && current.run_attempt===1 && current.event==='workflow_dispatch'
      && current.actor.id===211295889 && current.triggering_actor.id===211295889 && current.repository.id===1010752912
      && Date.parse(placement.updated_at)<=Date.parse(current.created_at)
      && Date.parse(current.created_at)<=Date.now() && gate.existing_owner_review_gate_verified && gate.owner_approval_recorded,'source');
  }
  await approved();
  const observed=await observeOwnerMailboxProviders(env.CODEX_TEST_EMAIL,env.CODEX_TEST_SECONDARY_EMAIL);
  const api=cloudflare(env.CLOUDFLARE_API_TOKEN);
  const {runtime,commitment,ready}=corrected?await correctedRuntime(api,env,plan):{runtime:plan};
  const policy=policyFor(runtime,corrected?{...window,observed:plan.observed}:window,run,env,observed,commitment,plan);
  const empty=async()=>same(await api('window_objects',base+'?prefix='+key+'&per_page=2'),[]);
  const checkpoint=async()=>{
    const {branch,backup}=await readNewCoreCheckpoint(env.PLANETSCALE_API_TOKEN,plan.successorId);
    if(corrected) return correctedPrimary(api,env,history,branch,backup,plan);
    const current=await measure(env.LEDGER_DATABASE_URL,TARGET.branch,'lythaus_migrations',true);
    verifySuccessor({...history,decisionRead:{acl:plan.currentAcl}},branch,backup,current,Date.now(),time(policy.expiresAt));
  };
  const verify=async()=>{
    await checkpoint();
    await database(env.ADMIN_DATABASE_URL);
    await verifyOwnerEdge(api,runtime,window,env,corrected?plan.pagesSha:plan.sha);
    await approved();
    await checkpoint();
  };
  const object=async(method,body)=>{
    const response=await fetch('https://api.cloudflare.com/client/v4'+base+'/'+key,{
      method,body,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(6000),
      headers:{authorization:'Bearer '+env.CLOUDFLARE_API_TOKEN,'content-type':'application/octet-stream'}});
    guard(response.ok,'storage');
    if(method==='GET') return Buffer.from(await response.arrayBuffer());
    guard((await response.json()).success===true,'storage');
  };
  console.log(JSON.stringify(await publish(policy,verify,empty,object,Date.now,ready)));
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  try {
    if(process.argv[2]==='--comment')
      console.log(authority(JSON.parse(readFileSync(process.argv[3])),Number(process.argv[4])).approvalComment);
    else if(process.argv[2]==='--open') await open(process.env);
    else guard(false,'mode');
  } catch(error) {
    const code=/^(?:window|owner_review|native|inline_review|fenced|restricted_readback)_[a-z0-9_]+$/.test(error.message)
      ?error.message:'verification';
    console.error('Owner window unconfirmed. Check the admission object immediately. Do not retry. '+code);
    process.exitCode=1;
  }
}
