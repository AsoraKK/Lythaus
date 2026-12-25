import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {isDeepStrictEqual as same} from 'node:util';
import {inlineDigest,reviewInline} from './new-core-inline-review.mjs';
import {checkManifest} from './new-core-release-guard.mjs';
import {pins} from './new-core-candidates.mjs';
import {checkWritten} from './new-core-corrective-placement.mjs';
import {closedParent,readClosedBytes,boundary} from './new-core-forward-stage.mjs';
import {matchingEvent,restartHistory,priorObservation} from './new-core-primary-restart.mjs';
import {auditRows,historyForPlacement,reviewedSuccessor,verifyCheckpointIdentity,verifyRun} from './new-core-owner-review.mjs';
import {measureWrittenPrimary} from '../recovery/native-integrity.mjs';

const receipt=name=>JSON.parse(readFileSync('infrastructure/cloudflare/new-core-forward-'+name+'.json'));
const stage=receipt('placement'),parent=receipt('parent');
const {workers,accountId}=checkManifest();
const guard=(ok,reason)=>{if(!ok) throw Error('window_'+reason);};
const placement={
  run:51686605707,sha:'2be8a9d399e3889d8e4f82cfeb2703db96224d9f',
  digest:'dd9727eaab79c84225a6ea50a9e0b513a7f54e233b9dba28c820576745f83b25',
  deployments:[
    '02bfe452-a954-4b49-a746-d714fbe573f1',
    '46e82767-faa1-47a5-a999-12b382f18686',
    'd63feecc-d768-43aa-8622-86af92f482fd',
    '52ba08fd-7350-4621-a615-e4faad6394b2'
  ],
  completed:'2026-12-24T23:47:28.000Z',
  restart:{runId:51613722956,boot:'2026-12-24T02:04:17.921Z',events:[{
    kind:'maintenance',reference:'d1ddc95db78f145e6026a90ff73c1c59fe564f6232dd8f4f8e3d49d89d75c717',
    start:'2026-12-24T02:00:00.000Z',end:'2026-12-24T02:06:06.203Z'
  }]}
};
const pages=['898be3c6-2153-444b-bacf-79a4e360183e','e84bbf85-cc12-4039-a5a2-21b7807be286'];
const observed={source:'dns_mx_observation',initial:'zoho',resend:'google',observedAt:'2026-12-23T07:58:59.912Z'};

export function correctedTarget() {
  guard(inlineDigest(stage)==='61f30e0b3177614110a8f06cdd1f50ffa5e3400813b717c6abea4916cc7366e6'
    && inlineDigest({parent,workers})==='a36c7b7093b85e28c72b50e8ecfb498249f8abdce570fa8467f419d6bf0ab430','receipts');
  const services=Object.entries(workers).map(([logical,bindings],i)=>({
    logical,physical:pins[i].name,version:stage.candidates[i].id,deploymentId:placement.deployments[i],
    weight:100,active:true,databases:Object.entries(bindings).sort()
  }));
  return {placement,placementDigest:inlineDigest(services),pages,pagesSha:parent.sha,observed,
    expiredPolicyDigest:parent.expiredPolicySha256,receiptDigest:inlineDigest(stage),
    versions:Object.fromEntries(['public','admin','jobs','coordinator'].map((name,i)=>[name,services[i].version])),workers,
    candidates:stage.candidates,executableSha:stage.executableSha,restrictedStageRunId:stage.restrictedStageRunId,
    stageAuditDigest:stage.stageAuditDigest,accessServiceDigest:stage.accessServiceDigest,
    accessRotationRunId:50716769874,mailboxProofDigest:stage.mailboxProofDigest,
    credentialDigest:'1f743c119bcec856a75889a5a881f0b969f1d66b38bf51de4d822032812d7350',
    routeDigest:inlineDigest({parent,workers})};
}

