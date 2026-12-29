import { createRemoteJWKSet } from 'jose';
import {
  verifiedHumanAccessIdentity, verifyHumanAccessAssertionWithKeySet
} from '../../apps/lythaus-admin-api/src/solo-recovery/human-access.ts';

const digest = /^[0-9a-f]{64}$/;
const team = /^[a-z0-9-]+\.cloudflareaccess\.com$/;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const allowed = new Set(['/api/beta/session','/api/feed/discover']);
const denied = status => new Response(null,{status,headers:{'Cache-Control':'private, no-store'}});
const pin = async text => {
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,'0')).join('');
};

export function validPolicy(p) {
  return p?.scope==='lythaus-reader-v2' && team.test(p.team) && digest.test(p.audience)
    && /^[0-9a-f]{40}$/.test(p.sha) && digest.test(p.nonce)
    && Number.isSafeInteger(p.start) && p.start>0 && !Object.hasOwn(p,'end')
    && Array.isArray(p.readers) && p.readers.length>0 && p.readers.length<=50
    && new Set(p.readers).size===p.readers.length && p.readers.every(v=>typeof v==='string' && digest.test(v));
}

export function createAdmission(policy,reader,{clock=Date.now,keys}={}) {
  if(!validPolicy(policy)) throw Error('invalid_private_beta_policy');
  const jwks='https://'+policy.team+'/cdn-cgi/access/certs';
  const keySet=keys??createRemoteJWKSet(new URL(jwks),{timeoutDuration:4500});
  const verify=(value,config)=>verifyHumanAccessAssertionWithKeySet(value,config,keySet);
  const access={ACCESS_AUDIENCES:policy.audience,ACCESS_RECOVERY_AUDIENCE:policy.audience,
    ACCESS_TEAM_DOMAIN:policy.team,ACCESS_JWKS_URL:jwks,freshSince:Math.ceil(policy.start/1000)};
  return async (request,env)=>{
    try {
      const url=new URL(request.url), h=request.headers;
      if(request.method!=='GET' || url.origin!=='https://app.lythaus.co' || url.username || url.password
        || url.hash || !allowed.has(url.pathname)) return denied(404);
      if(['authorization','cf-access-client-id','cf-access-client-secret','cloudflare-workers-version-overrides',
        'x-http-method-override','x-lythaus-acceptance-coordinator','x-lythaus-readiness-token'].some(k=>h.has(k))
        || env.WORKER_VERSION?.tag!==policy.sha || !uuid.test(env.WORKER_VERSION?.id)
        || clock()<policy.start) return denied(403);
      const who=await verifiedHumanAccessIdentity(request,access,verify);
      const readerPin=await pin(policy.nonce+':email:'+who.email.toLowerCase());
      if(!policy.readers.includes(readerPin)) return denied(403);
      // Membership remains valid until revoked. Each request still needs a
      // signed Access session issued after launch and valid through the read.
      const cutoff=who.expiresAt;
      const current=async()=>!request.signal?.aborted && clock()>=policy.start && clock()+5000<cutoff;
      if(!await current()) return denied(403);
      const response=await reader(request,{DB_APP_FRESH:env.DB_APP_FRESH},{current,cutoff,subjectKey:readerPin});
      if(!await current()) return denied(403);
      return response;
    } catch {return denied(403);}
  };
}
