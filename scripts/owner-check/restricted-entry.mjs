import { verifiedHumanAccessIdentity, verifyHumanAccessAssertionWithKeySet } from '../../apps/lythaus-admin-api/src/solo-recovery/human-access.ts';

const origin='https://admin.lythaus.co';
const prefixes={
  admin:'/api/admin/',
  coordinator:'/api/admin/production-auth-acceptance/',
  public:'/api/',
};
const deny=(status=403)=>new Response(null,{status,headers:{'cache-control':'private, no-store'}});
function time(s) {
  if (typeof s!=='string') return NaN;
  const n=Date.parse(s);
  const canonical=s.length===20?s.replace(/Z$/,'.000Z'):s;
  return Number.isFinite(n) && new Date(n).toISOString()===canonical?n:NaN;
}

function target(path) {
  if (!path.startsWith(prefixes.public) || /[%\\]|\/\//.test(path)
    || /^\/api\/(?:internal|admin\/(?:bootstrap|recovery|internal))(?:\/|$)/i.test(path)) return null;
  if (path.startsWith(prefixes.coordinator)) return 'coordinator';
  if (path.startsWith(prefixes.admin)) return 'admin';
  return /^\/api\/admin(?:\/|$)/i.test(path)?null:'public';
}

function open(p,env,now) {
  const start=time(p.approvedAt),end=time(p.expiresAt);
  return p.scope==='owner_only_new_core' && p.ownerTestingOnly===true && p.publicTraffic===false
    && p.successorRestored===false && p.independentRecovery==='OUTSTANDING' && p.acceptSuccessorRisk===true
    && p.migrationRequired===false && !('migrationRunId' in p)
    && now>=start && now<end && end-start<=86400000 && end<time(p.successorExpiresAt)
    && end<=time(p.successorStartedAt)+28800000 && time(p.successorStartedAt)<=start
    && /^[a-f0-9]{40}$/.test(p.sha) && env.WORKER_VERSION?.tag===p.sha
    && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(env.WORKER_VERSION.id)
    && /^[a-f0-9]{64}$/.test(p.audience) && /^[a-z0-9-]+\.cloudflareaccess\.com$/.test(p.team)
    && /^[a-f0-9]{64}$/.test(p.ownerPin);
}

async function pin(sha,email) {
  const bytes=new TextEncoder().encode('lythaus:owner-panel:v1:'+sha+':'+email.toLowerCase());
  const result=await crypto.subtle.digest('SHA-256',bytes);
  return Array.from(new Uint8Array(result),v=>v.toString(16).padStart(2,'0')).join('');
}

export function restrictedOwnerEntry(service,policy,handler,keySet) {
  const p=Object.freeze({...policy});
  const verifySignature=keySet?(jwt,config)=>verifyHumanAccessAssertionWithKeySet(jwt,config,keySet):undefined;
  const fenced=()=>{throw Error('owner_background_fenced');};
  return {
    async fetch(request,env) {
      if (!open(p,env,Date.now())) return deny(503);
      const url=new URL(request.url),headers=request.headers;
      if (!Object.hasOwn(prefixes,service) || url.origin!==origin || target(url.pathname)!==service
        || service!=='public' && headers.has('authorization')
        || !['GET','HEAD','POST','PUT','PATCH','DELETE'].includes(request.method)
        || (headers.has('origin') || !['GET','HEAD'].includes(request.method)) && headers.get('origin')!==origin
        || headers.has('sec-fetch-site') && !['same-origin','none'].includes(headers.get('sec-fetch-site'))
        || ['cf-access-client-id','cf-access-client-secret','cloudflare-workers-version-overrides',
          'x-lythaus-readiness-token','x-lythaus-acceptance-coordinator'].some(key=>headers.has(key))) return deny();
      let identity;
      try {
        identity=await verifiedHumanAccessIdentity(request,{
          ACCESS_TEAM_DOMAIN:p.team,ACCESS_JWKS_URL:'https://'+p.team+'/cdn-cgi/access/certs',
          ACCESS_AUDIENCES:p.audience,ACCESS_RECOVERY_AUDIENCE:p.audience,
          freshSince:Math.ceil(time(p.approvedAt)/1000),
        },verifySignature);
        if (await pin(p.sha,identity.email)!==p.ownerPin) return deny();
      } catch {return deny();}
      const allowed=()=>open(p,env,Date.now()) && identity.expiresAt>Date.now();
      if (!allowed()) return deny();
      const response=await handler.fetch(request,env);
      if (!allowed()) {
        await response.body?.cancel().catch(()=>{});
        return deny(503);
      }
      const output=new Response(response.body,response);
      output.headers.set('cache-control','private, no-store');
      return output;
    },
    queue(batch) {batch.retryAll();},
    scheduled:fenced,
    run:fenced,
  };
}
