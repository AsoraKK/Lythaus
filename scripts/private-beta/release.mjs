import { execFileSync } from 'node:child_process';
import { readFileSync,writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { isDeepStrictEqual as same } from 'node:util';
import { requireCheck as check,Refusal } from '../owner-check/provider.mjs';
import { githubRead } from '../ci/planetscale-native-restore-evidence.mjs';
import { githubArtifactDownloader } from '../ci/planetscale-native-restore-cleanup-artifact-transport.mjs';
import { readSingleArtifact } from '../ci/one-cutover-recovery-inputs.mjs';
import { cloudflare,pins,upload,verifyModule } from '../ci/new-core-candidates.mjs';
import { inheritVersion,readClosedBytes } from '../ci/new-core-forward-stage.mjs';
import { verifyAdminPrimary } from '../ci/new-core-admin-release.mjs';
import { deploymentWriter } from '../ci/new-core-owner-dispatch.mjs';
import { deployment } from '../ci/new-core-owner-placement.mjs';
import { account,approval,authorize,prepareWorker,sha256 } from './control.mjs';
import { readerBoundary,verifyDenials } from './edge.mjs';
import { inspectClosedParent,originalPage,originalPublic,verifyPlacement } from './placement.mjs';

const app=account+'/pages/projects/lythaus-web';
const target=account+'/workers/scripts/'+pins[0].name+'/deployments';
const receipt='node_modules/private-reader.json';
const marker=run=>'Lythaus reader beta '+run;
const uuid=id=>typeof id==='string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id);
const record=data=>console.log(JSON.stringify(data));
const bundle=()=>readFileSync('node_modules/.private-beta/worker.js','utf8').replace(/^\/\/# sourceMappingURL=.*$/gm,'');

async function waitForPage(api,accept) {
  for(let i=0;i<20;i++) {
    const page=await api('app_page',app);
    const d=page.canonical_deployment;
    if(accept(d) && d.latest_stage?.status==='success') return {id:d.id,sha:d.deployment_trigger.metadata.commit_hash};
    await sleep(3000);
  }
  throw new Refusal('reader_page_unconfirmed');
}

export function pageFor(d,info) {
  const metadata=d?.deployment_trigger?.metadata;
  check(uuid(d?.id) && d.latest_stage?.status==='success','reader_page_state');
  if(d.id===originalPage.id && metadata?.commit_hash===originalPage.sha) return originalPage;
  check(d.id!==originalPage.id && metadata?.commit_hash===info.sha && metadata.commit_message===marker(info.run),
    'reader_page_mismatch');
  return {id:d.id,sha:info.sha};
}

async function publishPage(env,api,info) {
  execFileSync(process.execPath,['node_modules/wrangler/bin/wrangler.js','pages','deploy','build/private-beta',
    '--project-name','lythaus-web','--branch','main','--commit-hash',env.GITHUB_SHA,'--commit-dirty=false',
    '--commit-message',marker(info.run)],{
    timeout:180000,stdio:['ignore','pipe','pipe'],env:{PATH:env.PATH,HOME:env.HOME,CI:'true',WRANGLER_SEND_METRICS:'false',
      CLOUDFLARE_ACCOUNT_ID:account.slice('/accounts/'.length),CLOUDFLARE_API_TOKEN:env.CLOUDFLARE_API_TOKEN}});
  return waitForPage(api,d=>d.id!==originalPage.id && d.deployment_trigger?.metadata?.commit_hash===info.sha
    && d.deployment_trigger.metadata.commit_message===marker(info.run));
}

async function restorePage(env,api) {
  const res=await fetch('https://api.cloudflare.com/client/v4'+app+'/deployments/'+originalPage.id+'/rollback',{
    method:'POST',redirect:'error',headers:{authorization:'Bearer '+env.CLOUDFLARE_API_TOKEN},signal:AbortSignal.timeout(20000)});
  check(res.ok && (await res.json()).success===true,'reader_page_rollback');
  check(same(await waitForPage(api,d=>d.id===originalPage.id),originalPage),'reader_original_page');
}

export function candidateFor(env,info) {
  const {stage,prior,sha,run,expiresAt,count}=info;
  check(sha===env.GITHUB_SHA && run===env.GITHUB_RUN_ID && same(info.previousPage,originalPage)
    && uuid(prior) && Number.isSafeInteger(count) && count>=1 && count<=50
    && info.approval===approval(env) && info.publicRegistration===false && info.readOnly===true
    && stage.workerId===originalPublic.workerId && stage.settings===originalPublic.settings
    && stage.module!==originalPublic.module && /^[a-f0-9]{64}$/.test(stage.module) && uuid(stage.id)
    && stage.id!==originalPublic.id && stage.status==='VERIFIED_UNDEPLOYED'
    && Date.parse(expiresAt)>Date.now()+60000 && Date.parse(expiresAt)<=Date.now()+Number(env.BETA_HOURS)*3600000,
    'reader_receipt');
  return stage;
}

function place(post,id,run,closing) {
  check(uuid(id) && (closing ? id===originalPublic.id : id!==originalPublic.id),'reader_destination');
  return post(target,{strategy:'percentage',versions:[{version_id:id,percentage:100}],
    annotations:{'workers/message':(closing?'Close':'Open')+' Lythaus reader beta '+run}});
}

export async function prepare(env,api) {
  const {team,audience}=await readerBoundary(api,env);
  const built=prepareWorker(bundle(),env,team,audience);
  const current=await inspectClosedParent(api);
  const prior=current.publicDeployment;
  const expected={closedParent:true,deployment:prior};
  await verifyDenials(current.hosts,team);
  const item=inheritVersion(0,current.parent,current.publicPin,built.code,env.GITHUB_SHA,env.GITHUB_RUN_ID,null);
  const inspect=async()=>{
    await authorize(env);
    await verifyPlacement(api,expected);
    check(same(await readerBoundary(api,env),{team,audience}),'reader_policy_changed');
  };
  let stage;
  await upload(api,[item],inspect,row=>{
    record(row);
    if(row.status==='VERIFIED_UNDEPLOYED') stage=row;
  });
  check(stage?.module===built.module && stage.settings===originalPublic.settings,'reader_stage');
  // Archive the exact rollback targets before either live change.
  const data={stage,prior,previousPage:originalPage,sha:env.GITHUB_SHA,run:env.GITHUB_RUN_ID,expiresAt:built.expiresAt,
    count:built.count,publicRegistration:false,readOnly:true,approval:approval(env)};
  candidateFor(env,data);
  writeFileSync(receipt,JSON.stringify(data),{mode:0o600,flag:'wx'});
  record({verified:'staged',readers:data.count,expiresAt:data.expiresAt,activation:false});
}

async function verifyStage(api,info) {
  const v=await api('reader_module',account+'/workers/workers/'+pins[0].id+'/versions/'+info.stage.id+'?include=modules');
  verifyModule(0,v,info.stage,info.sha,'New-Core restricted '+info.run,true);
}

export async function activate(env,api,info,deps={}) {
  const inspect=deps.inspect??verifyPlacement, boundary=deps.boundary??readerBoundary;
  const auth=deps.authorize??authorize, deny=deps.deny??verifyDenials;
  const post=deps.post??deploymentWriter(env);
  const stage=candidateFor(env,info);
  const edge=await boundary(api,env);
  const parent={closedParent:true,deployment:info.prior};
  const before=await inspect(api,parent,originalPage);
  await deny(before.hosts,edge.team);
  await auth(env);
  const verify=deps.verify??verifyStage;
  await verify(api,info);
  let id,page;
  try {
    page=await (deps.publish??publishPage)(env,api,info);
    check(uuid(page.id) && page.id!==originalPage.id && page.sha===info.sha,'reader_page');
    const ready=await inspect(api,parent,page);
    await deny(ready.hosts,edge.team);
    check(same(await boundary(api,env),edge),'reader_edge_changed');
    await auth(env);
    await verify(api,info);
    await inspect(api,parent,page);
    candidateFor(env,info);
    id=await place(post,stage.id,info.run,false);
    check(uuid(id),'reader_deployment_uncertain');
    const active={...stage,run:info.run,sha:info.sha,deployment:id};
    const after=await inspect(api,active,page);
    check(same(await boundary(api,env),edge),'reader_edge_changed');
    await deny(after.hosts,edge.team);
    await inspect(api,active,page);
  } catch {
    // Even a lost POST response can mean success. Reconcile once by identity.
    await close(env,api,info,deps);
    throw new Refusal('reader_activation_failed_original_restored');
  }
  record({verified:'private_reader_deployment',deployment:id,page,readers:info.count,expiresAt:info.expiresAt,
    publicRegistration:false,readOnly:true,liveReaderSignInVerified:false});
}

export async function priorReceipt(env,read=path=>githubRead(env,path),download=githubArtifactDownloader(env)) {
  const root='/actions/runs/'+env.BETA_OPEN_RUN;
  const run=await read(root);
  check(run.id===Number(env.BETA_OPEN_RUN) && run.head_branch==='main' && run.repository.id===1010752912
    && run.actor.id===211295889 && run.triggering_actor.id===211295889 && run.run_attempt===1
    && run.path==='.github/workflows/private-reader-beta.yml' && run.event==='workflow_dispatch'
    && run.status==='completed','reader_prior_run');
  const list=await read(root+'/artifacts?per_page=100');
  const matches=list.artifacts.filter(a=>a.name==='private-reader-receipt');
  const a=matches[0];
  check(list.total_count===list.artifacts.length && matches.length===1 && a.expired===false
    && a.workflow_run?.head_sha===run.head_sha && a.workflow_run.id===run.id,'reader_prior_evidence');
  const bytes=await download({artifactId:String(a.id),runId:env.BETA_OPEN_RUN});
  check(a.digest==='sha256:'+sha256(bytes),'reader_prior_digest');
  const data=JSON.parse(readSingleArtifact(bytes,'private-reader.json'));
  check(data.run===env.BETA_OPEN_RUN && data.sha===run.head_sha && same(data.previousPage,originalPage)
    && data.publicRegistration===false && data.readOnly===true && uuid(data.stage.id)
    && data.stage.id!==originalPublic.id && data.stage.workerId===originalPublic.workerId,'reader_prior_scope');
  return data;
}

export async function close(env,api,info,deps={}) {
  await (deps.closed??readClosedBytes)(env);
  const inspect=deps.inspect??verifyPlacement;
  const currentPage=async()=>pageFor((await api('app_page',app)).canonical_deployment,info);
  const page=await currentPage();
  const latest=await api('latest',target);
  const current=latest.deployments[0];
  check(uuid(current.id) && current.versions?.length===1 && current.versions[0].percentage===100,'reader_active');
  const currentVersion=current.versions[0].version_id;
  const closed={closedParent:true,deployment:current.id};
  if(currentVersion!==originalPublic.id) {
    check(currentVersion===info.stage.id,'reader_release_mismatch');
    const active={...info.stage,run:info.run,sha:info.sha,deployment:current.id};
    await inspect(api,active,page);
    if(env.BETA_OPERATION==='close') await (deps.authorize??authorize)(env);
    check(await (deps.live??deployment)(api,pins[0],currentVersion,false)===current.id,'reader_release_changed');
    closed.deployment=await place(deps.post??deploymentWriter(env),originalPublic.id,env.GITHUB_RUN_ID,true);
  }
  await inspect(api,closed,page);
  record({verified:'reader_api_closed',deployment:closed.deployment});
  if(!same(page,originalPage)) {
    check(same(page,await currentPage()),'reader_page_changed');
    await (deps.restore??restorePage)(env,api);
  }
  await inspect(api,closed,originalPage);
  record({verified:'original_protected_app',publicRegistration:false});
}

async function main(env,mode) {
  if(mode==='comment') return console.log(approval(env));
  if(mode==='bundle') {
    prepareWorker(bundle(),{BETA_AUDIENCE:'owner',BETA_HOURS:'24',GITHUB_SHA:'a'.repeat(40),
      LYTHAUS_NEW_CORE_OWNER_EMAIL:'fixture@example.invalid'},'fixture.cloudflareaccess.com','a'.repeat(64));
    return;
  }
  await authorize(env);
  if(mode==='review') return;
  if(env.BETA_OPERATION==='activate' && mode==='primary') {
    await verifyAdminPrimary(env);
    return;
  }
  const api=cloudflare(env.CLOUDFLARE_API_TOKEN);
  if(env.BETA_OPERATION==='close' && mode==='close') return close(env,api,await priorReceipt(env));
  check(env.BETA_OPERATION==='activate','reader_operation');
  if(mode==='prepare') return prepare(env,api);
  if(mode==='activate') return activate(env,api,JSON.parse(readFileSync(receipt)));
  throw new Refusal('reader_command');
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  try {await main(process.env,process.argv[2]);}
  catch(error) {
    const reason=error instanceof Refusal && /^[a-z0-9_]{1,80}$/.test(error.message)?error.message:'reader_checks_incomplete';
    console.error(JSON.stringify({reason,publicRegistration:false,verified:false}));
    process.exitCode=1;
  }
}
