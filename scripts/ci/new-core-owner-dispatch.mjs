import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {isDeepStrictEqual as same} from 'node:util';
import {checkInputs} from './new-core-release-guard.mjs';
import {cloudflare,pins} from './new-core-candidates.mjs';
import {historyForPlacement,reviewOnly,verifySuccessor,reviewedSuccessor,originalEvidence} from './new-core-owner-review.mjs';
import {readPlacement} from './new-core-owner-placement.mjs';
import {assertOwnerMainDispatch} from './lythaus-new-core-secret-preflight.mjs';
import {githubRead} from './planetscale-native-restore-evidence.mjs';
import {readNewCoreCheckpoint} from './new-core-recovery-reader.mjs';
import {inlineDigest,reviewInline} from './new-core-inline-review.mjs';
import {measure} from '../recovery/native-integrity.mjs';

const guard=(value,stage)=>{if(!value) throw Error('fenced_'+stage);};
const services=['public','admin','jobs','coordinator'];
const {accountId,workers,activationAuthorized}=checkInputs();
const paths=pins.slice(0,4).map(p=>'/accounts/'+accountId+'/workers/scripts/'+p.name+'/deployments');

export function packet({plan,files,projection},id) {
  const run=Number(id);
  guard(Number.isSafeInteger(run) && run>0 && !Object.hasOwn(plan,'releaseRunId')
    && !activationAuthorized && plan.action==='FENCED_PLACEMENT_ONLY' && plan.openIngress===false
    && plan.ownerTestingOnly===true && plan.publicTraffic===false && plan.application===true
    && plan.enableBackground===false && plan.authorizeWrites===false && same(plan.workers,workers)
    && same(Object.keys(plan.versions).sort(),[...services].sort()) && plan.exclusiveChangeWindow===true,'scope');
  historyForPlacement(projection);
  guard(reviewInline(files,plan).openBlockers===0,'hold');
  return {plan:{...plan,releaseRunId:run},review:files.review,files,projection};
}

export function verifyCompiled(plan,mapping) {
  guard(same(Object.keys(mapping).sort(),Object.keys(workers).sort()),'source');
  for (const [i,name] of Object.keys(workers).entries()) {
    const candidate=plan.candidates[i];
    guard(candidate.workerId===pins[i].id && candidate.id===plan.versions[services[i]]
      && candidate.module===createHash('sha256').update(Buffer.from(mapping[name],'base64')).digest('hex'),'source');
  }
}

export async function transition(plan,inspect,refresh,post,record,parents=pins) {
  const placed=[];
  const valid=()=>Date.now()>=Date.parse(plan.approvedAt) && Date.now()+120000<Date.parse(plan.expiresAt);
  guard(valid(),'time');
  let last=await inspect(placed);
  guard(last.count===0,'initial');
  for (const index of [2,3,0,1]) {
    const id=plan.versions[services[index]];
    guard(plan.candidates[index].id===id && plan.candidates[index].workerId===pins[index].id
      && last.services[index].version===parents[index].version && !last.services[index].active,'prior');
    await refresh();
    guard(valid(),'time');
    record({worker:pins[index].name,requested:id,verified:false});
    const deploymentId=await post(paths[index],{strategy:'percentage',versions:[{version_id:id,percentage:100}],
      annotations:{'workers/message':'Fenced New-Core '+plan.releaseRunId}});
    placed.push(id);
    last=await inspect([...placed]);
    const active=last.services[index];
    guard(active.active && active.version===id && active.deploymentId===deploymentId && active.weight===100,'placement');
    record({worker:pins[index].name,id,deploymentId,verified:true});
  }
  await refresh();
  guard(valid() && last.count===6 && last.activationAuthorized===false,'final');
  return last;
}

async function execute(env) {
  assertOwnerMainDispatch(env);
  guard(env.GITHUB_JOB==='preflight' && env.PLACEMENT_MODE==='owner_testing_fenced'
    && env.CONFIRM_FENCED==='true' && env.RELEASE_SHA===env.GITHUB_SHA,'dispatch');
  const raw=JSON.parse(env.OWNER_PACKET);
  const post=deploymentWriter(env);
  const record=row=>console.log(JSON.stringify(row));
  if(raw.action==='CORRECTIVE_FENCED_PLACEMENT') {
    const {placeCorrection}=await import('./new-core-corrective-placement.mjs');
    return placeCorrection({env,raw,verifyCompiled,transition,post,record});
  }
  const input=packet(raw,env.GITHUB_RUN_ID);
  const {plan,projection}=input;
  guard(same(plan.checks,[env.CI_RUN_ID,env.CODEQL_RUN_ID,env.DEPENDENCY_REVIEW_RUN_ID,
    env.SECRET_SCAN_RUN_ID,env.HISTORICAL_RECONCILIATION_RUN_ID]),'checks');
  verifyCompiled(plan,JSON.parse(readFileSync('node_modules/.restricted-candidates.json')));
  const proof=await reviewOnly({...input,env});
  guard(proof.status==='REVIEW_ONLY' && proof.activationAuthorized===false && proof.candidates.length===4,'admission');
  const history={...reviewedSuccessor(projection,plan),decisionRead:proof.decisionRead};
  const api=cloudflare(env.CLOUDFLARE_API_TOKEN);
  const refresh=async()=>{
    const {branch,backup}=await readNewCoreCheckpoint(env.PLANETSCALE_API_TOKEN,plan.successorId);
    const marker=await measure(env.LEDGER_DATABASE_URL,'xwkb9quljkzd','lythaus_migrations',true);
    verifySuccessor(history,branch,backup,marker,Date.now(),Date.parse(plan.expiresAt));
    guard((await githubRead(env,'/git/ref/heads/main')).object.sha===plan.sha,'main');
  };
  const receipt=await transition(plan,placed=>readPlacement(api,plan,placed),refresh,post,record);
  record({...receipt,scope:'FENCED_PLACEMENT_ONLY',planDigest:inlineDigest(plan)});
}

export function deploymentWriter(env) {
  return async(path,body)=>{
    guard(paths.includes(path),'path');
    const result=await fetch('https://api.cloudflare.com/client/v4'+path,{
      method:'POST',redirect:'error',signal:AbortSignal.timeout(20000),
      headers:{authorization:'Bearer '+env.CLOUDFLARE_API_TOKEN,'content-type':'application/json'},body:JSON.stringify(body)});
    guard(result.ok,'response');
    const data=await result.json();
    guard(data.success===true && typeof data.result?.id==='string','id');
    return data.result.id;
  };
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  try {
    if(process.argv[2]==='--prepare') {
      const read=name=>JSON.parse(readFileSync(process.argv[3]+'/native-1220-'+name+'-50636675247.json'));
      const projection=historyForPlacement(originalEvidence(read('verified'),read('finite-retention')));
      const {plan,files}=JSON.parse(readFileSync(process.argv[4]));
      packet({plan,files,projection},1);
      console.log(JSON.stringify({plan,files,projection}));
    } else if(process.argv[2]==='--comment') {
      const {plan}=packet(JSON.parse(readFileSync(process.argv[3])),process.argv[4]);
      console.log('Place fenced '+plan.releaseRunId+' '+inlineDigest(plan));
    } else if(process.argv[2]==='--place') await execute(process.env);
    else guard(false,'mode');
  } catch (error) {
    const reason=/^(fenced|owner_review|inline_review|restricted_readback|native)_[a-z0-9_]+$/.test(error.message)
      ?error.message:'provider_or_evidence';
    console.error('Placement stopped. Preserve the fence and reconcile immutable versions before any change. '+reason);
    process.exitCode=1;
  }
}
