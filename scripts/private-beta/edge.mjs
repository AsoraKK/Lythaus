import { isDeepStrictEqual as same } from 'node:util';
import { requireCheck as check } from '../owner-check/provider.mjs';
import { checkOrigin,pools } from '../probes/new-core-private/control.mjs';
import { pins } from '../ci/new-core-candidates.mjs';
import { correctedTarget } from '../ci/new-core-corrected-window.mjs';
import { readClosedBytes } from '../ci/new-core-forward-stage.mjs';
import { anonymousDenied,ownerRoutes } from '../ci/new-core-owner-edge.mjs';
import { verifyCanonicalAccess,verifyInactiveWorkflows,verifyPausedQueues } from '../ci/new-core-owner-review.mjs';
import { account,application,checkAccess,readers,sha256 } from './control.mjs';

const zone='/zones/7bc572c8b7cd3c00be9c655176c29382';

export async function readerBoundary(api,env,closed=readClosedBytes) {
  const policy=JSON.parse(await closed(env));
  check(policy.ownerTestingOnly && policy.publicTraffic===false && policy.ordinaryDelivery===false
    && policy.ordinaryBackground===false && Date.parse(policy.expiresAt)<=Date.now(),'reader_owner_window');
  const [routes,domains,rules,queues,cron,apps,policies,org]=await Promise.all([
    api('routes',zone+'/workers/routes'),api('domains',account+'/workers/domains?zone_name=lythaus.co&per_page=100'),
    api('rules',zone+'/rulesets/phases/http_request_firewall_custom/entrypoint'),
    api('queues',account+'/queues?per_page=100'),api('cron',account+'/workers/scripts/'+pins[2].name+'/schedules'),
    api('apps',account+'/access/apps?page=1&per_page=100'),
    api('human',account+'/access/apps/'+application+'/policies?page=1&per_page=100'),
    api('issuer',account+'/access/organizations'),
  ]);
  ownerRoutes(routes,domains,rules.rules[0]);
  verifyPausedQueues(queues);
  check(same(cron.schedules,[]),'reader_cron');
  await verifyInactiveWorkflows(api);
  const names=readers(env,policies);
  checkAccess(apps,policies,names,policy.appAudience);
  const admin=await verifyCanonicalAccess(api,env.LYTHAUS_NEW_CORE_OWNER_EMAIL,env.CF_ACCESS_CLIENT_ID,Date.now()+900000);
  check(admin.audiences.split(',')[0]===policy.adminAudience && admin.serviceDigest===correctedTarget().accessServiceDigest
    && /^[a-z0-9-]+\.cloudflareaccess\.com$/.test(org.auth_domain)
    && sha256(org.auth_domain)==='5890508e9ed90e45bee27dca16cc04ceca8cbde4b5a8d8340ce6986f193c0a29','reader_edge');
  for(const role of ['RUNTIME','JOBS','PRIVACY','ADMIN','COORDINATOR'])
    checkOrigin(role,await api('pool',account+'/hyperdrive/configs/'+pools[role]));
  return {team:org.auth_domain,audience:policy.appAudience,names};
}

export async function verifyDenials(hosts,team,denied=anonymousDenied) {
  check(hosts.length===2 && hosts[0][0]==='https://app.lythaus.co' && hosts[1][0]==='https://admin.lythaus.co'
    && hosts.every(set=>set.length===3),'reader_hosts');
  for(const [i,origins] of hosts.entries()) {
    const paths=i?['/','/api/admin/health']:['/','/index.html','/signup','/api/beta/session','/api/feed/discover?limit=25'];
    for(const [j,origin] of origins.entries()) await Promise.all(paths.map(path=>denied(origin+path,team,j===0)));
  }
  for(const url of ['https://api.lythaus.co/api/beta/session','https://api.lythaus.co/api/feed/discover',
    'https://admin-api.lythaus.co/api/admin/health']) await denied(url,team,false);
}
