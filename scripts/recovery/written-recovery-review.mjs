// Local, read-only evidence collection. This module has no create, grant,
// delete, mail, deployment or release path. A local witness needs human review.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual as same } from 'node:util';
import { githubRead } from '../ci/planetscale-native-restore-evidence.mjs';
import { githubArtifactDownloader } from '../ci/planetscale-native-restore-cleanup-artifact-transport.mjs';
import { inspectTokenPolicy, verifyLookupPolicy, verifyZeroGrants } from '../ci/new-core-recovery-authority.mjs';
import { readSingleArtifact } from '../ci/one-cutover-recovery-inputs.mjs';
import { lineageObservation, pins, primaryObservation } from '../ci/one-cutover-recovery-native.mjs';
import { budgetEnvelope, planDestinationRecovery, providerReader } from '../ci/one-cutover-recovery-plan.mjs';
import { check, digest } from './native-integrity.mjs';
import { targetBodies } from './new-core-targets.mjs';
import { captureWrittenChild } from './written-child.mjs';
import { compareWrittenRestore } from './written-restore-comparison.mjs';

const minute = 60000;
const utc = ms => new Date(ms).toISOString();
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const db = '/organizations/lythaus/databases/lythaus-new-core/branches';
const owner = 211295889;
const repository = 1010752912;
const repo = 'AsoraKK/Lythaus';
const workflow = '.github/workflows/new-core-native-recovery.yml';
const stages = {ready:['before','checkpoint'], capture:['before','checkpoint','lineage'],
  verify:['before','checkpoint','lineage','cleanup','after']};

// The reviewed packet describes the initial unprotected checkpoint. Only
// protection and the two temporary metadata permissions may change at ready.
export function parsePacket(bytes, run) {
  const {plan, budget, cleanupOperator, custodySha256} = JSON.parse(bytes);
  const start = Date.parse(plan.windowStart);
  const p = pins({GITHUB_SHA:plan.controlSha, GITHUB_RUN_ID:run, PACKET:hash(bytes),
    BACKUP:plan.backup.id, BEGIN:plan.windowStart}, start);
  const at = Date.parse(plan.observedAt);
  check(plan.schema==='lythaus-new-core-restore-inventory-v1' && plan.mode==='native-only'
    && plan.operationAuthorized===false && plan.operator==='signed-in-read-only-cli'
    && plan.backup.protected===false && plan.credential.publicId==='rcthyk45r5cd'
    && plan.credential.accessEntryCount===0 && Date.parse(plan.credential.expiresAt)>p.end
    && same(plan.blockers,['backup_deletion_protection_off','restore_credential_zero_grants'])
    && Date.parse(plan.backup.completedAt)<=at && at<=start && at>=start-6*60*minute
    && /^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}$/.test(cleanupOperator) && typeof cleanupOperator==='string'
    && /^[a-f0-9]{64}$/.test(custodySha256) && !/^0+$/.test(custodySha256),'packet');
  const scope = digest({dbId:plan.target.dbId,branchId:plan.target.branchId,backupId:p.backup,
    controlSha:p.control,windowStart:plan.windowStart,targets:plan.targets,costs:plan.resources,retention:plan.retention});
  check(plan.scopeSha256===scope && same(plan.budget,budgetEnvelope(budget,plan.resources,scope,at,p.end)),'cost_scope');
  // Validate only the proposed shape at the reserved time. Actual protection
  // must be observed independently, both by Actions and through the provider.
  targetBodies({...plan,backup:{...plan.backup,protected:true}},start);
  return {p,plan,budget};
}

export function requireRun({p,phase,ref,run,approvals,now}) {
  const finished = phase==='verify';
  check(Object.hasOwn(stages,phase) && ref.ref==='refs/heads/main' && ref.object.sha===p.control
    && run.id===Number(p.run) && run.head_branch==='main' && run.head_sha===p.control
    && run.repository.id===repository && run.event==='workflow_dispatch' && run.path===workflow
    && run.actor.id===owner && run.triggering_actor.id===owner && run.run_attempt===1
    && run.display_title==='Native recovery of '+p.backup+' from '+utc(p.start)+' under '+p.packet
    && Date.parse(run.created_at)>=p.start-30*minute && Date.parse(run.created_at)<=now
    && (finished ? run.status==='completed' && run.conclusion==='success' && now<p.end
      : run.status==='in_progress' && run.conclusion===null && now>=p.start-15*minute
        && now<p.start+(phase==='ready'?15:60)*minute),'run');
  check(Array.isArray(approvals) && approvals.some(a=>a.user?.id===owner && a.state==='approved'
    && a.comment==='Approve native '+p.run+' '+p.packet && a.environments?.some(e=>e.id===18972418184)),'approval');
}

