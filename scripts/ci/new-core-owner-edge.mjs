import {createHash} from 'node:crypto';
import {isDeepStrictEqual as same} from 'node:util';
import {pins} from './new-core-candidates.mjs';
import {verifyPausedQueues,verifyInactiveWorkflows,verifyCanonicalAccess} from './new-core-owner-review.mjs';
import {accessEvidence,TARGET} from './lythaus-new-core-isolation-review.mjs';
import {installedBindings} from './new-core-owner-placement.mjs';

const guard=(ok,code)=>{if(!ok) throw Error('window_'+code);};
const root='/accounts/'+TARGET.account,zone='/zones/'+TARGET.zone;
const appId='edd1c92d-bb85-4cd3-b31b-5971a7b12d13';
const projects=[
  ['lythaus-web','d00dfa8e-e4e1-47e0-8387-e3bc24de3493','app.lythaus.co','dc5f49c0bcc5e131849a1f1c38ce76dfa1acfae56e8e6108edeb25ee8805b412'],
  ['lythaus-control-panel','93ac4df5-86c3-4986-93ea-74650e9f35d4','admin.lythaus.co','d6d5f611c45d236cbc28c05fe0db88ac20efdb033e5362bb2c99c4ca2d1e3637'],
];

export function ownerRoutes(routes,domains,block) {
  guard(same(routes.map(r=>[r.pattern,r.script]).sort(),[
    ['admin.lythaus.co/api/admin/production-auth-acceptance/*',pins[3].name],
    ['admin.lythaus.co/api/admin/*',pins[1].name],
    ['app.lythaus.co/api/*',pins[0].name],
  ].sort()) && same(domains.map(d=>[d.hostname,d.service]).sort(),[
    ['admin-api.lythaus.co',pins[1].name],['api.lythaus.co',pins[0].name],
  ]),'routes');
  guard(block.id==='9a433ad8fbc84b9697bad88c927b552f' && block.enabled===true && block.action==='block'
    && createHash('sha256').update(block.expression).digest('hex')==='ea71c167cdb5899a58abc5d605dfb2e36e56c5ce37c19955fe2d2c62e9b00fe2','edge');
}

export function browserHosts(index,project,id,sha) {
  const [name,projectId,host,aliasDigest]=projects[index],d=project.canonical_deployment,alias=project.subdomain;
  guard(project.id===projectId && project.name===name && /^[a-z0-9-]+\.pages\.dev$/.test(alias)
    && createHash('sha256').update(alias).digest('hex')===aliasDigest
    && project.production_branch==='main' && same([...project.domains].sort(),[alias,host].sort())
    && d.environment==='production' && d.latest_stage?.status==='success'
    && d.deployment_trigger?.metadata?.commit_hash===sha && d.id===id
    && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)
    && d.url==='https://'+id.slice(0,8)+'.'+alias && same(d.aliases,['https://'+host]),'pages');
  return ['https://'+host,'https://'+alias,d.url];
}

export async function anonymousDenied(url,team,requireLogin,request=fetch) {
  const response=await request(url,{method:'GET',cache:'no-store',redirect:'manual',signal:AbortSignal.timeout(10000)});
  await response.body?.cancel();
  if (!requireLogin && [401,403].includes(response.status)) return;
  guard([302,303,307].includes(response.status),'anonymous');
  const location=new URL(response.headers.get('location'));
  guard(location.origin==='https://'+team && !location.username && !location.password
    && location.pathname.startsWith('/cdn-cgi/access/login/'),'login');
}

export async function verifyOwnerEdge(api,plan,window,env,pagesSha=plan.sha) {
  const [routes,domains,rules,queues,cron,apps,policies,org]=await Promise.all([
    api('routes',zone+'/workers/routes'),api('domains',root+'/workers/domains?zone_name=lythaus.co&per_page=100'),
    api('rules',zone+'/rulesets/phases/http_request_firewall_custom/entrypoint'),
    api('queues',root+'/queues?per_page=100'),api('cron',root+'/workers/scripts/'+pins[2].name+'/schedules'),
    api('apps',root+'/access/apps?page=1&per_page=100'),api('human',root+'/access/apps/'+appId+'/policies?page=1&per_page=100'),
    api('issuer',root+'/access/organizations'),
  ]);
  ownerRoutes(routes,domains,rules.rules[0]);
  verifyPausedQueues(queues);
  guard(same(cron.schedules,[]),'cron');
  await verifyInactiveWorkflows(api);
  const owner=env.LYTHAUS_NEW_CORE_OWNER_EMAIL;
  const access=accessEvidence(apps,policies,owner,'app.lythaus.co');
  const admin=await verifyCanonicalAccess(api,owner,env.CF_ACCESS_CLIENT_ID,Date.parse(window.expiresAt));
  guard(access.intendedOwnerVerified && access.applicationId===appId && apps.find(a=>a.id===appId)?.aud===plan.appAudience
    && admin.audiences.split(',')[0]===plan.audience && admin.serviceDigest===plan.accessServiceDigest
    && org.auth_domain===plan.team && /^[a-z0-9-]+\.cloudflareaccess\.com$/.test(plan.team),'access');
  const active=await installedBindings(api,plan);
  guard(active.count===6 && active.placementDigest===window.placementDigest,'bindings');
  for(const [index,[name]] of projects.entries()) {
    const project=await api('pages',root+'/pages/projects/'+name);
    const hosts=browserHosts(index,project,window.pages[index],pagesSha);
    const path=index===0?'/api/feed/discover':'/api/admin/health';
    await Promise.all(hosts.flatMap((origin,i)=>['/','/index.html',path].map(part=>
      anonymousDenied(origin+part,plan.team,i===0))));
  }
  await Promise.all(['https://api.lythaus.co/api/feed/discover','https://admin-api.lythaus.co/api/admin/health']
    .map(url=>anonymousDenied(url,plan.team,false)));
}
