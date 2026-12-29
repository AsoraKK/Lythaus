import {readFileSync} from 'node:fs';
import {isDeepStrictEqual as same} from 'node:util';
import {checkInputs,assertClean,physicalWorker} from '../ci/new-core-release-guard.mjs';
import {pins,verifyModule,stagedSettings} from '../ci/new-core-candidates.mjs';
import {bindingsFor,deployment} from '../ci/new-core-owner-placement.mjs';
import {correctedTarget} from '../ci/new-core-corrected-window.mjs';
import {browserHosts} from '../ci/new-core-owner-edge.mjs';
import {requireCheck as check,hash} from '../owner-check/provider.mjs';

const {accountId,workers}=checkInputs();
export const account='/accounts/'+accountId;
export const uuid=id=>typeof id==='string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id);
export const sha=value=>typeof value==='string' && /^[a-f0-9]{40}$/.test(value);
export const names=['public','admin','jobs'];
const original=correctedTarget();
const logical=Object.keys(workers);
const adminSource='4d5302aa62bb380937d15d782a2c4b2ca54f815b';
const appSource='92e5bad24c75a1db678ed9cf809fcc196d334081';
// Immutable parent readbacks from production runs 52507905038 and 51974029362.
// Earlier jobs and the isolated acceptance coordinator retain their exact pins.
export const parents=[
  {workerId:pins[0].id,id:'fb16e242-ac7a-4355-bb61-18a1aba8648a',deployment:'572f00e0-305e-46ac-97e2-0194ecb2181b',
    sha:appSource,run:52507905038,settings:'0d3769801757c8c702d92546a09186e80d2dc2fbf01d5b39c6b394b198ec7dad',
    module:'f14bfff887979b953f2ce72a6bdfb564c2605bb1ef972c9ce0dc544d7d1aff6a'},
  {...original.candidates[1],id:'00e3f959-df3e-4aea-9f78-66593ab9dc19',deployment:'84c9f7b7-d582-47bf-a5b5-1f1cd07cc35f',
    sha:adminSource,run:51974029362,module:'b3cfbd9e499a5dc7add8656778aedc0e83c59136470ffd18b79a5d19f93ceba6'},
  ...[2,3].map(i=>({...original.candidates[i],sha:original.executableSha,run:original.restrictedStageRunId,
    deployment:original.placement.deployments[i]})),
];
export const projects=['lythaus-web','lythaus-control-panel','lythaus-marketing'];
export const originalPages=[
  {id:'563abb1c-1d5f-4b81-8a10-e04336d72fd3',sha:appSource},
  {id:'b604246d-9690-4bdb-85a5-05afce214896',sha:adminSource},
];
export const versionPath=(i,id)=>account+'/workers/workers/'+pins[i].id+'/versions/'+id+'?include=modules';
export const pagePath=i=>account+'/pages/projects/'+projects[i];
export const label=run=>'Lythaus main application '+run;

export async function verifyVersion(api,i,pin) {
  const p=pins[i];
  check(physicalWorker(logical[i])===p.name && pin.workerId===p.id && uuid(pin.id) && sha(pin.sha),'worker_identity_'+i);
  const [version,immutable]=await Promise.all([
    api('module_'+i,versionPath(i,pin.id)),
    api('immutable_'+i,account+'/workers/scripts/'+p.name+'/versions/'+pin.id),
  ]);
  verifyModule(i,version,pin,pin.sha,pin.member?label(pin.run):'New-Core restricted '+pin.run,true);
  bindingsFor(logical[i],{id:version.id,resources:{bindings:version.bindings}},pin.id);
  bindingsFor(logical[i],immutable,pin.id);
  return version;
}

export async function verifyWorkers(api,expected=parents) {
  check(expected.length===4 && new Set(expected.map(v=>v.id)).size===4 && same(expected[3],parents[3]),'worker_set');
  return Promise.all(expected.map(async(pin,i)=>{
    const version=await verifyVersion(api,i,pin);
    check(await deployment(api,pins[i],pin.id,false)===pin.deployment,'deployment_'+i);
    return version;
  }));
}

export function pageState(i,project,expected) {
  const d=project.canonical_deployment,meta=d?.deployment_trigger?.metadata;
  check(project.name===projects[i] && project.production_branch==='main' && d.environment==='production'
    && d.latest_stage?.status==='success' && d.is_skipped!==true && uuid(d.id)
    && meta?.branch==='main' && meta.commit_dirty!==true && sha(meta.commit_hash),'page_state_'+i);
  const item={id:d.id,sha:meta.commit_hash};
  if(expected) check(same(expected,item),'page_identity_'+i);
  if(i===2) {
    check(project.id==='d91f8bb3-fd6b-4a9b-b308-f400fdd9e460' && project.domains.includes('lythaus.co')
      && project.domains.includes('www.lythaus.co'),'marketing_identity');
    return {item,hosts:['https://lythaus.co','https://www.lythaus.co']};
  }
  return {item,hosts:browserHosts(i,project,item.id,item.sha)};
}

