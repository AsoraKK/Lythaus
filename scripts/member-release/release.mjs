import {execFileSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {appendFileSync,readFileSync,writeFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {isDeepStrictEqual as same} from 'node:util';
import {Refusal,requireCheck as check,hash} from '../owner-check/provider.mjs';
import {verifyAdminPrimary} from '../ci/new-core-admin-release.mjs';
import {measureWrittenPrimary} from '../recovery/native-integrity.mjs';
import {LEGACY_MAIL_SQL,MEMBER_MAIL_SQL} from '../../packages/db/src/member-mail.ts';
import {pins,cloudflare,upload} from '../ci/new-core-candidates.mjs';
import {deploymentWriter} from '../ci/new-core-owner-dispatch.mjs';
import {deployment} from '../ci/new-core-owner-placement.mjs';
import {authorize} from './control.mjs';
import {checkPublicText} from '../../packages/authenticity/src/text-publication.ts';
import {createOpenAIModerationProvider} from '../../packages/authenticity/src/openai-moderation.ts';
import {uuidv7} from '../../packages/authenticity/src/uuid.ts';
import {boundary,inspectBackground,anonymousBoundaries,setQueue,setCron,setAccess,smoke} from './edge.mjs';
import {parents,projects,pagePath,account,verifyWorkers,verifyVersion,verifyPages,stagedPin,bundle,candidate,uuid,label,pageState} from './placement.mjs';

const receipt='node_modules/member-release-receipt.json';
const record=data=>console.log(JSON.stringify(data));
const roots=['build/member-web','apps/control-panel/dist','build/member-site'];
const target=i=>account+'/workers/scripts/'+pins[i].name+'/deployments';
const checkpoint=data=>writeFileSync(receipt,JSON.stringify(data,null,2),{mode:0o600});
const fail=(stage,error)=>{
  const value=error?.message;
  const reason=(error instanceof Refusal || /^(?:admin_|preflight_|restricted_readback_|existing_|owner_|canonical_|integrity_|window_|fenced_)/.test(value))
    && /^[a-zA-Z0-9_-]{1,110}$/.test(value)?value:'unconfirmed';
  record({blocked:stage,reason});
};
// The protected preflight of run 52639810676 found pre-existing queued mail.
// Account for every such row in the very same read-only snapshot. Unknown
// delivery, a new row or anything claimable by member Jobs stops the release.
// This timestamp bounds historical evidence only. It never limits access or
// determines whether an invitation may be sent by the running application.
export async function verifyIsolatedMail(db,effects) {
  check(Number.isSafeInteger(effects?.queued) && effects.queued>=0 && effects.ambiguous===0,'pending_mail');
  const held=await db.query(`SELECT count(*)::int AS isolated FROM system.transactional_email_outbox
    WHERE state='queued' AND ${LEGACY_MAIL_SQL} AND NOT ${MEMBER_MAIL_SQL}
      AND created_at <= $1::timestamptz AND attempt_count=0 AND last_attempt_at IS NULL
      AND provider_message_id IS NULL AND accepted_at IS NULL AND delivered_at IS NULL
      AND provider_error_category IS DISTINCT FROM 'unknown'`,['2026-12-30T00:07:06.000Z']);
  check(held.rowCount===1 && held.rows[0].isolated===effects.queued,'pending_mail');
}

export async function primary(env) {
  const result=await verifyAdminPrimary(env,fetch,undefined,raw=>measureWrittenPrimary(raw,verifyIsolatedMail));
  check(result.branch==='xwkb9quljkzd' && !result.restoreClaimed,'primary');
  record({verified:'written_primary_and_isolated_legacy_mail',claimableMessages:0,restoreClaimed:false});
}

export async function preflight(api,env) {
  const policy=await boundary(api,env,false);
  const versions=await verifyWorkers(api);
  const adminAudience=versions[1].bindings.find(b=>b.name==='ACCESS_AUDIENCES')?.text?.split(',')[0];
  const issuer=versions[1].bindings.find(b=>b.name==='ACCESS_TEAM_DOMAIN')?.text;
  check(policy.adminAudience===adminAudience && policy.team===issuer,'access_version');
  const pages=await verifyPages(api);
  await anonymousBoundaries(pages,policy.team,false);
  const queues=await inspectBackground(api);
  const key=versions[3].bindings.find(b=>b.name==='AUTH_ACCEPTANCE_TURNSTILE_SITE_KEY')?.text;
  check(typeof key==='string' && /^[A-Za-z0-9_-]{20,64}$/.test(key) && !/^[123]x0+/.test(key),'sitekey');
  return {policy,versions,pages,queues,key};
}

async function monitorPage(api,i,accept) {
  for(let n=0;n<30;n++) {
    const project=await api('page_check_'+i,pagePath(i));
    if(accept(project.canonical_deployment) && project.canonical_deployment.latest_stage?.status==='success')
      return pageState(i,project).item;
    await delay(2500);
  }
  throw new Refusal('pages_confirmation_'+i);
}
function publishedBy(d,env) {
  const meta=d?.deployment_trigger?.metadata;
  return meta?.commit_hash===env.GITHUB_SHA && meta?.commit_message===label(env.GITHUB_RUN_ID) && meta?.branch==='main';
}
async function publishPage(api,env,i) {
  try {
    execFileSync(process.execPath,['node_modules/wrangler/bin/wrangler.js','pages','deploy',roots[i],
      '--project-name',projects[i],'--branch','main','--commit-hash',env.GITHUB_SHA,'--commit-dirty=false',
      '--commit-message',label(env.GITHUB_RUN_ID)],{timeout:210000,stdio:['ignore','pipe','pipe'],
      env:{PATH:env.PATH,HOME:env.HOME,CI:'true',WRANGLER_SEND_METRICS:'false',
        CLOUDFLARE_ACCOUNT_ID:account.slice('/accounts/'.length),CLOUDFLARE_API_TOKEN:env.CLOUDFLARE_API_TOKEN}});
  } catch {throw new Refusal('pages_upload_'+i);}
  return monitorPage(api,i,d=>publishedBy(d,env));
}
async function restorePage(api,env,i,prior) {
  const project=await api('rollback_source',pagePath(i));
  if(project.canonical_deployment.id===prior.id) return;
  check(uuid(prior.id) && publishedBy(project.canonical_deployment,env),'page_rollback_owner');
  const res=await fetch('https://api.cloudflare.com/client/v4'+pagePath(i)+'/deployments/'+prior.id+'/rollback',{
    method:'POST',redirect:'error',headers:{authorization:'Bearer '+env.CLOUDFLARE_API_TOKEN},signal:AbortSignal.timeout(20000)});
  check(res.ok && (await res.json()).success===true,'page_rollback');
  check(same(await monitorPage(api,i,d=>d.id===prior.id),prior),'page_rollback_readback');
}
function place(post,env,i,id,restore=false) {
  check(i>=0 && i<=2 && uuid(id) && (id===parents[i].id)===restore,'deployment_target');
  return post(target(i),{strategy:'percentage',versions:[{version_id:id,percentage:100}],
    annotations:{'workers/message':(restore?'Restore preceding version ':'')+label(env.GITHUB_RUN_ID)}});
}

async function rollback(api,env,state,post) {
  const {policy,previousPages,queues,staged,attempted,receipt:log}=state;
  const errors=[];
  const recover=async(name,operation)=>{
    try{await operation();record({restored:name});}
    catch(error){fail(name,error);errors.push(name);}
  };
  if(attempted.access) await recover('app_access',()=>setAccess(api,env,policy,false));
  if(attempted.cron) await recover('cron',()=>setCron(api,env,false));
  log.restoredQueues={};
  for(const i of attempted.queues.slice().reverse()) await recover('queue_'+i,async()=>{
    const q=queues[i];
    const modified=await setQueue(api,env,q,true);
    check(typeof modified==='string' && Number.isFinite(Date.parse(modified)),'queue_rollback_revision');
    log.restoredQueues[q.name]=modified;
    checkpoint(log);
  });
  // Only the exact just-published revisions may be restored. Check every
  // immutable database and secret binding first. Never reset database data.
  const live=[];
  for(let i=0;i<parents.length;i++) {
    await verifyVersion(api,i,parents[i]);
    if(!attempted.workers.includes(i)) {live.push(parents[i]);continue;}
    const d=await api('rollback_live',target(i));
    const latest=d.deployments[0];
    if(latest.id===parents[i].deployment) {live.push(parents[i]);continue;}
    check(uuid(latest.id) && same(latest.versions.map(v=>[v.version_id,v.percentage]),[[staged[i].id,100]]),'unexpected_live_version');
    live.push({...staged[i],deployment:latest.id});
  }
  await verifyWorkers(api,live);
  for(const i of attempted.pages.slice().reverse()) await recover('pages_'+i,()=>restorePage(api,env,i,previousPages[i]));
  for(const i of attempted.workers.slice().reverse()) if(live[i].id!==parents[i].id) {
    await recover('worker_'+i,async()=>{
      await verifyWorkers(api,live);
      const restored=await place(post,env,i,parents[i].id,true);
      live[i]={...parents[i],deployment:restored};
      await verifyWorkers(api,live);
    });
  }
  log.restored=live.map(v=>v.deployment);
  log.recoveryErrors=errors;
  checkpoint(log);
  check(errors.length===0,'recovery_incomplete');
  await verifyWorkers(api,live);
  await verifyPages(api,previousPages);
  await boundary(api,env,false,policy);
  record({restored:'protected_placement',databaseReset:false});
}

// Only this runner has the random challenge, held in memory for this release.
// The Worker receives a digest and two fixed ledger IDs, never the challenge.
export function releaseProbe(now=Date.now()) {
  const challenge=randomBytes(32).toString('hex');
  const binding=[hash(challenge),now+1800000,uuidv7(),uuidv7()].join('.');
  const confirm=async (sha,send=fetch)=>{
    const result=await send('https://app.lythaus.co/api/health',{method:'POST',redirect:'manual',
      headers:{authorization:'Bearer '+challenge},cache:'no-store',signal:AbortSignal.timeout(55000)});
    const step=result.headers.get('x-lythaus-text-check');
    if(/^sample-[01]-(?:unsafe|inconclusive|unavailable|short|flag|clear)$/.test(step))
      throw new Refusal('text_probe_'+step);
    check(result.status===204 && step==='passed' && result.headers.get('x-lythaus-source-sha')===sha,'live_text_checks');
  };
  return {binding,confirm};
}

export async function release(api,env) {
  await authorize(env);
  const receiptCheck=await checkPublicText({sourceEventId:uuidv7(),declaredCreationMode:'human',
    body:'The community garden opens at nine on Saturday.'},
    createOpenAIModerationProvider({apiKey:env.OPENAI_API_KEY,flaggedResult:'BLOCK',timeoutMs:8000}),
    async()=>{throw new Error('unexpected_authorship_call');});
  check(receiptCheck?.verdict==='short','moderation_text_check');
  record({verified:'openai_text_safety',synthetic:true});
  const {policy,versions,pages,queues,key}=await preflight(api,env);
  check(key===env.PUBLIC_TURNSTILE_SITE_KEY && readFileSync(roots[2]+'/index.html','utf8')
    .includes('data-turnstile-site-key="'+key+'"'),'built_widget');
  const {bootstrap}=JSON.parse(readFileSync(roots[0]+'/web-release-assets.json','utf8'));
  check(/^[0-9a-f]{64}$/.test(bootstrap?.sha256)
    && bootstrap.file==='flutter_bootstrap.'+bootstrap.sha256.slice(0,16)+'.js'
    && hash(readFileSync(roots[0]+'/'+bootstrap.file))===bootstrap.sha256
    && readFileSync(roots[0]+'/index.html','utf8').includes('src="'+bootstrap.file+'"'),'built_bootstrap');
  const post=deploymentWriter(env);
  const previousPages=pages.map(p=>p.item),previous=parents.map(p=>p.id);
  const attempted={access:false,cron:false,queues:[],workers:[],pages:[]};
  const log={source:env.GITHUB_SHA,run:env.GITHUB_RUN_ID,previous,previousPages,attempted,
    staged:[],deployed:[],pages:[],publicRegistration:false,adminOwnerOnly:true};
  checkpoint(log);
  const probe=releaseProbe();
  const items=[0,1,2].map(i=>candidate(i,versions[i],env,probe.binding));
  const staged=[];
  await upload(api,items,async()=>{await verifyWorkers(api);},item=>{
    record(item);
    if(item.status==='VERIFIED_UNDEPLOYED') {
      staged.push(stagedPin(env,item));
      log.staged.push(item);
      checkpoint(log);
    }
  });
  check(staged.length===3 && new Set(staged.map(s=>s.id)).size===3,'incomplete_stage');
  for(const [i,pin] of staged.entries()) await verifyVersion(api,i,pin);
  const live=[...parents],current=[...previousPages];
  await authorize(env);
  await boundary(api,env,false,policy);
  await verifyWorkers(api,live);
  check(same(queues,await inspectBackground(api)),'queue_drift');
  try {
    // Access stays in front of the app throughout the transition. Deploy the
    // provider first. The new Public entrypoint also supports Admin reports.
    for(const i of [2,0,1]) {
      await verifyWorkers(api,live);
      attempted.workers.push(i);checkpoint(log);
      const id=await place(post,env,i,staged[i].id);
      live[i]={...staged[i],deployment:id};
      check(await deployment(api,pins[i],live[i].id,false)===id,'deployment_readback');
      log.deployed[i]=live[i];checkpoint(log);
      record({deployed:pins[i].name,id});
    }
    await verifyWorkers(api,live);
    for(const i of [0,1,2]) {
      await verifyPages(api,current);
      attempted.pages.push(i);checkpoint(log);
      current[i]=await publishPage(api,env,i);
      log.pages[i]=current[i];checkpoint(log);
      record({published:projects[i],id:current[i].id});
    }
    const hosts=await verifyPages(api,current);
    await anonymousBoundaries(hosts,policy.team,false);
    await authorize(env);
    await boundary(api,env,false,policy);
    await verifyWorkers(api,live);
    for(const [i,q] of queues.entries()) {
      attempted.queues.push(i);checkpoint(log);
      await setQueue(api,env,q,false);
    }
    attempted.cron=true;checkpoint(log);
    await setCron(api,env,true);
    attempted.access=true;checkpoint(log);
    await setAccess(api,env,policy,true);
    await smoke(env.GITHUB_SHA,fetch,{team:policy.team,bootstrap:bootstrap.file,report:reading=>{
      log.liveRoutes=reading;
      checkpoint(log);
      record({liveRoutes:reading});
    }});
    await probe.confirm(env.GITHUB_SHA);
    log.textChecks='synthetic_clear_and_flag';
    checkpoint(log);
    record({verified:'deployed_publication_checks',samples:2,postsCreated:0});
    const site=await fetch('https://lythaus.co/',{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(15000)});
    const html=await site.text();
    check(site.ok && html.includes('data-api-base-url="https://app.lythaus.co"')
      && html.includes('data-turnstile-site-key="'+key+'"') && html.includes('https://app.lythaus.co/invite'),'live_marketing');
    await anonymousBoundaries(hosts,policy.team,true);
    await verifyWorkers(api,live);
    await verifyPages(api,current);
    await boundary(api,env,true,policy);
    log.verified=true;checkpoint(log);
    record({verified:'application_registration_closed',admin:'owner_only',invitesSentByDeployment:0});
  } catch(error) {
    fail('transition',error);
    await rollback(api,env,{policy,previousPages,queues,staged,attempted,receipt:log},post);
    throw error;
  }
}

async function main(mode,env) {
  if(mode==='bundle') {
    for(const i of [0,1,2]) bundle(i);
    return;
  }
  if(mode==='publish') return release(cloudflare(env.CLOUDFLARE_API_TOKEN),env);
  await authorize(env);
  if(mode==='primary') return primary(env);
  check(mode==='inspect' && env.GITHUB_ENV,'mode');
  const {key}=await preflight(cloudflare(env.CLOUDFLARE_API_TOKEN),env);
  appendFileSync(env.GITHUB_ENV,'PUBLIC_TURNSTILE_SITE_KEY='+key+'\n');
  record({verified:'existing_hosts_and_closed_access',mutated:false});
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  try {await main(process.argv[2],process.env);}
  catch(error) {fail(process.argv[2],error);process.exitCode=1;}
}
