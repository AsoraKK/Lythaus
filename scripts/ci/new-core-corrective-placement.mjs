import {execFileSync} from 'node:child_process';
import {createHash,createHmac} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {isDeepStrictEqual as same} from 'node:util';
import {assertOwnerMainDispatch,verifyProductionReviewGate} from './lythaus-new-core-secret-preflight.mjs';
import {cloudflare,pins,verifyRestrictedSet} from './new-core-candidates.mjs';
import {boundary,readClosedBytes} from './new-core-forward-stage.mjs';
import {inlineDigest,reviewInline} from './new-core-inline-review.mjs';
import {bindingsFor,deployment} from './new-core-owner-placement.mjs';
import {auditRows,verifyCheckpointIdentity,verifyRun,verifyUploads} from './new-core-owner-review.mjs';
import {readNewCoreCheckpoint} from './new-core-recovery-reader.mjs';
import {checkManifest} from './new-core-release-guard.mjs';
import {githubRead} from './planetscale-native-restore-evidence.mjs';
import {database} from '../owner-check/run.mjs';
import {measureWrittenPrimary} from '../recovery/native-integrity.mjs';

const receipt=name=>JSON.parse(readFileSync('infrastructure/cloudflare/new-core-forward-'+name+'.json'));
const parent=receipt('parent'),stage=receipt('placement');
const {accountId,workers}=checkManifest();
const rotation={id:50716769874,sha:'6001852b9c8fcf1d6ace9e0ed9e48b9e1dce2169'};
const services=['public','admin','jobs','coordinator'];
const hash=s=>createHash('sha256').update(s).digest('hex');
const requireFact=(ok,code)=>{if(!ok) throw Error('fenced_correction_'+code);};
const readGit=(...args)=>execFileSync('git',args,{encoding:'utf8'}).trim();
const firstController='93008fc33b8dc8a22d768c7ad31a7d4df5b32166';
const renewalFiles=[
  'docs/runbooks/new-core-release-guard.md',
  'scripts/ci/new-core-corrective-placement.mjs',
  'scripts/tests/one-cutover-recovery-corrective.test.mjs'
];

export function verifyLineage(sha,parents,changes) {
  requireFact(parents===sha+' '+firstController && same(changes.sort(),renewalFiles),'lineage');
}

const instant=s=>typeof s==='string' && Number.isFinite(Date.parse(s)) && new Date(s).toISOString()===s;
const positive=n=>Number.isSafeInteger(n) && n>0;

