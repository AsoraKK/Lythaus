import { verifiedHumanAccessIdentity, verifyHumanAccessAssertionWithKeySet } from '../../apps/lythaus-admin-api/src/solo-recovery/human-access.ts';
import { createOwnerCheck } from '../../apps/lythaus-admin-api/src/owner-check.ts';

const origin='https://admin.lythaus.co';
const reads=new Set(['/api/admin/moderation/cases','/api/admin/health']);
const deny=(status=403)=>new Response(null,{status,headers:{'cache-control':'private, no-store'}});
function time(s) {
  if (typeof s!=='string') return NaN;
  const n=Date.parse(s);
  const canonical=s.length===20?s.replace(/Z$/,'.000Z'):s;
  return Number.isFinite(n) && new Date(n).toISOString()===canonical?n:NaN;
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
    && env.WORKER_VERSION.id===p.versions.admin
    && /^[a-f0-9]{64}$/.test(p.audience) && /^[a-z0-9-]+\.cloudflareaccess\.com$/.test(p.team)
    && /^[a-f0-9]{64}$/.test(p.ownerPin);
}

async function pin(sha,email) {
  const bytes=new TextEncoder().encode('lythaus:owner-panel:v1:'+sha+':'+email.toLowerCase());
  const result=await crypto.subtle.digest('SHA-256',bytes);
  return Array.from(new Uint8Array(result),v=>v.toString(16).padStart(2,'0')).join('');
}

export function restrictedOwnerEntry(service,policy,run,keySet) {
  const p=Object.freeze({...policy,versions:Object.freeze({...policy.versions})});
  let busy=false;
  const verifySignature=keySet?(jwt,config)=>verifyHumanAccessAssertionWithKeySet(jwt,config,keySet):undefined;
  const fenced=()=>{throw Error('owner_background_fenced');};
  return {
    async fetch(request,env) {
      if (service!=='admin') return deny();
      if (!open(p,env,Date.now()) || busy) return deny(503);
      const url=new URL(request.url),headers=request.headers;
      if (url.origin!==origin || !reads.has(url.pathname) || url.href!==origin+url.pathname
        || headers.has('authorization') || request.method!=='GET' || request.body!==null
        || headers.has('origin') && headers.get('origin')!==origin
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
      const cutoff=Math.min(time(p.expiresAt),identity.expiresAt);
      const allowed=()=>!request.signal.aborted && open(p,env,Date.now()) && Date.now()+5000<cutoff;
      if (!allowed() || busy) return deny(503);
      busy=true;
      try {
        const read=createOwnerCheck(async()=>identity,run,allowed);
        const response=await read(request,{
          ACCESS_SUBJECT_HMAC_KEY:env.ACCESS_SUBJECT_HMAC_KEY,
          DB_ADMIN_FRESH:env.DB_ADMIN_FRESH,DB_PRIVACY_FRESH:env.DB_PRIVACY_FRESH,
          WORKER_VERSION:env.WORKER_VERSION,OWNER_SOURCE:p.sha,OWNER_PIN:p.ownerPin,
          ACCESS_AUDIENCES:p.audience,ACCESS_TEAM_DOMAIN:p.team,
        });
        if (!allowed()) return deny(503);
        const bytes=await response.arrayBuffer();
        if (!allowed() || bytes.byteLength>1024*1024) return deny(503);
        return new Response(bytes,response);
      } catch { return deny(503); }
      finally { busy=false; }
    },
    queue(batch) {batch.retryAll();},
    scheduled:fenced,
    run:fenced,
  };
}
