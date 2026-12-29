import {isDeepStrictEqual as same} from 'node:util';
import {setTimeout as delay} from 'node:timers/promises';
import {checkOrigin,pools} from '../probes/new-core-private/control.mjs';
import {pins} from '../ci/new-core-candidates.mjs';
import {readClosedBytes} from '../ci/new-core-forward-stage.mjs';
import {ownerRoutes,anonymousDenied} from '../ci/new-core-owner-edge.mjs';
import {verifyCanonicalAccess,verifyInactiveWorkflows,verifyPausedQueues} from '../ci/new-core-owner-review.mjs';
import {accessEvidence} from '../ci/lythaus-new-core-isolation-review.mjs';
import {hash,Refusal,requireCheck as check} from '../owner-check/provider.mjs';
import {account,uuid} from './placement.mjs';
import {ownerEmailDigest} from './identity.mjs';

const zone='/zones/7bc572c8b7cd3c00be9c655176c29382';
const app='edd1c92d-bb85-4cd3-b31b-5971a7b12d13';
const appPath=account+'/access/apps/'+app;
const host='app.lythaus.co',restricted=host+'/api/internal';
const schedule=account+'/workers/scripts/'+pins[2].name+'/schedules';
const queueNames=['audit','email-lifecycle','feed','moderation','privacy'].map(name=>'lythaus-'+name+'-dev');
const queuePath=id=>account+'/queues/'+id;
const currentApp=(api)=>api('access_application',appPath);
const policies=api=>api('app_policies',appPath+'/policies?page=1&per_page=100');
export function jobsConsumer(c) {
  if(c?.type!=='worker' || c.service!==undefined || c.worker!==undefined) return false;
  if (c.script_name!==undefined) return c.script_name===pins[2].name && (c.script===undefined || c.script===c.script_name);
  return c.script===pins[2].name && ['environment','environment_name','namespace'].every(field=>!Object.hasOwn(c,field));
}
const policyShape=list=>list.map(p=>({id:p.id,precedence:p.precedence,decision:p.decision??p.action,
  include:p.include,exclude:p.exclude??[],require:p.require??[]})).sort((a,b)=>a.precedence-b.precedence);