export function correctionPlan(sha,approvedAt,checks,decision) {
  const {snapshotAt,snapshotDigest,executableSha,candidates,restrictedStageRunId,
    stageAuditDigest,accessServiceDigest,challengeCommitment,mailboxProofDigest,capacity}=stage;
  requireFact(decision && same(Object.keys(decision).sort(),
    ['auditArtifactId','auditDigest','auditRunId','checkpoint','expiresAt']),'decision');
  const {checkpoint,expiresAt,auditRunId,auditDigest,auditArtifactId}=decision;
  requireFact(checkpoint && same(Object.keys(checkpoint).sort(),Object.keys(stage.checkpoint).sort())
    && typeof checkpoint.id==='string' && /^[a-z0-9]{12}$/.test(checkpoint.id) && checkpoint.id!==stage.checkpoint.id
    && checkpoint.source==='xwkb9quljkzd' && checkpoint.main==='main' && checkpoint.state==='success'
    && checkpoint.required===true && checkpoint.emergency===false && checkpoint.protected===false
    && checkpoint.deleted===null && [checkpoint.bytes,checkpoint.logicalBytes,checkpoint.volume].every(positive)
    && [checkpoint.started,checkpoint.completed,checkpoint.expires,approvedAt,expiresAt].every(instant),'checkpoint');
  requireFact(positive(auditRunId) && positive(auditArtifactId) && auditRunId!==stage.auditRunId
    && auditArtifactId!==stage.auditArtifactId && typeof auditDigest==='string'
    && /^[a-f0-9]{64}$/.test(auditDigest) && auditDigest!==stage.auditDigest,'fresh_audit');
  const end=Date.parse(expiresAt),start=Date.parse(approvedAt);
  requireFact(Date.parse(snapshotAt)<Date.parse(stage.expiresAt) && Date.parse(stage.expiresAt)<Date.parse(checkpoint.started)
    && Date.parse(checkpoint.started)<=Date.parse(checkpoint.completed)
    && Date.parse(checkpoint.completed)<start && start+120000<end && end<Date.parse(checkpoint.expires)
    && end<=Date.parse(checkpoint.started)+8*3600000 && end-start<=270*60000,'interval');
  requireFact(/^[a-f0-9]{40}$/.test(sha) && checks.length===5 && checks.every(id=>typeof id==='string' && /^[1-9]\d+$/.test(id))
    && new Set([...checks,String(restrictedStageRunId),String(auditRunId)]).size===7,'checks');
  return {action:'CORRECTIVE_FENCED_PLACEMENT',application:true,sha,executableSha,checks,approvedAt,expiresAt,decision,
    ownerTestingOnly:true,publicTraffic:false,openIngress:false,authorizeWrites:false,enableBackground:false,
    migrationRequired:false,successorRestored:false,independentRecovery:'OUTSTANDING',exclusiveChangeWindow:true,
    successorId:checkpoint.id,restrictedStageRunId,auditRunId,auditDigest,candidates,stageAuditDigest,accessServiceDigest,
    versions:Object.fromEntries(services.map((name,i)=>[name,candidates[i].id])),
    receiptDigest:inlineDigest(stage),routeDigest:inlineDigest({parent,workers}),
    recoveryDecisionDigest:inlineDigest({checkpoint,snapshotAt,snapshotDigest,historicalNativeRun:50636675247,
      restored:false,approvedAt,expiresAt,placementOnly:true}),
    capacityDigest:inlineDigest({capacity,snapshotDigest,applicationTransactions:0}),
    credentialDigest:inlineDigest({rotation,challengeCommitment,mailboxProofDigest,accessServiceDigest})};
}

export function correctionApproval(plan,raw,runId) {
  requireFact(same(Object.keys(raw).sort(),['action','approvedAt','decision','files']) && raw.action===plan.action
    && same(raw.decision,plan.decision)
    && raw.approvedAt===plan.approvedAt && /^[1-9]\d+$/.test(runId) && Number.isSafeInteger(Number(runId))
    && ![...plan.checks,String(plan.restrictedStageRunId),String(plan.auditRunId)].includes(runId),'input');
  const signed={...plan,reviewDigest:inlineDigest(raw.files.review),releaseRunId:Number(runId)};
  requireFact(reviewInline(raw.files,signed).openBlockers===0,'hold');
  return {signed,comment:'Place fenced '+runId+' '+inlineDigest(signed)};
}

export function checkWritten(marker,now,checkpoint) {
  const {branch,snapshotAt,inventorySha256,tables,sequences,facts}=marker;
  const {maximum,reserved,clients,lock_waiters,prepared}=facts.pressure;
  const pressure={maximum,reserved,clients,lock_waiters,prepared};
  const projection=JSON.parse(JSON.stringify({inventorySha256,tables,sequences,facts:{...facts,pressure}}));
  requireFact(branch==='xwkb9quljkzd' && Date.parse(snapshotAt)>Date.parse(checkpoint.completed)
    && Date.parse(snapshotAt)<=now && now-Date.parse(snapshotAt)<120000 && same(pressure,stage.capacity)
    && inlineDigest(projection)===stage.snapshotDigest,'written_primary');
}