export async function collectArtifacts(p, phase, list, download) {
  const names=stages[phase], records={}, receipts=[];
  check(list.total_count===names.length && list.artifacts.length===names.length
    && new Set(list.artifacts.map(a=>a.id)).size===names.length,'artifact_count');
  for(const name of names) {
    const a=list.artifacts.find(item=>item.name==='native-'+name);
    check(a && a.expired===false && Number.isSafeInteger(a.id) && a.id>0 && a.workflow_run?.id===Number(p.run)
      && a.workflow_run.head_sha===p.control && a.workflow_run.repository_id===repository,'artifact');
    const bytes=await download({artifactId:String(a.id),runId:p.run});
    check(a.digest==='sha256:'+hash(bytes),'artifact_digest');
    const record=JSON.parse(readSingleArtifact(bytes,name+'.json'));
    check(Object.keys(p).every(key=>record[key]===p[key]),'artifact_binding');
    records[name]=record;
    receipts.push({name:a.name,id:a.id,digest:a.digest});
  }
  return {records,receipts};
}

export function reviewObservations({p,plan},phase,records,now,restored) {
  const {before,checkpoint,lineage,cleanup,after}=records;
  const b=plan.backup;
  check(same(before,primaryObservation(p,'before',before.marker,Date.parse(before.observedAt)))
    && Date.parse(before.observedAt)<=now && Date.parse(before.marker.snapshotAt)>Date.parse(b.completedAt)
    && Date.parse(checkpoint.observed)>=p.start-15*minute && Date.parse(checkpoint.observed)<=now
    && Date.parse(checkpoint.observed)<p.start+15*minute
    && same(checkpoint.facts,{operation:'LOOKUP_VERIFIED',databaseId:plan.target.dbId,branchId:plan.target.branchId,
      backupId:p.backup,tokenId:plan.credential.publicId,branchProtected:true,backupProtected:true,
      freshThroughWindow:true,backupStartedAt:b.startedAt,backupCompletedAt:b.completedAt,
      windowEnd:utc(p.end),restoreAuthorized:false}),'observed_checkpoint');
  if(phase==='ready') return;
  check(same(lineage,lineageObservation(p,lineage.checkpoint,lineage.target,Date.parse(lineage.observed)))
    && lineage.started===b.startedAt && lineage.completed===b.completedAt
    && Date.parse(lineage.created)>=Math.max(Date.parse(checkpoint.observed),Date.parse(before.observedAt))
    && Date.parse(lineage.observed)<=now,'observed_lineage');
  if(phase==='capture') return;
  check(phase==='verify' && Object.keys(p).every(key=>restored[key]===p[key])
    && /^[a-z0-9]{12}$/.test(restored.roleId) && Date.parse(restored.marker.snapshotAt)>=Date.parse(lineage.observed)
    && cleanup.childId===lineage.childId && Date.parse(cleanup.observed)>Date.parse(restored.observedAt)
    && Date.parse(cleanup.expiresAt)>p.end && Date.parse(cleanup.expiresAt)>now
    && Date.parse(cleanup.expiresAt)<=Date.parse(cleanup.observed)+2881*minute
    && Date.parse(after.marker.snapshotAt)>=Date.parse(cleanup.observed)
    && same(after,primaryObservation(p,'after',after.marker,Date.parse(after.observedAt)))
    && Date.parse(after.observedAt)<=now && now<p.end,'observed_cleanup');
  return compareWrittenRestore({plan:p,backup:lineage.checkpoint,child:lineage.target,before,after,restored});
}

function providerPolicy(get) {
  return path=>{
    const [route,query]=path.slice(1).split('?');
    return get(route,Object.fromEntries(new URLSearchParams(query)));
  };
}