function owner(env) {
  const email=env.LYTHAUS_NEW_CORE_OWNER_EMAIL;
  check(typeof email==='string' && hash(email.toLowerCase())===ownerEmailDigest,'designated_owner');
  return email;
}
function checkApp(data,expected) {
  const destinations=[data.domain,data.destination,...(data.self_hosted_domains??[]),
    ...(data.domains??[]),...(data.destinations??[]).map(d=>d.uri)].filter(Boolean);
  check(data.id===app && data.type==='self_hosted' && typeof data.name==='string' && /^[0-9a-f]{64}$/.test(data.aud)
    && destinations.length>0 && destinations.every(uri=>uri===expected)
    && (data.destinations??[]).every(d=>d.type==='public' && (d.overrides??[]).length===0),'application_scope');
}
export function accessUpdate(data,rules,open) {
  checkApp(data,open?host:restricted);
  const url=open?restricted:host;
  check(rules.length===2 && rules.every(p=>uuid(p.id) && Number.isInteger(p.precedence)),'app_policies');
  // Keep the same self-hosted application and policies. Only change their
  // destination. Do not create a bypass or touch the Admin applications.
  const body={type:'self_hosted',name:data.name,domain:url,destinations:[{type:'public',uri:url}],
    policies:rules.map(({id,precedence})=>({id,precedence}))};
  for(const field of ['allowed_idps','auto_redirect_to_identity','app_launcher_visible','session_duration','cors_headers',
    'enable_binding_cookie','http_only_cookie_attribute','same_site_cookie_attribute','logo_url','options_preflight_bypass',
    'path_cookie_attribute','service_auth_401_redirect','skip_interstitial','tags','allow_authenticate_via_warp',
    'custom_deny_message','custom_deny_url','custom_non_identity_deny_url','custom_pages','assertion_alg',
    'read_service_tokens_from_header','allow_iframe','mfa_config','eager_redirect_cookie_setting',
    'use_clientless_isolation_app_launcher_url']) {
    if(data[field]!==undefined && data[field]!==null) body[field]=data[field];
  }
  return body;
}
async function write(env,path,method,body,stage) {
  check((method==='PUT' && [appPath,schedule].includes(path)) ||
    (method==='PATCH' && path.startsWith(account+'/queues/') && /^[a-f0-9]{32}$/.test(path.split('/').at(-1))),
  'update_target');
  const res=await fetch('https://api.cloudflare.com/client/v4'+path,{method,redirect:'error',signal:AbortSignal.timeout(35000),
    headers:{authorization:'Bearer '+env.CLOUDFLARE_API_TOKEN,'content-type':'application/json'},body:JSON.stringify(body)});
  const result=await res.json().catch(()=>null);
  const code=result?.errors?.[0]?.code;
  check(res.ok && result?.success===true,stage+'_http_'+res.status+(Number.isSafeInteger(code)?'_code_'+code:''));
}
export async function boundary(api,env,open,policy,closed=readClosedBytes) {
  const email=owner(env);
  if(!policy) {
    const old=JSON.parse(await closed(env));
    check(old.ownerTestingOnly && !old.publicTraffic && old.ordinaryDelivery===false && old.ordinaryBackground===false
      && Date.parse(old.expiresAt)<Date.now() && old.branch==='xwkb9quljkzd','previous_closed');
    policy={appAudience:old.appAudience,adminAudience:old.adminAudience};
  }
  const [routes,domains,rules,apps,appRules,org,application,admin]=await Promise.all([
    api('routes',zone+'/workers/routes'),api('domains',account+'/workers/domains?zone_name=lythaus.co&per_page=100'),
    api('rules',zone+'/rulesets/phases/http_request_firewall_custom/entrypoint'),
    api('app_inventory',account+'/access/apps?page=1&per_page=100'),policies(api),
    api('issuer',account+'/access/organizations'),currentApp(api),
    verifyCanonicalAccess(api,email,env.CF_ACCESS_CLIENT_ID,Date.now()+900000),
  ]);
  ownerRoutes(routes,domains,rules.rules[0]);
  checkApp(application,open?restricted:host);
  checkApp(apps.find(a=>a.id===app),open?restricted:host);
  const projected=apps.map(a=>a.id===app?{type:a.type,id:a.id,domain:host,aud:a.aud}:a);
  const proof=accessEvidence(projected,appRules,email,host);
  check(proof.intendedOwnerVerified && proof.applicationId===app && application.aud===policy.appAudience
    && proof.audienceSha256===hash(policy.appAudience),'app_access');
  check(admin.audiences.split(',')[0]===policy.adminAudience && /^[a-z0-9-]+\.cloudflareaccess\.com$/.test(org.auth_domain)
    && hash(org.auth_domain)==='5890508e9ed90e45bee27dca16cc04ceca8cbde4b5a8d8340ce6986f193c0a29','admin_access');
  for(const role of ['RUNTIME','JOBS','PRIVACY','ADMIN','COORDINATOR'])
    checkOrigin(role,await api('pool',account+'/hyperdrive/configs/'+pools[role]));
  const shape=policyShape(appRules);
  if(policy.rules) check(same(shape,policy.rules),'applications_changed');
  return {...policy,rules:shape,team:org.auth_domain};
}

export async function setAccess(api,env,policy,open) {
  const data=await currentApp(api);
  try {checkApp(data,open?restricted:host);return await boundary(api,env,open,policy);}
  catch (error) {if(!(error instanceof Refusal) || error.message!=='application_scope') throw error;}
  await boundary(api,env,!open,policy);
  const rules=await policies(api);
  check(same(policyShape(rules),policy.rules),'app_policy_changed');
  await write(env,appPath,'PUT',accessUpdate(data,rules,open),'app_access_write');
  return boundary(api,env,open,policy);
}