export function checkChanges(rows,placed,stageEnd,start) {
  const writes=rows.filter(r=>r.raw?.method!=='GET');
  const uploads=writes.filter(r=>r.resource?.type==='workers.versions');
  verifyUploads(uploads,stage.stageAuditDigest);
  requireFact(uploads.every(r=>Date.parse(r.action.time)<=stageEnd),'upload_time');
  const expected=new Set(placed.map(id=>pins[stage.candidates.findIndex(c=>c.id===id)].name));
  for(const row of writes.filter(r=>!uploads.includes(r))) {
    const name=row.resource?.id;
    requireFact(expected.delete(name) && row.raw?.method==='POST' && row.resource.type==='scripts.deployments'
      && row.action?.type==='create' && row.action.result==='success' && Date.parse(row.action.time)>=start
      && row.raw.uri?.endsWith('/accounts/'+accountId+'/workers/scripts/'+name+'/deployments'),'history');
  }
}

async function qualify(env,plan,raw,comment) {
  const read=path=>githubRead(env,path);
  const gate=await verifyProductionReviewGate({env,environmentId:18972418184,requireApproval:true,approvalComment:comment});
  requireFact(gate.existing_owner_review_gate_verified && gate.owner_approval_recorded,'approval');
  const verified=async(id,sha,flow,expected)=>{
    const path='/actions/runs/'+id;
    const run=await read(path);
    verifyRun(run,await read(path+'/approvals'),id,sha,flow,expected);
    return run;
  };
  const {executableSha,restrictedStageRunId,auditRunId,auditDigest,checks}=plan;
  const staged=await verified(restrictedStageRunId,executableSha,'new-core-forward-stage',
    'Stage code only '+restrictedStageRunId+' '+executableSha);
  const {checkpoint,auditArtifactId}=plan.decision;
  const audit=await verified(auditRunId,plan.sha,'planetscale-account-audit');
  const artifact=await read('/actions/artifacts/'+auditArtifactId);
  requireFact(artifact.id===auditArtifactId && artifact.workflow_run?.id===auditRunId && artifact.expired===false
    && artifact.digest==='sha256:'+auditDigest && artifact.name==='planetscale-account-audit-'+plan.sha
    && Date.parse(audit.created_at)>Date.parse(checkpoint.completed)
    && Date.parse(audit.updated_at)<=Date.parse(raw.files.review.reviewedAt)
    && Date.parse(staged.updated_at)<Date.parse(checkpoint.started),'audit');
  const ci=await read('/actions/runs/'+checks[0]);
  requireFact(ci.head_sha===plan.sha && ci.conclusion==='success' && ci.head_branch==='main'
    && Date.parse(ci.updated_at)<=Date.parse(raw.files.review.reviewedAt),'ci');
  await verified(rotation.id,rotation.sha,'cloudflare-rotate-lythaus-access-credentials',
    'Replace Access secret '+rotation.id+' '+rotation.sha);
  requireFact(env.CF_ACCESS_CLIENT_SECRET?.length>=32 && hash(createHmac('sha256',env.CF_ACCESS_CLIENT_SECRET)
    .update('lythaus:access-install:v1:'+rotation.sha+':'+rotation.id).digest('hex'))===stage.challengeCommitment,'credential');
  return staged;
}

export async function verifyDeployments(api,placed,observed) {
  const statuses=[];
  let count=0;
  for(const [i,logical] of Object.keys(workers).entries()) {
    const p=pins[i],candidate=stage.candidates[i],prior=parent.candidates[i];
    const active=placed.includes(candidate.id);
    const version=active?candidate.id:prior.id;
    const deploymentId=await deployment(api,p,version,false);
    requireFact((active?observed.get(version):prior.deployment)===deploymentId,'deployment_changed');
    const record=await api('immutable','/accounts/'+accountId+'/workers/scripts/'+p.name+'/versions/'+version);
    const bindings=bindingsFor(logical,record,version);
    if(active) count+=bindings.length;
    statuses.push({worker:p.name,version,deploymentId,bindings,active,weight:100});
  }
  return {services:statuses,count,activationAuthorized:false};
}

