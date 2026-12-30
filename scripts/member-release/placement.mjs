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
// Verified production receipt from main application run 52702795316.
// The existing installation is live. A code update must preserve its settings.
const appSource='23e7bcce3c24c0b0e8f19280793ec2e21f18d1d5';
const member={sha:appSource,run:52702795316,member:true};
export const parents=[
  {...member,workerId:pins[0].id,id:'c69cca5d-ae1d-4185-b22d-0eb150bf87c0',deployment:'5ab20dde-6577-406d-8850-c43394445b22',
    settings:'e7226ebdb083ee4fe0ae553ae89bf4ee23b0042eddbcad49625e1c1fea960b62',
    module:'3ab2c1a2f6316fecc393bfd251dc245f5ce7ccf8746d9e8f3319448d80c1abb6'},
  {...member,workerId:pins[1].id,id:'f9571916-fbb6-429f-95b8-fb1d19b92a59',deployment:'c658c84d-7944-4730-80ee-469ad6e8bbe0',
    settings:'a318d055400a89c638d3c5ecb50fdd638efd601bc9b3786a135e38f4d67e78f3',
    module:'49adbedaeab41c482d90330b72d0bdd1e68bad9343a638eaf9a7c126c9b81893'},
  {...member,workerId:pins[2].id,id:'40c47c09-3ec7-42d8-b009-9a05f4844a60',deployment:'4926ee70-33ce-44e2-a1bf-44c35e436fa3',
    settings:'a022a84336784c908b706b225ce5bd48aae77337fafa7eaf34063426407a5af9',
    module:'90b5b2a912805bec29163a98cc60981ff72a0f41f0c869aa559050b8a6f869ea'},
  {...original.candidates[3],sha:original.executableSha,run:original.restrictedStageRunId,
    deployment:original.placement.deployments[3]},
];
// Queue revisions are evidence only. The Admin release must leave delivery running.
export const liveQueueRevisions=[
  '2026-12-30T07:35:51.335124Z', // lythaus-audit-dev
  '2026-12-30T07:35:53.101375Z', // lythaus-email-lifecycle-dev
  '2026-12-30T07:35:54.460448Z', // lythaus-feed-dev
  '2026-12-30T07:35:55.768262Z', // lythaus-moderation-dev
  '2026-12-30T07:35:57.459184Z', // lythaus-privacy-dev
];
// The previous paused revisions remain available for the isolation checks.
export const queueParents=[
  {name:'lythaus-audit-dev',id:'15a71bfe28b949a18ceddfde1f6dbd8b',
    consumer:'e09c09ff06634674b84c46c938ac2a1d',modified:'2026-12-30T02:38:04.966093Z'},
  {name:'lythaus-email-lifecycle-dev',id:'12338c2610214858a141dc308206d9c2',
    consumer:'a91876ba76e44623888822c6811c09a7',modified:'2026-12-30T02:38:03.873251Z'},
  {name:'lythaus-feed-dev',id:'307e24e4d70a4d37aa62dd179bf773d5',
    consumer:'afadc489c20a44e8b0cb65f1258d6586',modified:'2026-12-30T02:38:02.854198Z'},
  {name:'lythaus-moderation-dev',id:'da66902426c84101b849f47bb0b66ccc',
    consumer:'184c13e515694d12bf9c95ee45615ca8',modified:'2026-12-30T02:38:01.952005Z'},
  {name:'lythaus-privacy-dev',id:'246998a495184c5abc7e6272da1272dd',
    consumer:'dfdd9f28c21947d884dae06b87859215',modified:'2026-12-30T02:38:01.065335Z'},
];
export const projects=['lythaus-web','lythaus-control-panel','lythaus-marketing'];
export const originalPages=[
  {id:'8f0c6178-40f1-4906-9695-6e13a824b538',sha:appSource},
  {id:'3747defb-c2f3-4921-ae31-8f357a88d322',sha:appSource},
  {id:'ba8edde0-1f1e-4666-8bce-c36cbd94ee73',sha:appSource},
];
export const appBootstrap='flutter_bootstrap.33939d27030a8bb0.js';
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
  const postSafety=i===2 && pin.member===true;
  verifyModule(i,version,pin,pin.sha,pin.member?label(pin.run):'New-Core restricted '+pin.run,true,postSafety);
  bindingsFor(logical[i],{id:version.id,resources:{bindings:version.bindings}},pin.id,postSafety);
  bindingsFor(logical[i],immutable,pin.id,postSafety);
  return version;
}

export async function verifyWorkers(api,expected=parents) {
  check(expected.length===4 && new Set(expected.map(v=>v.id)).size===4 && same(expected[2],parents[2])
    && same(expected[3],parents[3]),'worker_set');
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
    ['invitation_required','verification_token_invalid','/api/waitlist','/api/posts','/api/feed/discover','/api/auth/email/verify','waitlist-v1',
      'addWaitlistContact','owner-invitation-v1','OWNER_WAITLIST_ADD','checkPublicText','lythaus-text-publication-v1','RELEASE_TEXT_CHECK','member-waitlist-v1','member-account-v1'],
    ['OWNER_REPORTS','addWaitlistContact','OWNER_WAITLIST_ADD','/api/admin/waitlist','SEND WAITLIST INVITE','admin_role_required','identity.first_admin_bootstrapped'],
    ['OWNER_AUTHORITY','/invite','member-waitlist-v1','member-account-v1','provider_accepted','processMessage','checkPublicText',
      'lythaus-text-traces-v1','https://api.openai.com/v1/moderations'],
  ][i];
  check(required.every(value=>js.includes(value)) && js.includes('xwkb9quljkzd') && !js.includes('/api/beta/session'),'module_contract_'+i);
  return Buffer.from(js).toString('base64');
}

// This is an in-place code update. Only Public (the existing private
// OwnerReports RPC) and Admin are eligible. No key, service or binding changes.
export function candidate(i,v,env) {
  const p=pins[i],pin=parents[i];
  check((i===0 || i===1) && pin.id===v.id && same(v.urls,[]) && stagedSettings(v)===pin.settings
    && sha(env.GITHUB_SHA) && env.GITHUB_SHA!==pin.sha,'parent_'+i);
  const config=JSON.parse(readFileSync('apps/lythaus-'+names[i]+'-api/wrangler.jsonc','utf8'));
  check(config.name===logical[i] && v.compatibility_date===config.compatibility_date,'config_'+i);
  const code=bundle(i);
  const expected=v.bindings;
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