export async function inspectBackground(api) {
  const [list,cron]=await Promise.all([api('queues',account+'/queues?per_page=100'),api('cron',schedule)]);
  verifyPausedQueues(list);
  check(same(cron.schedules,[]),'cron_inactive');
  await verifyInactiveWorkflows(api);
  return Promise.all(queueNames.map(async name=>{
    const row=list.find(q=>q.queue_name===name);
    check(/^[0-9a-f]{32}$/.test(row?.queue_id) && row.consumers?.length===1,'queue_identity');
    const path=queuePath(row.queue_id);
    const [consumers,metrics]=await Promise.all([api('consumer',path+'/consumers'),api('backlog',path+'/metrics')]);
    check(consumers.length===1 && jobsConsumer(consumers[0]) && /^[a-f0-9]{32}$/.test(consumers[0].consumer_id)
      && consumers[0].dead_letter_queue===name.replace(/-dev$/,'-dlq-dev'),'consumer_'+name);
    check(metrics.backlog_count===0 && metrics.backlog_bytes===0,'outstanding_'+name);
    return {id:row.queue_id,name,consumer:consumers[0].consumer_id};
  }));
}
export async function setQueue(api,env,q,paused) {
  const path=queuePath(q.id);
  const current=await api('queue',path);
  check(queueNames.includes(q.name) && current.queue_id===q.id && current.queue_name===q.name
    && current.consumers.length===1 && current.consumers[0].consumer_id===q.consumer,'queue_changed');
  check(typeof current.settings?.delivery_paused==='boolean','queue_pause_unknown');
  if(current.settings.delivery_paused===paused) return;
  if(!paused) {
    const metrics=await api('empty',path+'/metrics');
    check(metrics.backlog_count===0 && metrics.backlog_bytes===0,'queue_not_empty');
  }
  await write(env,path,'PATCH',{settings:{delivery_paused:paused}},'queue_delivery');
  const result=await api('queue_verify',path);
  check(result.queue_name===q.name && result.queue_id===q.id && result.settings?.delivery_paused===paused
    && result.settings.delivery_delay===current.settings.delivery_delay
    && result.settings.message_retention_period===current.settings.message_retention_period,'queue_state');
}
export async function setCron(api,env,enable) {
  const current=await api('scheduled',schedule);
  const cron='*/15 * * * *';
  check(current.schedules.length===0 || (current.schedules.length===1 && current.schedules[0].cron===cron),'scheduled_changed');
  if(Boolean(current.schedules.length)===enable) return;
  await write(env,schedule,'PUT',enable?[{cron}]:[],'cron_write');
  const result=await api('scheduled_read',schedule);
  check(enable ? result.schedules.length===1 && result.schedules[0].cron===cron : result.schedules.length===0,'cron_state');
}
export async function anonymousBoundaries(pages,team,open) {
  for(const [i,{hosts}] of pages.slice(0,2).entries()) {
    const paths=i ? ['/','/api/admin/health','/api/admin/waitlist'] : ['/','/invite','/api/feed/discover'];
    await Promise.all(hosts.flatMap((origin,j)=>paths.map(path=>
      !i&&!j&&open ? undefined : anonymousDenied(origin+path,team,j===0))));
  }
  for(const url of ['https://api.lythaus.co/api/feed/discover','https://admin-api.lythaus.co/api/admin/health'])
    await anonymousDenied(url,team,false);
}

export async function smoke(sha,request=fetch) {
  const site='https://lythaus.co',base='https://app.lythaus.co';
  const probe=(path,options={})=>request(base+path,{redirect:'manual',cache:'no-store',signal:AbortSignal.timeout(12000),...options});
  // No valid addresses, codes, registration, real accounts or mail in live probes.
  for(let attempt=0;attempt<12;attempt++){
    const health=await probe('/api/health');
    if(health.status===200 && health.headers.get('x-lythaus-source-sha')===sha) {
      const [index,login,invite,feed,user,registration,preflight]=await Promise.all([
        probe('/'),probe('/login'),probe('/invite'),probe('/api/feed/discover'),probe('/api/auth/userinfo'),
        probe('/api/auth/email',{method:'POST',headers:{origin:base,'content-type':'application/json'},body:'{"mode":"register"}'}),
        probe('/api/waitlist',{method:'OPTIONS',headers:{origin:site,'access-control-request-method':'POST',
          'access-control-request-headers':'content-type'}}),
      ]);
      const html=await index.text();
      check(index.ok && /flutter_bootstrap\.[a-f0-9]+\.js/.test(html)
        && login.ok && (await login.text())===html && invite.ok && (await invite.text())===html,'live_application');
      check(feed.status===401 && user.status===401 && registration.status===403
        && (await registration.json()).error==='invitation_required','live_membership');
      check(preflight.status===204 && preflight.headers.get('access-control-allow-origin')===site,'live_preflight');
      return;
    }
    await health.body?.cancel();
    await delay(3000);
  }
  throw new Refusal('app_propagation');
}