export async function placeCorrection({env,raw,verifyCompiled,transition,post,record}) {
  assertOwnerMainDispatch(env);
  requireFact(env.GITHUB_WORKFLOW_SHA===env.GITHUB_SHA && env.GITHUB_WORKFLOW_REF===
    env.GITHUB_REPOSITORY+'/.github/workflows/production-release.yml@refs/heads/main','workflow');
  const checks=[env.CI_RUN_ID,env.CODEQL_RUN_ID,env.DEPENDENCY_REVIEW_RUN_ID,env.SECRET_SCAN_RUN_ID,
    env.HISTORICAL_RECONCILIATION_RUN_ID];
  const plan=correctionPlan(env.GITHUB_SHA,raw.approvedAt,checks,raw.decision);
  const {checkpoint}=plan.decision;
  verifyLineage(plan.sha,readGit('rev-list','--parents','-1','HEAD'),
    readGit('diff','--no-renames','--name-only',firstController,'HEAD').split('\n'));
  const {signed,comment}=correctionApproval(plan,raw,env.GITHUB_RUN_ID);
  verifyCompiled(plan,JSON.parse(readFileSync('node_modules/.restricted-candidates.json')));
  const staged=await qualify(env,plan,raw,comment);
  const api=cloudflare(env.CLOUDFLARE_API_TOKEN);
  const observed=new Map();
  const ownerPin=sha=>hash('lythaus:owner-panel:v1:'+sha+':'+env.LYTHAUS_NEW_CORE_OWNER_EMAIL.toLowerCase());
  const inspect=async placed=>{
    await verifyRestrictedSet(api,{...parent,application:true,ownerPin:ownerPin(parent.sha)});
    await verifyRestrictedSet(api,{...plan,sha:plan.executableSha,ownerPin:ownerPin(plan.executableSha)});
    return verifyDeployments(api,placed,observed);
  };
  const refresh=async()=>{
    const {branch,backup}=await readNewCoreCheckpoint(env.PLANETSCALE_API_TOKEN,checkpoint.id);
    verifyCheckpointIdentity({replacement:checkpoint,restoredId:'a38bt7i7cryq'},branch,backup);
    await database(env.ADMIN_DATABASE_URL);
    const marker=await measureWrittenPrimary(env.LEDGER_DATABASE_URL);
    const policy=JSON.parse(await readClosedBytes(env));
    requireFact(policy.ownerPin===ownerPin(parent.sha) && Date.parse(policy.expiresAt)<Date.parse(stage.snapshotAt)
      && same(policy.versions,parent.versions) && policy.publicTraffic===false && policy.ordinaryBackground===false
      && policy.ordinaryDelivery===false && policy.ownerTestingOnly===true,'policy');
    requireFact(await boundary(api,env,policy,Date.parse(plan.expiresAt))===stage.accessServiceDigest,'access');
    const rows=await auditRows(env,staged.created_at,new Date().toISOString());
    checkChanges(rows,[...observed.keys()],Date.parse(staged.updated_at),Date.parse(plan.approvedAt));
    requireFact((await githubRead(env,'/git/ref/heads/main')).object.sha===plan.sha,'main');
    await verifyDeployments(api,[...observed.keys()],observed);
    await readClosedBytes(env);
    checkWritten(marker,Date.now(),checkpoint);
    record({snapshotAt:marker.snapshotAt,verifiedDigest:stage.snapshotDigest,checkpoint:checkpoint.id,
      successorRestored:false,placed:observed.size});
  };
  const place=async(path,body)=>{
    const id=await post(path,body);
    observed.set(body.versions[0].version_id,id);
    return id;
  };
  const result=await transition(signed,inspect,refresh,place,record,parent.candidates.map(c=>({version:c.id})));
  record({...result,scope:plan.action,planDigest:inlineDigest(signed),publicTraffic:false,authorizeWrites:false});
}
