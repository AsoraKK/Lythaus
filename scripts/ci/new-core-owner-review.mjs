import { isDeepStrictEqual as same } from 'node:util';
import { createHash,createHmac } from 'node:crypto';
import { compare, digest, measure } from '../recovery/native-integrity.mjs';
import { database } from '../owner-check/run.mjs';
import { githubRead } from './planetscale-native-restore-evidence.mjs';
import { readNewCoreCheckpoint } from './new-core-recovery-reader.mjs';
import { cloudflare, preflight, reconcileStaged, verifyRestrictedSet, pins } from './new-core-candidates.mjs';
import { checkManifest } from './new-core-release-guard.mjs';
import { assertOwnerMainDispatch, verifyProductionReviewGate } from './lythaus-new-core-secret-preflight.mjs';
import { MAX_OWNER_RECOVERY_EXCEPTION_MS } from './owner-recovery-exception.mjs';
import { reviewedPacket } from './new-core-review-evidence.mjs';
import { reviewInline,inlineDigest } from './new-core-inline-review.mjs';
import { accessEvidence } from './lythaus-new-core-isolation-review.mjs';
import { rereviewOperation } from './new-core-admin-actions.mjs';

const control='26cbc53f985a2d76a2d73099419a8ee1c5578350';
const original='dcff1081799a5534cdbea9e46b462e4cad5dd3b5c60e5bae64fdeb03060037d4';
const cleanup='d701223bf13c8b87bcf5f24a4e79ba331607a6c15c01d86dadd311d169519ca9';
const packet=reviewedPacket;
const main='xwkb9quljkzd';
const hour=3600000;
const stageRun=50651111480;
const stageSha='399b2eec8327ddc0f2495d59990f8ab428c7db30';
const repairSha='6001852b9c8fcf1d6ace9e0ed9e48b9e1dce2169';
export function repairSource(operation,id,sha) {
  if(operation==='decision' && id===50715734761) return repairSha;
  if(operation==='access' && id===50716769874) return repairSha;
  return sha;
}
const owner=211295889;
export const principalDigest='38933cd823d8cb5294608b11e346d356b8d746d044caebcc4dd13fb3d8cbed1a';
const hash=x=>typeof x==='string' && /^[a-f0-9]{64}$/.test(x) && !/^0+$/.test(x);
const check=(ok,code)=>{if(!ok) throw Error('owner_review_'+code);};
function time(x) {
  if(typeof x!=='string') return NaN;
  const n=Date.parse(x);
  const canonical=x.length===20?x.replace(/Z$/,'.000Z'):x;
  return Number.isFinite(n) && new Date(n).toISOString()===canonical?n:NaN;
}

export function originalEvidence(evidence,retention) {
  check(digest(evidence)===original && digest(retention)===cleanup,'archived_evidence');
  const {before,after,lineage,cleanup:removal}=evidence.readback.out;
  const child=evidence.readback.child;
  const {readVerified}=evidence.receipt.find(x=>x.readVerified);
  const protectedCopy=evidence.receipt.find(x=>x.checkpoint).checkpoint;
  check(evidence.run===50636675247 && evidence.control===control && evidence.integrityMatched
    && protectedCopy.protected && protectedCopy.id===evidence.checkpoint.id
    && child.branch===lineage.lineage.childId && child.branch===removal.cleanup.childId
    && time(readVerified.verifiedAt)-time(readVerified.initiated)<=hour
    && time(readVerified.verifiedAt)-time(evidence.checkpoint.startedAt)<=8*hour
    && time(removal.cleanup.observed)-time(readVerified.initiated)<=2*hour,'rehearsal');
  compare(before.before.marker,child,false);
  compare(after.after.marker,child,false);
  compare(before.before.marker,after.after.marker,true);
  check(retention.independent.verified===original && retention.independent.grants===0
    && retention.readback.apiNotFound && retention.readback.sameScheduled
    && retention.operation[1].requested===protectedCopy.id && retention.spendUSD.combinedReserve<=10,'cleanup');
  return {marker:after.after.marker,restoredId:protectedCopy.id,verifiedAt:readVerified.verifiedAt,
    replacement:retention.replacement[1].finiteVerified,run:evidence.run,approval:evidence.packetSha256};
}