export function correctedPlan(decision,window) {
  const target=correctedTarget();
  const {sha,approvedAt,scheduledCheckpoint,auditRunId,auditArtifactId,auditDigest,
    recoveryDecisionDigest,acceptSuccessorRisk}=decision;
  const ids=[placement.run,target.restrictedStageRunId,target.accessRotationRunId,auditRunId,placement.restart.runId];
  guard(ids.every(id=>Number.isSafeInteger(id)&&id>0) && new Set(ids).size===ids.length
    && Number.isSafeInteger(auditArtifactId) && auditArtifactId>0 && window.placementRunId===placement.run
    && window.placementDigest===target.placementDigest && same(window.pages,pages) && same(window.observed,observed)
    && Date.parse(scheduledCheckpoint.started)>Date.parse(placement.completed),'corrected_target');
  const capacityDigest=inlineDigest({capacity:stage.capacity,snapshotDigest:priorObservation.digest,
    transactionSlots:3,ordinaryBackground:false,checkpoint:scheduledCheckpoint.id,placement:target.placementDigest});
  return {...target,sha,action:'OPEN_OWNER_ONLY',application:true,ownerTestingOnly:true,publicTraffic:false,
    independentRecovery:'OUTSTANDING',exclusiveChangeWindow:true,additionalCostUSD:0,successorRestored:false,
    acceptSuccessorRisk,approvedAt,expiresAt:window.expiresAt,scheduledCheckpoint,successorId:scheduledCheckpoint.id,
    successorStartedAt:scheduledCheckpoint.started,successorExpiresAt:scheduledCheckpoint.expires,
    recoveryDecisionDigest,capacityDigest,auditRunId,auditArtifactId,auditDigest,releaseRunId:placement.run,window};
}

export function correctedPacket({decision,window,projection,files},run) {
  const plan={...correctedPlan(decision,window),reviewDigest:inlineDigest(files.review)};
  guard(run!==placement.restart.runId,'run');
  const history=reviewedSuccessor(historyForPlacement(projection),plan);
  guard(reviewInline(files,plan).openBlockers===0 && Date.parse(files.review.reviewedAt)>=Date.parse(plan.scheduledCheckpoint.completed),'opening_review');
  return {plan,history,window,reviewedAt:files.review.reviewedAt};
}

export async function correctedRuntime(api,env,plan) {
  const bytes=await readClosedBytes(env);
  const expired=closedParent(bytes,env);
  const org=await api('issuer','/accounts/'+accountId+'/access/organizations');
  const sha=stage.executableSha;
  const ownerPin=createHash('sha256').update('lythaus:owner-panel:v1:'+sha+':'+env.LYTHAUS_NEW_CORE_OWNER_EMAIL.toLowerCase()).digest('hex');
  const runtime={...plan,sha,ownerPin,team:org.auth_domain,audience:expired.adminAudience,appAudience:expired.appAudience};
  return {runtime,commitment:stage.challengeCommitment,ready:async()=>bytes.equals(await readClosedBytes(env))};
}

export async function correctedAudit(read,plan,reviewedAt,placementRun) {
  const path='/actions/runs/'+plan.auditRunId;
  const [run,reviews,artifact]=await Promise.all([read(path),read(path+'/approvals'),read('/actions/artifacts/'+plan.auditArtifactId)]);
  verifyRun(run,reviews,plan.auditRunId,plan.sha,'planetscale-account-audit');
  guard(Date.parse(placementRun.updated_at)===Date.parse(placement.completed)
    && Date.parse(placementRun.updated_at)<Date.parse(plan.scheduledCheckpoint.started)
    && Date.parse(run.created_at)>Date.parse(plan.scheduledCheckpoint.completed)
    && Date.parse(run.updated_at)<=Date.parse(reviewedAt) && artifact.expired===false
    && artifact.workflow_run?.id===run.id && artifact.id===plan.auditArtifactId
    && artifact.name==='planetscale-account-audit-'+plan.sha && artifact.digest==='sha256:'+plan.auditDigest,'audit');
}

export async function correctedPrimary(api,env,history,branch,backup,plan) {
  verifyCheckpointIdentity(history,branch,backup);
  const event=matchingEvent(await restartHistory(env.PLANETSCALE_API_TOKEN),placement.restart.boot);
  guard(event && same(event.events,placement.restart.events),'restart');
  const expired=closedParent(await readClosedBytes(env),env);
  guard(await boundary(api,env,expired,Date.parse(plan.expiresAt))===stage.accessServiceDigest,'access');
  const changes=await auditRows(env,history.replacement.started,new Date().toISOString());
  guard(changes.every(r=>r.raw?.method==='GET'),'intervening_change');
  const marker=await measureWrittenPrimary(env.LEDGER_DATABASE_URL);
  checkWritten(marker,Date.now(),history.replacement,placement.restart);
}
