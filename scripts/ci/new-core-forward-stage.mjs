import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual as same } from 'node:util';
import { authorizeForwardStage } from './new-core-candidate-run.mjs';
import { cloudflare, pins, upload, verifyRestrictedSet, stagedSettings } from './new-core-candidates.mjs';
import { bindingsFor, deployment } from './new-core-owner-placement.mjs';
import { ownerRoutes } from './new-core-owner-edge.mjs';
import { verifyCanonicalAccess, verifyInactiveWorkflows, verifyPausedQueues } from './new-core-owner-review.mjs';
import { checkRestrictedModule, restrictedServices } from './new-core-restricted-build.mjs';
import { assertClean, checkManifest, physicalWorker } from './new-core-release-guard.mjs';
import { accessEvidence, TARGET } from './lythaus-new-core-isolation-review.mjs';
import { measureWrittenPrimary } from '../recovery/native-integrity.mjs';
import { database } from '../owner-check/run.mjs';
import { checkOrigin, pools } from '../probes/new-core-private/control.mjs';
import { destination, verifyProviderPrimary } from './new-core-managed-production-roles.mjs';
import { planetScaleServiceTokenAuthorizationHeader } from '../planetscale/service-token-auth.mjs';
import { requireCheck as check, Refusal } from '../owner-check/provider.mjs';

const account='/accounts/'+TARGET.account, zone='/zones/'+TARGET.zone;
const parent=JSON.parse(readFileSync('infrastructure/cloudflare/new-core-forward-parent.json','utf8'));
const manifest=checkManifest();
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const appId='edd1c92d-bb85-4cd3-b31b-5971a7b12d13';
const policyPath=account+'/r2/buckets/lythaus-audit-archive-dev/objects/restricted-application%2Fcurrent.json';

function identity(sha,env) {
  const pin=(key,value)=>hash('lythaus:'+key+':v1:'+sha+':'+value.toLowerCase());
  return {ownerPin:pin('owner-panel',env.LYTHAUS_NEW_CORE_OWNER_EMAIL),
    mailPins:[env.CODEX_TEST_EMAIL,env.CODEX_TEST_SECONDARY_EMAIL].map(address=>pin('owner-mail',address))};
}

export function closedParent(bytes,env,now=Date.now(),expected=parent) {
  check(bytes.length<=8192 && hash(bytes)===expected.expiredPolicySha256,'authority_changed');
  const policy=JSON.parse(bytes);
  const previous=identity(expected.sha,env);
  check(policy.scope==='owner_only_new_core' && policy.ownerTestingOnly===true && policy.publicTraffic===false
    && policy.ordinaryDelivery===false && policy.ordinaryBackground===false && Date.parse(policy.expiresAt)<=now
    && policy.database===manifest.databaseId && policy.branch===manifest.branchId && policy.sha===expected.sha
    && same(policy.versions,expected.versions) && policy.ownerPin===previous.ownerPin
    && same(policy.mailPins,previous.mailPins),'parent_scope');
  return policy;
}

export async function readClosedBytes(env) {
  const response=await fetch('https://api.cloudflare.com/client/v4'+policyPath,{
    headers:{authorization:'Bearer '+env.CLOUDFLARE_API_TOKEN},redirect:'error',cache:'no-store',
    signal:AbortSignal.timeout(6000)});
  check(response.ok,'authority_read');
  const bytes=Buffer.from(await response.arrayBuffer());
  check(bytes.length<=8192 && hash(bytes)===parent.expiredPolicySha256,'authority_changed');
  return bytes;
}

async function closed(env) {
  return closedParent(await readClosedBytes(env),env);
}

export function inheritVersion(i,v,pin,code,sha,runId,owner) {
  const p=pins[i],logical=Object.keys(manifest.workers)[i];
  check(physicalWorker(logical)===p.name && p.id===pin.workerId && pin.id===v.id
    && same(v.urls,[]) && stagedSettings(v)===pin.settings,'parent_settings');
  bindingsFor(logical,{id:v.id,resources:{bindings:v.bindings}},v.id);
  const js=Buffer.from(code,'base64').toString('utf8');
  assertClean(js);
  checkRestrictedModule(i,js);
  const bindings=v.bindings.map(b=>{
    if (b.type!=='secret_text') return b;
    check(same(b,{type:'secret_text',name:b.name}),'secret_shape');
    if (i===1 && b.name==='OWNER_PIN' && owner!==null) return {...b,text:JSON.stringify(owner)};
    return {type:'inherit',name:b.name,version_id:v.id};
  });
  const {main_module,compatibility_date,compatibility_flags}=v;
  const payload={bindings,main_module,compatibility_date,compatibility_flags,
    annotations:{'workers/tag':sha,'workers/message':'New-Core restricted '+runId},
    modules:[{name:main_module,content_type:'application/javascript+module',content_base64:code}]};
  return {p,payload,expected:v.bindings};
}