const scheduled=Object.freeze({"id":"r1xiwtlstl6h","source":"xwkb9quljkzd","main":"main","started":"2026-12-20T20:00:07.979Z","completed":"2026-12-20T20:01:10.036Z","expires":"2026-12-22T20:00:07.485Z","bytes":9315593,"logicalBytes":51567208,"volume":27917287424,"state":"success","required":true,"protected":false,"emergency":false,"deleted":null});

export function reviewedSuccessor(history,plan) {
  const originalId=history.replacement.id;
  const useScheduled=plan.successorId===scheduled.id;
  const fresh=plan.scheduledCheckpoint;
  if (fresh!==undefined) {
    check(fresh && same(Object.keys(fresh).sort(),Object.keys(scheduled).sort())
      && typeof fresh.id==='string' && /^[a-z0-9]{12}$/.test(fresh.id) && fresh.id===plan.successorId
      && ![scheduled.id,originalId,history.restoredId].includes(fresh.id)
      && fresh.source===main && fresh.main==='main' && fresh.required===true && fresh.state==='success'
      && fresh.deleted===null && fresh.emergency===false && fresh.protected===false
      && fresh.volume===scheduled.volume && [fresh.bytes,fresh.logicalBytes].every(n=>Number.isSafeInteger(n)&&n>0)
      && time(fresh.started)>=time(scheduled.started)+8*hour && time(fresh.started)<=time(fresh.completed)
      && time(fresh.completed)<time(fresh.expires)
      && plan.successorStartedAt===fresh.started && plan.successorExpiresAt===fresh.expires
      && plan.additionalCostUSD===0,'scheduled_metadata');
  }
  check(originalId==='j7z5mg1ow3t9' && (fresh || useScheduled || plan.successorId===originalId)
    && plan.acceptSuccessorRisk===true && plan.successorRestored===false
    && plan.application===true && plan.ownerTestingOnly===true && plan.publicTraffic===false,'checkpoint_choice');
  const replacement=fresh??(useScheduled?scheduled:history.replacement);
  const decision={nativeRun:history.run,prior:fresh?scheduled.id:originalId,checkpoint:replacement,
    ...(fresh?{additionalCostUSD:0}:{}),
    database:'87dbkhprjh30',branch:main,unrestored:true,ownerOnly:true,
    authorizedAt:plan.approvedAt,expiresAt:plan.expiresAt};
  check(plan.recoveryDecisionDigest===inlineDigest(decision) && time(replacement.completed)<=time(plan.approvedAt)
    && time(plan.expiresAt)<time(replacement.expires) && time(plan.expiresAt)<=time(replacement.started)+8*hour
    && time(plan.expiresAt)<=time(history.verifiedAt)+MAX_OWNER_RECOVERY_EXCEPTION_MS,'checkpoint_decision');
  return {...history,replacement};
}

export function verifyCheckpointIdentity(history,branch,b) {
  check(branch?.id===main && branch.name==='main' && branch.kind==='postgresql' && branch.production===true
    && branch.state==='ready' && branch.ready===true && branch.deleted_at===null
    && branch.deletion_protected===true,'primary');
  const r=history.replacement;
  check(b?.id===r.id && b.id!==history.restoredId && b.database_branch?.id===main
    && b.database_branch.name==='main' && b.database_branch.deleted_at===null && b.state==='success'
    && b.deleted_at===null && b.required===(r.id===scheduled.id || r.required===true) && b.emergency===false && b.protected===false
    && b.size===r.bytes && b.uncompressed_size===r.logicalBytes && b.pvc_size===r.volume
    && b.started_at===r.started && b.completed_at===r.completed && b.expires_at===r.expires,'successor');
}