export async function preflight(bytes, get, now) {
  const {plan,budget,cleanupOperator,custodySha256}=JSON.parse(bytes);
  check(typeof cleanupOperator==='string' && /^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}$/.test(cleanupOperator)
    && /^[a-f0-9]{64}$/.test(custodySha256) && !/^0+$/.test(custodySha256)
    && Date.parse(plan.observedAt)<=now && now<Date.parse(plan.windowStart)
    && plan.budget.status==='WITHIN_PROPOSED_CEILING' && Date.parse(plan.credential.expiresAt)>Date.parse(plan.windowEnd)
    && same(plan.blockers,['backup_deletion_protection_off','restore_credential_zero_grants']),'initial_inventory');
  await verifyZeroGrants(providerPolicy(get),plan.windowEnd);
  const fresh=await planDestinationRecovery({get,operator:true,backupId:plan.backup.id,controlSha:plan.controlSha,
    windowStart:plan.windowStart,nativeOnly:true,budget,now});
  check(same(fresh,{...plan,observedAt:utc(now)}),'initial_drift');
  return {packetSha256:hash(bytes),control:plan.controlSha,auditOnly:true,operationAuthorized:false,releaseAuthorized:false};
}

export async function readback({p,plan,budget},phase,records,get,now) {
  const end=utc(p.end);
  const policy=providerPolicy(get);
  if(phase==='verify') await verifyZeroGrants(policy,end);
  else await inspectTokenPolicy(policy,end);
  if(phase==='ready') {
    const refreshed=async (path,query)=>{
      const row=await get(path,query);
      if(path==='organizations/lythaus/service-tokens/'+plan.credential.publicId) {
        verifyLookupPolicy(row,await get(path+'/grants',{page:'1',per_page:'100'}));
      }
      return row;
    };
    const fresh=await planDestinationRecovery({get:refreshed,operator:true,backupId:p.backup,controlSha:p.control,
      windowStart:plan.windowStart,nativeOnly:true,now});
    const retention=plan.retention.map(row=>row.id===p.backup?{...row,protected:true}:row);
    check(same(fresh.blockers,['restore_credential_effective_authority_requires_review','all_in_spend_unbounded_or_over_ceiling'])
      && fresh.branchDeletionProtected && same(fresh.backup,{...plan.backup,protected:true})
      && same(fresh.retention,retention) && same(fresh.resources,plan.resources) && same(fresh.targets,plan.targets)
      && fresh.credential.expiresAt===plan.credential.expiresAt && fresh.credential.accessEntryCount>0
      && same(plan.budget,budgetEnvelope(budget,fresh.resources,plan.scopeSha256,now,p.end)),'plan_drift');
    return;
  }
  const main=await policy(db+'/main');
  const b=await policy(db+'/main/backups/'+p.backup);
  const list=await policy(db+'?page=1&per_page=100');
  const count=phase==='verify'?1:2;
  check(main.id===plan.target.branchId && main.name==='main' && main.deletion_protected===true
    && main.production===true && main.ready===true && main.state==='ready' && main.deleted_at===null
    && b.id===p.backup && b.database_branch?.id===main.id && b.state==='success' && b.deleted_at===null
    && b.started_at===plan.backup.startedAt && b.completed_at===plan.backup.completedAt
    && list.next_page===null && list.current_page===1 && list.total_count===count && list.data.length===count
    && list.data.some(r=>r.id===main.id && r.name==='main'),'provider_scope');
  if(phase==='verify') {
    check(b.protected===false && utc(Date.parse(b.expires_at))===records.cleanup.expiresAt
      && Array.isArray(b.restored_branches) && b.restored_branches.length<=1
      && b.restored_branches.every(r=>r.id===records.lineage.childId && r.name===p.name
        && Date.parse(r.deleted_at)>=Date.parse(records.lineage.observed)
        && Date.parse(r.deleted_at)<=Date.parse(records.cleanup.observed)),'provider_cleanup');
    return;
  }
  const child=await policy(db+'/'+p.name);
  check(list.data.some(r=>r.id===child.id && r.name===p.name)
    && same(records.lineage,lineageObservation(p,b,child,Date.parse(records.lineage.observed))),'provider_lineage');
  return policy;
}

export function witness(p,records,receipts,ready,copy) {
  const at=Date.parse(ready.observedAt);
  check(Object.keys(p).every(key=>ready[key]===p[key]) && ready.operationAuthorized===false
    && same(ready.receipts,receipts.slice(0,2)) && at>=Date.parse(records.before.observedAt)
    && at>=Date.parse(records.checkpoint.observed) && at<=Date.parse(records.lineage.created),'ready_witness');
  if(copy) check(same(copy.receipts,receipts.slice(0,3)) && copy.readySha256===digest(ready),'child_witness');
}

function privatePath(path,existing) {
  const dir=dirname(path), parent=lstatSync(dir);
  check(isAbsolute(path) && resolve(path)===path && realpathSync(dir)===dir
    && !path.startsWith(realpathSync('.')+sep) && parent.isDirectory()
    && parent.uid===process.getuid() && (parent.mode&0o077)===0,'private_directory');
  if(existing) {
    const f=lstatSync(path);
    check(f.isFile() && f.uid===process.getuid() && f.nlink===1 && f.size<=65536 && (f.mode&0o077)===0,'private_file');
  }
  return path;
}