export async function verifyPages(api,expected=originalPages) {
  return Promise.all(projects.map(async(_,i)=>pageState(i,await api('page_'+i,pagePath(i)),expected[i])));
}

export function bundle(i) {
  const js=readFileSync('node_modules/.member-release/'+names[i]+'/'+names[i]+'.js','utf8').replace(/^\/\/# sourceMappingURL=.*$/gm,'');
  assertClean(js);
  const required=[
    ['invitation_required','verification_token_invalid','/api/waitlist','/api/posts','/api/feed/discover','/api/auth/email/verify','waitlist-v1'],
    ['OWNER_REPORTS','/api/admin/waitlist','SEND WAITLIST INVITE','admin_role_required','identity.first_admin_bootstrapped'],
    ['OWNER_AUTHORITY','/invite','waitlist-v1','provider_accepted','processMessage'],
  ][i];
  check(required.every(value=>js.includes(value)) && js.includes('xwkb9quljkzd') && !js.includes('/api/beta/session'),'module_contract_'+i);
  return Buffer.from(js).toString('base64');
}

export function candidate(i,v,env) {
  const p=pins[i],pin=parents[i];
  check(i<3 && pin.id===v.id && same(v.urls,[]) && stagedSettings(v)===pin.settings && sha(env.GITHUB_SHA),'parent_'+i);
  const config=JSON.parse(readFileSync('apps/'+(i===2?'lythaus-jobs':'lythaus-'+names[i]+'-api')+'/wrangler.jsonc','utf8'));
  check(config.name===logical[i] && v.compatibility_date===config.compatibility_date,'config_'+i);
  const code=bundle(i);
  const expected=v.bindings.map(b=>({...b}));
  const ensure=b=>{
    const existing=expected.find(x=>x.name===b.name);
    if(existing) check(same(existing,b),'binding_'+i+'_'+b.name);
    else expected.push(b);
  };
  for (const b of config.r2_buckets??[]) ensure({name:b.binding,type:'r2_bucket',bucket_name:b.bucket_name});
  for (const b of config.kv_namespaces??[]) ensure({name:b.binding,type:'kv_namespace',namespace_id:b.id});
  for (const b of config.queues?.producers??[]) ensure({name:b.binding,type:'queue',queue_name:b.queue});
  for (const b of config.workflows??[]) ensure({name:b.binding,type:'workflow',workflow_name:b.name,class_name:b.class_name});
  // Only existing resources. Never copy template database IDs or provision
  // services, model credentials, alternate URLs, email senders or secrets.
  const vars = i===0 ? {WAITLIST_INVITES_REQUIRED:'true',TURNSTILE_REQUIRED:'true',
    TURNSTILE_EXPECTED_HOSTNAMES:'lythaus.co,www.lythaus.co,app.lythaus.co',
    CORS_ALLOWED_ORIGINS:'https://app.lythaus.co,https://lythaus.co,https://www.lythaus.co',
    EXPECTED_HOSTNAMES:'app.lythaus.co',TRANSACTIONAL_EMAIL_DISPATCH_ENABLED:'true',EMAIL_PROVIDER_MODE:'cloudflare'}
    : i===1 ? {EXPECTED_HOSTNAMES:'admin.lythaus.co',CORS_ALLOWED_ORIGINS:'https://admin.lythaus.co'}
    : {TRANSACTIONAL_EMAIL_DISPATCH_ENABLED:'true',EMAIL_PROVIDER_MODE:'cloudflare',EMAIL_INVITE_BASE_URL:'https://app.lythaus.co/invite'};
  for(const [name,text] of Object.entries(vars)) {
    const old=expected.find(b=>b.name===name);
    if(old) {check(old.type==='plain_text','variable_type_'+i);old.text=text;}
    else expected.push({name,type:'plain_text',text});
  }
  bindingsFor(logical[i],{id:v.id,resources:{bindings:expected}},v.id);
  const bindings=expected.map(b=>{
    if(b.type!=='secret_text') return b;
    check(same(b,{type:'secret_text',name:b.name}),'secret_shape');
    return {name:b.name,type:'inherit',version_id:v.id};
  });
  const {main_module,compatibility_date,compatibility_flags}=v;
  const payload={bindings,main_module,compatibility_date,compatibility_flags,
    annotations:{'workers/tag':env.GITHUB_SHA,'workers/message':label(env.GITHUB_RUN_ID)},
    modules:[{name:main_module,content_type:'application/javascript+module',content_base64:code}]};
  return {p,payload,expected};
}

export function stagedPin(env,item) {
  const i=pins.findIndex(p=>p.id===item.workerId);
  check(i>=0 && i<3 && item.status==='VERIFIED_UNDEPLOYED' && uuid(item.id) &&
    item.module===hash(Buffer.from(bundle(i),'base64')) && item.id!==parents[i].id,'stage_identity');
  return {...item,sha:env.GITHUB_SHA,run:env.GITHUB_RUN_ID,member:true};
}