export function verifySuccessor(history,branch,b,marker,now,until) {
  verifyCheckpointIdentity(history,branch,b);
  const r=history.replacement;
  check(time(history.marker.snapshotAt)<time(r.started) && time(r.started)<=time(r.completed)
    && time(r.completed)<=time(marker.snapshotAt) && time(marker.snapshotAt)<=now
    && now<until && until<time(r.expires) && until<=time(r.started)+8*hour
    && until<=time(history.verifiedAt)+MAX_OWNER_RECOVERY_EXCEPTION_MS,'window');
  if(history.decisionRead) {
    check(hash(history.decisionRead.acl) && marker.facts.acl===history.decisionRead.acl
      && history.marker.facts.acl!==marker.facts.acl
      && marker.facts.beforeDecisionRead===history.marker.facts.acl,'unreviewed_permissions');
    compare({...history.marker,facts:{...history.marker.facts,acl:history.decisionRead.acl}},marker,true);
  } else compare(history.marker,marker,true);
  return {restoredId:history.restoredId,successorId:r.id,successorRestored:false,
    expiresAt:r.expires,migrationDigest:marker.facts.migrations,markerDigest:digest(marker)};
}

export function verifyRun(run,reviews,id,sha,flow,comment) {
  check(run?.repository?.id===1010752912 && run.head_sha===sha && run.id===id
    && run.head_branch==='main' && run.event==='workflow_dispatch' && run.run_attempt===1
    && run.path==='.github/workflows/'+flow+'.yml' && run.status==='completed' && run.conclusion==='success'
    && run.actor?.id===owner && run.triggering_actor?.id===owner,'run_identity');
  check(reviews?.length===1 && reviews[0].state==='approved' && reviews[0].user?.id===owner
    && reviews[0].environments?.some(e=>e.name==='production' && e.id===18972418184)
    && (comment===undefined || reviews[0].comment===comment),'run_approval');
}

export function verifyReview(plan,review,env,now) {
  const start=time(plan.approvedAt),end=time(plan.expiresAt);
  check(plan.scope==='owner_only_new_core' && plan.ownerTestingOnly===true && plan.publicTraffic===false
    && plan.migrationRequired===false && !('migrationRunId' in plan)
    && plan.independentRecovery==='OUTSTANDING' && plan.successorRestored===false,'scope');
  check(plan.sha===env.GITHUB_SHA && /^[a-f0-9]{40}$/.test(plan.sha) && env.GITHUB_RUN_ATTEMPT==='1'
    && String(plan.releaseRunId)===env.GITHUB_RUN_ID
    && [plan.auditRunId,plan.releaseRunId].every(x=>Number.isSafeInteger(x) && x>0)
    && new Set([plan.auditRunId,plan.releaseRunId,50636675247,stageRun]).size===4,'run_binding');
  check(start<=now && now<end && end-start<=MAX_OWNER_RECOVERY_EXCEPTION_MS,'expiry');
  check(plan.nativeDigest===original && plan.retentionDigest===cleanup && plan.reviewDigest===(plan.application===true?inlineDigest(review):digest(review))
    && review.kind==='AI_TECHNICAL' && review.packetSha256===packet && review.humanApproval===false
    && time(review.reviewedAt)>=time('2026-12-20T15:09:59Z') && time(review.reviewedAt)<=start
    && hash(review.findingsSha256) && hash(review.dispositionSha256) && review.openBlockers===0,'technical_review');
  check(plan.successorId && plan.acceptSuccessorRisk===true && hash(plan.ownerPin)
    && hash(plan.audience) && /^[a-z0-9-]+\.cloudflareaccess\.com$/.test(plan.team),'evidence');
  return end;
}

export function boundCandidates(latest,workers) {
  const expected=checkManifest().workers;
  check(same(workers,expected) && Object.keys(latest).length===4 && new Set(Object.values(latest)).size===4,'candidates');
  return pins.slice(0,4).map((p,i)=>{
    const logical=i===1?pins[4].name:p.name;
    check(/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(latest[p.id])
      && !pins.some(pin=>pin.version===latest[p.id]),'candidate_version');
    return {id:p.id,logical,version:latest[p.id],bindings:expected[logical]};
  });
}

export function verifyUploads(writes,expected) {
  check(writes.length===4 && writes.every(r=>r.raw?.method==='POST' && r.action?.type==='create'
    && r.action.result==='success' && r.resource?.type==='workers.versions')
    && same(writes.map(r=>r.resource.id).sort(),pins.slice(0,4).map(p=>p.id).sort())
    && new Set(writes.map(r=>r.id)).size===4
    && digest(writes.map(r=>[r.id,r.action.time,r.resource.id]).sort())===expected,'fence_history');
}

