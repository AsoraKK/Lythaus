import { createHash,createHmac } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual as same } from 'node:util';
import { cloudflare } from './new-core-candidates.mjs';
import { canonicalPrincipal, principalDigest, verifyFenceSettings, verifyIngressAndWorkflows } from './new-core-owner-review.mjs';
import { githubRead } from './planetscale-native-restore-evidence.mjs';
import { verifyProductionReviewGate } from './lythaus-new-core-secret-preflight.mjs';
import { checkManifest } from './new-core-release-guard.mjs';

const root='/accounts/'+checkManifest().accountId;
const scope=root+'/access';
const workflow='.github/workflows/cloudflare-rotate-lythaus-access-credentials.yml';
const sha=x=>createHash('sha256').update(x).digest('hex');
const check=x=>{if(!x) throw Error('handoff_rejected');};
export const keyDigest='86a46766b70e4fe9fecdcb9b93f9de0f2f1b2a840715398e015250851b10115e';
const sealProgram=`import base64,sys
from nacl.public import PublicKey, SealedBox
b=sys.stdin.buffer.read()
sealed=SealedBox(PublicKey(b[:32])).encrypt(b[32:])
sys.stdout.buffer.write(base64.b64encode(sealed))`;

export function seal(key,value,python='/usr/bin/python3') {
  const bytes=Buffer.from(value);
  const r=spawnSync(python,['-I','-c',sealProgram],{env:{},windowsHide:true,timeout:8000,
    input:Buffer.concat([Buffer.from(key,'base64'),bytes]),maxBuffer:2048});
  check(!r.error && r.status===0 && !r.stderr.length);
  const output=r.stdout.toString('ascii');
  check(Buffer.from(output,'base64').length===bytes.length+48);
  return output;
}

export function recipient(input) {
  check(typeof input==='string' && sha(input)===keyDigest);
  const [key_id,key]=input.split(':');
  check(key_id && Buffer.from(key,'base64').length===32);
  return {key_id,key};
}

export async function consumers(read,apps,token) {
  const get=path=>read('access_scope',scope+path+'?page=1&per_page=100');
  const refs=value=>[token.id,token.client_id].some(v=>JSON.stringify(value).includes(v));
  const related=(await get('/policies')).filter(refs);
  check(same(related.map(p=>p.id).sort(),['24697f74-8f21-4d76-a1dd-bc49455e1cd7','4e0100ba-4c51-476f-aaa3-5d34af7685ad'])
    && related.every(p=>p.app_count===0) && !(await get('/groups')).some(refs));
  const affected=[];
  for(const app of apps) {
    check(/^[0-9a-f-]{36}$/.test(app.id));
    const policies=await get('/apps/'+app.id+'/policies');
    check(!related.some(p=>JSON.stringify([app,policies]).includes(p.id)));
    const users=policies.filter(refs);
    if(!users.length) {check(!refs(app));continue;}
    check(users.length===1 && users[0].decision==='non_identity'
      && same(users[0].include,[{service_token:{token_id:token.id}}]) && !refs(app.scim_config??{}));
    affected.push(app.id);
  }
  check(same(affected.sort(),['2d440b64-6cde-48d7-b3cb-132129ee036f','fa6906cc-3daf-4beb-82b5-143e708eca0d']));
}

export async function approved(env,read=path=>githubRead(env,path),gate=verifyProductionReviewGate) {
  const id=Number(env.GITHUB_RUN_ID);
  check(env.GITHUB_JOB==='owner_handoff' && env.GITHUB_WORKFLOW_SHA===env.GITHUB_SHA
    && env.GITHUB_WORKFLOW_REF===env.GITHUB_REPOSITORY+'/'+workflow+'@refs/heads/main'
    && Number.isSafeInteger(id) && id>0);
  const [main,run,approval]=await Promise.all([read('/git/ref/heads/main'),read('/actions/runs/'+id),
    gate({env,environmentId:18972418184,requireApproval:true,approvalComment:'Replace Access secret '+id+' '+env.GITHUB_SHA})]);
  const age=Date.now()-Date.parse(run.created_at);
  check(main.object.sha===env.GITHUB_SHA && run.id===id && run.head_sha===env.GITHUB_SHA
    && run.head_branch==='main' && run.event==='workflow_dispatch' && run.path===workflow
    && run.status==='in_progress' && run.run_attempt===1 && run.repository.id===1010752912
    && run.actor.id===211295889 && run.triggering_actor.id===211295889 && age>=0 && age<1740000
    && approval.existing_owner_review_gate_verified && approval.owner_approval_recorded);
}