export async function boundary(api,env,policy,until=Date.now()+900000) {
  const [routes,domains,rules,queues,cron,apps,policies]=await Promise.all([
    api('routes',zone+'/workers/routes'),api('domains',account+'/workers/domains?zone_name=lythaus.co&per_page=100'),
    api('rules',zone+'/rulesets/phases/http_request_firewall_custom/entrypoint'),
    api('queues',account+'/queues?per_page=100'),api('cron',account+'/workers/scripts/'+pins[2].name+'/schedules'),
    api('apps',account+'/access/apps?page=1&per_page=100'),api('human',account+'/access/apps/'+appId+'/policies?page=1&per_page=100'),
  ]);
  ownerRoutes(routes,domains,rules.rules[0]);
  verifyPausedQueues(queues);
  check(same(cron.schedules,[]),'cron');
  await verifyInactiveWorkflows(api);
  const owner=env.LYTHAUS_NEW_CORE_OWNER_EMAIL;
  const access=accessEvidence(apps,policies,owner,'app.lythaus.co');
  const admin=await verifyCanonicalAccess(api,owner,env.CF_ACCESS_CLIENT_ID,until);
  check(access.intendedOwnerVerified && access.applicationId===appId && apps.find(a=>a.id===appId)?.aud===policy.appAudience
    && admin.audiences.split(',')[0]===policy.adminAudience,'access_drift');
  for(const role of ['RUNTIME','JOBS','PRIVACY','ADMIN','COORDINATOR'])
    checkOrigin(role,await api('pool',account+'/hyperdrive/configs/'+pools[role]));
  return admin.serviceDigest;
}

async function active(api,env) {
  await authorizeForwardStage(env);
  const policy=await closed(env);
  await boundary(api,env,policy);
  for(const [i,c] of parent.candidates.entries())
    check(await deployment(api,pins[i],c.id,false)===c.deployment,'deployment_changed');
  return policy;
}

async function stage(env) {
  const api=cloudflare(env.CLOUDFLARE_API_TOKEN);
  const policy=await active(api,env);
  const records=[];
  await verifyRestrictedSet(async(key,path)=>{
    const v=await api(key,path);
    records.push(v);
    return v;
  },{...parent,application:true,ownerPin:policy.ownerPin});
  const {observeOwnerMailboxProviders}=await import('../../apps/lythaus-auth-acceptance-coordinator/src/mailbox-provider.ts');
  const observed=await observeOwnerMailboxProviders(env.CODEX_TEST_EMAIL,env.CODEX_TEST_SECONDARY_EMAIL);
  const sha=env.GITHUB_SHA, run=env.GITHUB_RUN_ID;
  const {ownerPin,mailPins}=identity(sha,env);
  const mailboxProofDigest=hash(JSON.stringify({sha,run,observed,mailPins})+'\n');
  const owner={ownerPin,appAudience:policy.appAudience,mailboxProofDigest,mailPins};
  const modules=JSON.parse(readFileSync('node_modules/.restricted-candidates.json','utf8'));
  const items=Object.keys(manifest.workers).map((logical,i)=>
    inheritVersion(i,records[i],parent.candidates[i],modules[logical],sha,run,owner));
  const candidates=[];
  const versions={};
  await upload(api,items,()=>active(api,env),row=>{
    console.log(JSON.stringify(row));
    if(row.status==='VERIFIED_UNDEPLOYED') {
      const i=candidates.length;
      check(row.settings===parent.candidates[i].settings && !records.some(v=>v.id===row.id),'settings_changed');
      versions[restrictedServices[i]]=row.id;
      candidates.push(row);
    }
  });
  const receipt={sha,restrictedStageRunId:Number(run),observed,mailboxProofDigest,versions,candidates};
  await verifyRestrictedSet(api,{...receipt,application:true,ownerPin});
  await active(api,env);
  console.log(JSON.stringify({...receipt,deployed:false,activationAuthorized:false}));
}

async function main(env,mode) {
  await authorizeForwardStage(env);
  if(mode==='review') return;
  if(mode==='inventory') {
    await verifyProviderPrimary(destination,planetScaleServiceTokenAuthorizationHeader(env.PLANETSCALE_API_TOKEN),fetch);
    await database(env.ADMIN_DATABASE_URL);
    const snapshot=await measureWrittenPrimary(env.LEDGER_DATABASE_URL);
    if(env.INVENTORY_ONLY==='true') {
      const {restartSample,restartHistory,restartDecision}=await import('./new-core-primary-restart.mjs');
      const first=restartSample(snapshot,Date.now());
      console.log(JSON.stringify({first,restoreVerified:false,activationAuthorized:false}));
      const history=await restartHistory(env.PLANETSCALE_API_TOKEN);
      console.log(JSON.stringify({history}));
      const second=restartSample(await measureWrittenPrimary(env.LEDGER_DATABASE_URL),Date.now(),first.snapshotAt);
      const restart=restartDecision(first,second,history,Number(env.GITHUB_RUN_ID));
      console.log(JSON.stringify({second,restart,activationAuthorized:false}));
      check(restart,'restart_unreconciled');
      return;
    }
    console.log(JSON.stringify({snapshot,restoreVerified:false,activationAuthorized:false}));
    return;
  }
  check(mode==='stage' && env.INVENTORY_ONLY==='false','mode');
  await stage(env);
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  try {await main(process.env,process.argv[2]);}
  catch(error) {
    const code=error instanceof Refusal || /^native_[a-z_]+$/.test(error?.message)?error.message:'verification_unavailable';
    console.error('Forward stage stopped '+code+(/^[0-9A-Z]{5}$/.test(error?.code)?' SQLSTATE '+error.code:''));
    process.exitCode=1;
  }
}