export function accountForRotation(writes,rotation) {
  const matches=writes.filter(r=>r.resource?.type==='service_tokens.rotate');
  check(matches.length===1,'rotation_count');
  const [row]=matches, at=Date.parse(row.action?.time);
  check(row.raw?.method==='POST' && row.action?.type==='create' && row.action?.result==='success'
    && typeof row.id==='string' && row.id.length>0 && typeof row.resource.id==='string'
    && createHash('sha256').update(row.resource.id).digest('hex')===principalDigest
    && row.raw.uri?.endsWith('/accounts/'+checkManifest().accountId+'/access/service_tokens/'+row.resource.id+'/rotate')
    && at>=rotation.start && at<=rotation.end && hash(rotation.digest)
    && digest([row.id,row.action.time,row.resource.id])===rotation.digest,'rotation_event');
  return writes.filter(r=>r!==row);
}

export function verifyFenceChanges(events,stage) {
  const writes=events.filter(r=>r.raw?.method!=='GET');
  const prior='71ea216654660588411f0115643350690edd9ec6de91da32c99f4fc8297621a2';
  if(!stage) return verifyUploads(writes,prior);
  const uploads=stage.rotation?accountForRotation(writes,stage.rotation):writes;
  const cutoff=Date.parse('2026-12-20T17:56:52.290Z');
  check(hash(stage.digest) && stage.start>cutoff && stage.end>=stage.start && uploads.length===8,'stage_time');
  verifyUploads(uploads.filter(r=>Date.parse(r.action?.time)<=cutoff),prior);
  verifyUploads(uploads.filter(r=>Date.parse(r.action?.time)>=stage.start && Date.parse(r.action?.time)<=stage.end),stage.digest);
}

export async function auditRows(env,since,until) {
  const endpoint='https://api.cloudflare.com/client/v4/accounts/'+checkManifest().accountId+'/logs/audit';
  const args=new URLSearchParams({since,before:until,limit:'1000'});
  const cursors=new Set(),rows=[];
  for(;;) {
    const response=await fetch(endpoint+'?'+args,{headers:{authorization:'Bearer '+env.CLOUDFLARE_API_TOKEN},
      method:'GET',redirect:'error',signal:AbortSignal.timeout(15000)});
    check(response.ok,'audit_read');
    const page=await response.json();
    check(page.success===true && Array.isArray(page.result) && page.result_info?.count===page.result.length,'audit_response');
    rows.push(...page.result);
    const cursor=page.result_info.cursor;
    if (!cursor) break;
    check(typeof cursor==='string' && !cursors.has(cursor) && cursors.size<50,'audit_cursor');
    cursors.add(cursor);
    args.set('cursor',cursor);
  }
  return rows;
}

async function auditChanges(env,until,stage) {
  verifyFenceChanges(await auditRows(env,'2026-12-20T14:15:47Z',until),stage);
}

export function verifyFenceSettings(rules,queues) {
  const block=rules.rules[0];
  check(block?.id==='9a433ad8fbc84b9697bad88c927b552f' && block.action==='block' && block.enabled===true
    && block.last_updated==='2026-12-18T07:31:55.654578Z'
    && createHash('sha256').update(block.expression).digest('hex')==='a68d130bbc26d7ee136a2ba40c7959fe6cfa127f97c57d61cb5370cc3a8933e1','firewall');
  verifyPausedQueues(queues);
}

export function verifyPausedQueues(queues) {
  const consumers=queues.filter(q=>q.queue_name.startsWith('lythaus-') && q.consumers.length>0);
  const actual=consumers.map(q=>[q.queue_name,q.modified_on,q.settings?.delivery_paused,q.consumers.length]).sort();
  check(same(actual,[
    ['lythaus-audit-dev','2026-12-18T07:31:35.216517Z',true,1],
    ['lythaus-email-lifecycle-dev','2026-12-18T07:31:37.492415Z',true,1],
    ['lythaus-feed-dev','2026-12-18T07:31:39.852709Z',true,1],
    ['lythaus-moderation-dev','2026-12-18T07:31:42.309819Z',true,1],
    ['lythaus-privacy-dev','2026-12-18T07:31:44.490208Z',true,1],
  ]),'consumers');
}