export function predecessor(t) {
  check(sha(t.id)===principalDigest && t.client_secret_version===20 && t.enabled===true
    && t.updated_at==='2026-08-23T20:20:42Z' && t.expires_at==='2028-01-24T16:10:01Z');
}

export function replacement(before,t,start,now) {
  check(t.id===before.id && t.client_id===before.client_id && t.client_secret_version===21
    && t.enabled===true && t.expires_at===before.expires_at
    && Date.parse(t.updated_at)>=start-3000 && Date.parse(t.updated_at)<=now+3000
    && Date.parse(t.previous_client_secret_expires_at)>=start-3000 && Date.parse(t.previous_client_secret_expires_at)<=now);
}

async function run(env) {
  const {key_id,key}=recipient(env.REPOSITORY_SEAL_KEY);
  const protect=value=>seal(key,value,'.access-crypto/bin/python');
  protect('local-availability-check');
  check(env.CF_ACCESS_CLIENT_SECRET?.length>=32);
  await approved(env);
  const read=cloudflare(env.CLOUDFLARE_API_TOKEN);
  const inspect=()=>canonicalPrincipal(read,env.LYTHAUS_NEW_CORE_OWNER_EMAIL,env.CF_ACCESS_CLIENT_ID,Date.now()+3600000);
  const first=await inspect();
  predecessor(first.token);
  await consumers(read,first.apps,first.token);
  await verifyIngressAndWorkflows(read);
  const rule=await read('edge','/zones/7bc572c8b7cd3c00be9c655176c29382/rulesets/phases/http_request_firewall_custom/entrypoint');
  verifyFenceSettings(rule,await read('queues',root+'/queues?per_page=100'));
  const endpoint=scope+'/service_tokens/'+first.tokenId;
  await approved(env);
  predecessor((await inspect()).token);
  const started=Date.now();
  const response=await fetch('https://api.cloudflare.com/client/v4'+endpoint+'/rotate',{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),
    headers:{authorization:'Bearer '+env.CLOUDFLARE_API_TOKEN,'content-type':'application/json'},body:'{}'});
  check(response.ok);
  const {success,result}=await response.json();
  check(success && result?.id===first.tokenId && result.client_id===first.token.client_id
    && typeof result.client_secret==='string' && result.client_secret.length>=32 && result.client_secret.length<=512
    && result.client_secret!==env.CF_ACCESS_CLIENT_SECRET);
  const sealed={key_id,encrypted_value:protect(result.client_secret)};
  writeFileSync('access-sealed.json',JSON.stringify(sealed),{mode:0o600,flag:'wx'});
  const after=await inspect();
  replacement(first.token,after.token,started,Date.now());
  check(same(first.audiences,after.audiences));
  await consumers(read,after.apps,after.token);
  console.log(JSON.stringify({service:principalDigest,version:21,updated:after.token.updated_at,
    expires:after.token.expires_at,priorExpiry:after.token.previous_client_secret_expires_at,
    ciphertextDigest:sha(JSON.stringify(sealed)),installed:false,authenticationVerified:false,
    installationChallenge:createHmac('sha256',result.client_secret)
      .update('lythaus:access-install:v1:'+env.GITHUB_SHA+':'+env.GITHUB_RUN_ID).digest('hex')}));
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  try {await run({...process.env,GH_TOKEN:process.env.GITHUB_TOKEN});}
  catch {console.error('Access handoff stopped. Reconcile the provider version before any retry.');process.exitCode=1;}
}