const local=(cmd,...args)=>execFileSync(cmd,args,{encoding:'utf8',stdio:['ignore','pipe','ignore'],timeout:15000}).trim();
async function main([phase,run,packetPath,measurementPath,proof,roleId,...extra]) {
  check(!process.env.GITHUB_ACTIONS && !process.env.PLANETSCALE_SERVICE_TOKEN && !process.env.PLANETSCALE_SERVICE_TOKEN_ID
    && !local('git','status','--porcelain'),'local_only');
  if(phase==='preflight') {
    check(packetPath===undefined,'arguments');
    const result=await preflight(readFileSync(privatePath(run,true)),providerReader('pscale'),Date.now());
    check(result.control===local('git','rev-parse','HEAD'),'checkout');
    return result;
  }
  check(Object.hasOwn(stages,phase) && extra.length===0 && measurementPath
    && (phase==='ready'?proof===undefined:/^[a-f0-9]{64}$/.test(proof))
    && (phase==='capture'?!process.stdin.isTTY && /^[a-z0-9]{12}$/.test(roleId):roleId===undefined),'arguments');
  const review=parsePacket(readFileSync(privatePath(packetPath,true)),run), {p}=review;
  const readyPath=privatePath(measurementPath+'.ready',phase!=='ready');
  privatePath(measurementPath,phase==='verify');
  check(local('git','rev-parse','HEAD')===p.control,'checkout');
  const env={GITHUB_REPOSITORY:repo,GH_TOKEN:local('gh','auth','token','--hostname','github.com')};
  const root='/actions/runs/'+p.run;
  const [ref,dispatch,approvals,list]=await Promise.all(['/git/ref/heads/main',root,root+'/approvals',root+'/artifacts?per_page=100']
    .map(path=>githubRead(env,path)));
  requireRun({p,phase,ref,run:dispatch,approvals,now:Date.now()});
  const {records,receipts}=await collectArtifacts(p,phase,list,githubArtifactDownloader(env));
  const localCopy=phase==='verify'?readFileSync(measurementPath):null;
  const copy=localCopy && JSON.parse(localCopy);
  if(phase!=='ready') {
    const readyBytes=readFileSync(readyPath);
    check(hash(localCopy??readyBytes)===proof,'custody');
    witness(p,records,receipts,JSON.parse(readyBytes),copy);
  }
  const result=reviewObservations(review,phase,records,Date.now(),copy);
  const get=providerReader('pscale');
  const policy=await readback(review,phase,records,get,Date.now());
  const base={...p,receipts,auditOnly:true,releaseAuthorized:false};
  if(phase==='ready') {
    const now=Date.now();
    check(now<p.start+15*minute,'creation_deadline');
    const bytes=JSON.stringify({...base,observedAt:utc(now),operationAuthorized:false});
    writeFileSync(readyPath,bytes,{flag:'wx',mode:0o600});
    return {...base,readySha256:hash(bytes),operationAuthorized:false};
  }
  if(phase==='capture') {
    const {checkpoint:backup,target:child}=records.lineage;
    const sample=await captureWrittenChild({plan:p,backup,child,roleId,readRole:policy,
      connectionString:readFileSync(0,'utf8').trim()});
    await inspectTokenPolicy(policy,utc(p.end));
    check(Date.now()<p.start+60*minute,'capture_deadline');
    const bytes=JSON.stringify({...base,readySha256:proof,...sample});
    writeFileSync(measurementPath,bytes,{flag:'wx',mode:0o600});
    return {...base,childSha256:hash(bytes)};
  }
  const now=Date.now();
  check(now<p.end,'cleanup_deadline');
  const evidence={...base,...result,childId:records.lineage.childId,childSha256:proof,zeroGrantsObservedAt:utc(now),
    protectedFieldReadability:'UNVERIFIED',independentRestore:'UNVERIFIED',humanReview:'REQUIRED'};
  return {...evidence,evidenceSha256:digest(evidence)};
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  try {console.log(JSON.stringify(await main(process.argv.slice(2))));}
  catch(error) {
    const code=/^native_[a-z0-9_]+$/.test(error?.message)?error.message:'native_review_unavailable';
    console.error(JSON.stringify({code,releaseAuthorized:false}));
    process.exitCode=1;
  }
}