export async function verifyIngressAndWorkflows(api) {
  const root='/accounts/'+checkManifest().accountId;
  const zone='/zones/7bc572c8b7cd3c00be9c655176c29382';
  const [routes,domains]=await Promise.all([
    api('routes',zone+'/workers/routes'),
    api('domains',root+'/workers/domains?zone_name=lythaus.co&per_page=100'),
  ]);
  check(same(routes.map(r=>[r.pattern,r.script]).sort(),[
    ['admin.lythaus.co/api/admin/production-auth-acceptance/*',pins[3].name],
    ['admin.lythaus.co/api/admin/*',pins[4].name],
    ['admin-new-core-test.lythaus.co/*',pins[1].name],
  ].sort()),'routes');
  check(same(domains.map(d=>[d.hostname,d.service]).sort(),[
    ['admin-api.lythaus.co',pins[4].name],['api.lythaus.co',pins[0].name],
  ]),'domains');
  await verifyInactiveWorkflows(api);
}

export async function verifyInactiveWorkflows(api) {
  const root='/accounts/'+checkManifest().accountId;
  const flows=await api('workflows',root+'/workflows?per_page=100');
  const names=['account-delete','account-export','appeal-lifecycle','backup-validation','retention-cleanup']
    .map(n=>'lythaus-'+n+'-dev');
  check(same(flows.map(f=>f.name).sort(),names),'workflows');
  for (const name of names) {
    const instances=await api('instances',root+'/workflows/'+name+'/instances?per_page=100');
    check(instances.every(i=>['complete','terminated','errored'].includes(i.status)),'workflow_activity');
  }
}

export async function canonicalPrincipal(api,ownerEmail,clientId,until,now=Date.now()) {
  const root='/accounts/'+checkManifest().accountId+'/access';
  const apps=await api('canonical_apps',root+'/apps?page=1&per_page=100');
  const audiences=[];
  let tokenId;
  for (const [host,id] of [['admin','2d440b64-6cde-48d7-b3cb-132129ee036f'],['admin-api','fa6906cc-3daf-4beb-82b5-143e708eca0d']]) {
    const policies=await api('canonical_policies',root+'/apps/'+id+'/policies?page=1&per_page=100');
    const service=policies.find(p=>p.decision==='non_identity');
    const human=policies.filter(p=>p!==service);
    const boundary=accessEvidence(apps,human,ownerEmail,host+'.lythaus.co');
    check(boundary.intendedOwnerVerified && boundary.applicationId===id,'canonical_owner');
    const ref=service?.include?.[0]?.service_token?.token_id;
    check(typeof ref==='string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(ref)
      && same(service.include,[{service_token:{token_id:ref}}]) && service.enabled!==false
      && !(service.exclude?.length || service.require?.length)
      && Number.isInteger(service.precedence) && human.every(p=>(p.decision??p.action)==='allow'
        ? p.precedence<service.precedence : p.precedence>service.precedence)
      && (!tokenId || ref===tokenId),'canonical_service');
    tokenId=ref;
    audiences.push(apps.find(a=>a.id===id)?.aud);
  }
  check(audiences.every(hash) && new Set(audiences).size===2,'canonical_audiences');
  const token=await api('canonical_token',root+'/service_tokens/'+tokenId);
  const changed=Date.parse(token?.updated_at);
  check(token?.id===tokenId && token.enabled===true && typeof clientId==='string' && clientId.trim().length>0
    && token.client_id===clientId && typeof token.expires_at==='string' && Date.parse(token.expires_at)>until
    && typeof token.updated_at==='string' && changed<=now
    && now<until,'canonical_credential');
  return {token,tokenId,audiences,apps};
}

export async function verifyCanonicalAccess(api,ownerEmail,clientId,until,now=Date.now()) {
  const {token,tokenId,audiences}=await canonicalPrincipal(api,ownerEmail,clientId,until,now);
  check(Date.parse(token.updated_at)>=Date.parse('2026-12-18T00:00:00Z'),'canonical_credential');
  return {audiences:audiences.join(','),serviceDigest:digest([tokenId,token.updated_at,token.expires_at])};
}

export function historyForPlacement(history) {
  check(digest(history)==='92645cb3573d6dcf5f6f61cf2d5e0d307bd1e72f1e204d71a1e632845ba6e4ce','rehearsal_projection');
  return history;
}

export async function reviewOnly({plan,review,files,evidence,retention,projection,env}) {
  assertOwnerMainDispatch(env);
  const resultReview=reviewInline(files,plan);
  check(plan.application===true && same(resultReview.review,review) && resultReview.openBlockers===0,'reassessment');
  const history=reviewedSuccessor(projection?historyForPlacement(projection):originalEvidence(evidence,retention),plan);
  const end=verifyReview(plan,review,env,Date.now());
  check(plan.successorId===history.replacement.id && plan.successorStartedAt===history.replacement.started
    && time(history.replacement.completed)<=time(plan.approvedAt) && end<time(history.replacement.expires)
    && plan.successorExpiresAt===history.replacement.expires,'replacement_identity');
  const read=path=>githubRead(env,path);
  const verified=async(id,sha,flow,comment)=>{
    const path='/actions/runs/'+id;
    const run=await read(path);
    verifyRun(run,await read(path+'/approvals'),id,sha,flow,comment);
    return run;
  };
  const ref=await read('/git/ref/heads/main');
  check(ref.ref==='refs/heads/main' && ref.object.sha===plan.sha && env.GITHUB_WORKFLOW_SHA===plan.sha
    && env.GITHUB_WORKFLOW_REF===env.GITHUB_REPOSITORY+'/.github/workflows/production-release.yml@refs/heads/main','source');
  const gate=await verifyProductionReviewGate({env,environmentId:18972418184,requireApproval:true,
    approvalComment:(projection?'Place fenced ':'Review restricted ')+plan.releaseRunId+' '+inlineDigest(plan)});
  check(gate.existing_owner_review_gate_verified && gate.owner_approval_recorded,'review');
  await verified(history.run,control,'new-core-native-recovery','Approve native '+history.run+' '+history.approval);
  await verified(stageRun,stageSha,'new-core-private-stage');
  check(Number.isSafeInteger(plan.restrictedStageRunId) && plan.restrictedStageRunId>0
    && ![history.run,stageRun,plan.releaseRunId,plan.auditRunId].includes(plan.restrictedStageRunId),'restricted_run');
  const stage=await verified(plan.restrictedStageRunId,plan.sha,'new-core-private-stage');
  const decisionId=plan.decisionReadRunId;
  check(Number.isSafeInteger(decisionId) && decisionId>0 && hash(plan.currentAcl)
    && plan.decisionReadPacket===rereviewOperation.packet
    && ![history.run,stageRun,plan.releaseRunId,plan.auditRunId,plan.restrictedStageRunId,plan.accessRotationRunId].includes(decisionId),
    'decision_authority');
  const decisionSha=repairSource('decision',decisionId,plan.sha);
  const grant=await verified(decisionId,decisionSha,'new-core-admin-actions',rereviewOperation.statement(decisionSha,decisionId));
  check(time(grant.created_at)>time(history.verifiedAt) && time(grant.updated_at)<=time(stage.created_at),'decision_time');
  history.decisionRead={acl:plan.currentAcl,run:decisionId};
  const rotationId=plan.accessRotationRunId;
  check(Number.isSafeInteger(rotationId) && rotationId>0
    && ![history.run,stageRun,plan.releaseRunId,plan.auditRunId,plan.restrictedStageRunId].includes(rotationId)
    && hash(plan.accessRotationDigest),'rotation_authority');
  const rotationSha=repairSource('access',rotationId,plan.sha);
  const rotated=await verified(rotationId,rotationSha,'cloudflare-rotate-lythaus-access-credentials',
    'Replace Access secret '+rotationId+' '+rotationSha);
  const rotation={digest:plan.accessRotationDigest,start:time(rotated.created_at),end:time(rotated.updated_at)};
  check(rotation.start>time(history.verifiedAt) && rotation.end<=time(plan.approvedAt),'rotation_age');
  check(typeof env.CF_ACCESS_CLIENT_SECRET==='string' && env.CF_ACCESS_CLIENT_SECRET.length>=32
    && plan.accessInstallationChallenge===createHmac('sha256',env.CF_ACCESS_CLIENT_SECRET)
      .update('lythaus:access-install:v1:'+rotationSha+':'+rotationId).digest('hex'),'rotation_installation');
  check(time(stage.updated_at)<=time(plan.approvedAt),'restricted_age');
  const audit=await verified(plan.auditRunId,plan.sha,'planetscale-account-audit');
  check(time(audit.updated_at)>=time(history.replacement.completed) && time(audit.updated_at)<=time(plan.approvedAt),'audit_age');
  const api=cloudflare(env.CLOUDFLARE_API_TOKEN);
  const predecessors=boundCandidates(await reconcileStaged(api),plan.workers);
  check(digest(predecessors)===plan.predecessorDigest,'stage_binding');
  const latest=await verifyRestrictedSet(api,plan);
  const candidates=boundCandidates(latest,plan.workers);
  const fence=async()=>{
    const boundary=await preflight(api,env.LYTHAUS_NEW_CORE_OWNER_EMAIL,latest,true);
    const rules=await api('rule','/zones/7bc572c8b7cd3c00be9c655176c29382/rulesets/phases/http_request_firewall_custom/entrypoint');
    const queues=await api('queues','/accounts/'+checkManifest().accountId+'/queues?per_page=100');
    verifyFenceSettings(rules,queues);
    await verifyIngressAndWorkflows(api);
    const canonical=await verifyCanonicalAccess(api,env.LYTHAUS_NEW_CORE_OWNER_EMAIL,env.CF_ACCESS_CLIENT_ID,end);
    check(canonical.audiences===boundary.ACCESS_AUDIENCES && canonical.serviceDigest===plan.accessServiceDigest,
      'canonical_binding');
    return boundary;
  };
  const access=await fence();
  const ownerPin=createHash('sha256').update('lythaus:owner-panel:v1:'+plan.sha+':'+env.LYTHAUS_NEW_CORE_OWNER_EMAIL.toLowerCase()).digest('hex');
  check(ownerPin===plan.ownerPin && access.ACCESS_TEAM_DOMAIN===plan.team
    && access.ACCESS_AUDIENCES.split(',')[0]===plan.audience
    && access.OWNER_APPLICATION_AUDIENCE===plan.appAudience && hash(plan.mailboxProofDigest),'access');
  const checkpoint=()=>readNewCoreCheckpoint(env.PLANETSCALE_API_TOKEN,plan.successorId);
  const first=await checkpoint();
  await database(env.ADMIN_DATABASE_URL);
  const marker=await measure(env.LEDGER_DATABASE_URL,main,'lythaus_migrations',true);
  verifySuccessor(history,first.branch,first.backup,marker,Date.now(),end);
  check(same(access,await fence()) && (await read('/git/ref/heads/main')).object.sha===plan.sha,'drift');
  const {branch,backup}=await checkpoint();
  await database(env.ADMIN_DATABASE_URL);
  const finalMarker=await measure(env.LEDGER_DATABASE_URL,main,'lythaus_migrations',true);
  const auditThrough=new Date().toISOString();
  await auditChanges(env,auditThrough,{digest:plan.stageAuditDigest,start:time(stage.created_at),end:time(stage.updated_at),rotation});
  const result=verifyFinalMeasurement(history,branch,backup,marker,finalMarker,Date.now(),end);
  return {...result,predecessors,candidates,decisionRead:history.decisionRead,status:'REVIEW_ONLY',activationAuthorized:false,
    independentRecovery:'OUTSTANDING',rotationVerified:false,fenceCheckedThrough:auditThrough};
}

export function verifyFinalMeasurement(history,branch,backup,first,last,now,until) {
  check(time(first.snapshotAt)<time(last.snapshotAt),'fresh_marker');
  compare(first,last,true);
  return verifySuccessor(history,branch,backup,last,now,until);
}
