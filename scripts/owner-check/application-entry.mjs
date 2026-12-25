import { ownerDatabase } from '@lythaus/db';
import { AdminAccessFailure,checksum } from './application-authority.mjs';

const uuid='[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}';
const services={
  admin:['admin.lythaus.co',{DB_ADMIN_FRESH:'admin',DB_PRIVACY_FRESH:'privacy'}],
  public:['app.lythaus.co',{DB_APP_FRESH:'runtime'}],
  coordinator:['admin.lythaus.co',{DB_ADMIN_FRESH:'coordinator'}],
  jobs:['lythaus-jobs.internal',{DB_JOBS_FRESH:'jobs',DB_PRIVACY_FRESH:'privacy'}],
};
const routes={
  public:{
    GET:['feed','feed/discover','feed/news','auth/userinfo','users/me','users/me/posts','users/me/comments',
      'users/:id','users/:id/follow','activity','users/me/activity','reputation/me','reputation/me/ledger','rewards/me','rewards/me/monthly',
      'posts/:id/owner-view','comments/:id/owner-view','custom-feeds/:id','custom-feeds/:id/items','storage/usage',
      'privacy/requests','subscription/status','notifications','notifications/preferences','notifications/unread-count','bookmarks',
      'blocks','mutes','follows','custom-feeds','posts/:id','posts/:id/comments','comments/:id','appeals','appeals/:id',
      'appeals/review/queue','appeals/reviewer/assignments','feedback/post/:id','feedback/comment/:id','analytics/activity-consent'],
    POST:['auth/email','auth/email/verify','auth/password/reset/request','auth/password/reset/complete','auth/refresh','auth/logout',
      'posts','posts/:id/comments','comments/:id/replies','appeals','appeals/:id/vote','appeals/:id/recuse','appeals/:id/withdraw',
      'feedback/post/:id/quality','feedback/comment/:id/quality','feedback/post/:id/emotion','feedback/comment/:id/emotion',
      'flags','content/flags','privacy/requests','bookmarks','users/follow','users/block','users/mute','analytics/activity',
      'posts/:id/reactions','blocks','mutes','custom-feeds','follows','users/:id/follow','notifications/:id/read','notifications/:id/dismiss'],
    PATCH:['users/me','posts/:id','comments/:id','notifications/preferences','custom-feeds/:id'],
    PUT:['users/me','users/me/region','users/me/retention','notifications/preferences','analytics/activity-consent','posts/:id','comments/:id','custom-feeds/:id'],
    DELETE:['posts/:id','comments/:id','bookmarks/:id','blocks/:id','mutes/:id','users/:id/follow','follows/:id','posts/:id/reactions','custom-feeds/:id'],
  },
  admin:{
    GET:['health','overview','activity-measurement','account-support/access','privacy/requests','privacy/legal-holds','moderation/cases','audit',
      'auth/summary','email-health','account-support/users/:id/history','waitlist','users','users/search','users/:id',
      'appeals/pending-adjudication','appeals/community/queue','appeals/:id/evidence','authenticity/cases'],
    POST:['waitlist/:id/status','moderation/cases/:id/decision','moderation/cases/:id/rereview',
      'appeals/:id/adjudications','appeals/:id/triage','account-support/lookup'],
  },
  coordinator:{GET:['turnstile','runs/:id','observer']},
  jobs:{GET:['readiness/database-identity'],POST:['readiness/transactional-email-key-compatibility']},
};
const roots={admin:'/api/admin/',public:'/api/',jobs:'/internal/',coordinator:'/api/admin/production-auth-acceptance/'};
const matchers=new Map();
for(const [key,methods] of Object.entries(routes)) for(const [method,paths] of Object.entries(methods))
  matchers.set(key+method,new RegExp('^'+roots[key]+'(?:'+paths.join('|').replaceAll(':id',uuid)+')$'));
const closed=status=>new Response(null,{status,headers:{'cache-control':'private, no-store'}});
const blocked=()=>{throw Error('restricted_background_fenced');};

export function allowedRoute(service,request) {
  const url=new URL(request.url);
  if (!Object.hasOwn(services,service) || url.origin!=='https://'+services[service][0] || url.hash
    || !matchers.get(service+request.method)?.test(url.pathname)) return false;
  const h=request.headers;
  if (h.has('cloudflare-workers-version-overrides') || h.has('cf-access-client-id') || h.has('cf-access-client-secret')
    || h.has('x-lythaus-acceptance-coordinator') || h.has('x-http-method-override')
    || service!=='jobs' && h.has('x-lythaus-readiness-token')
    || service!=='public' && h.has('authorization')) return false;
  if (service!=='jobs' && ((request.method!=='GET' || h.has('origin')) && h.get('origin')!==url.origin
    || h.has('sec-fetch-site') && !['same-origin','none'].includes(h.get('sec-fetch-site')))) return false;
  return true;
}

export function applicationEntry(service,handler,authority,roles) {
  return {
    async fetch(request,env,ctx) {
      if (!allowedRoute(service,request)) return closed(403);
      const provider=authority(env);
      const version={tag:env.WORKER_VERSION?.tag,id:env.WORKER_VERSION?.id};
      const routine=service==='admin' && request.method==='GET';
      let permit;
      try {
        const assertion=request.headers.get('cf-access-jwt-assertion');
        if(service==='admin') permit=await provider.administrator(assertion);
        if(!routine) permit=await provider.authorize(service,version,assertion);
      } catch (error) {
        const statuses={access_required:401,admin_role_required:403,admin_unavailable:503};
        if(service==='admin' && error instanceof AdminAccessFailure && Object.hasOwn(statuses,error.code))
          return Response.json({error:error.code},{status:statuses[error.code],headers:{'cache-control':'private, no-store'}});
        if(service==='admin' && permit && !routine)
          return Response.json({error:'protected_operation_unavailable'},{status:503,headers:{'cache-control':'private, no-store'}});
        return closed(403);
      }
      let uncertain=false;
      const active=()=>!uncertain && !request.signal.aborted && Date.now()+5000<permit.cutoff;
      const current=async()=>active() && (routine || await provider.current(permit.stamp,permit.cutoff)===true) && active();
      const id=crypto.randomUUID();
      try {
        if (!await current()) return closed(503);
        const pathname=new URL(request.url).pathname;
        if (['/api/auth/email','/api/auth/password/reset/request'].includes(pathname)) {
          const input=await request.clone().json();
          if (typeof input?.email!=='string' || !permit.mailPins.includes(await checksum(
            'lythaus:owner-mail:v1:'+version.tag+':'+input.email.trim().toLowerCase()))) return closed(403);
        }
        const scoped={};
        for (const [key,value] of Object.entries(env)) if (typeof value==='string' && key!=='OWNER_PIN') scoped[key]=value;
        scoped.WORKER_VERSION=env.WORKER_VERSION;
        scoped.ownerReadOnly=service==='coordinator';
        scoped.EXPECTED_HOSTNAMES=services[service][0];
        scoped.CORS_ALLOWED_ORIGINS='https://'+services[service][0];
        scoped.TRANSACTIONAL_EMAIL_DISPATCH_ENABLED='false';
        for (const [name,role] of Object.entries(services[service][1])) {
          scoped[name]=ownerDatabase(env[name],{role:roles[role],cutoff:permit.cutoff,signal:request.signal,current,
            readOnly:scoped.ownerReadOnly || (routine && role==='privacy'),
            adminRead:routine && role==='admin',
            uncertain(){uncertain=true;console.error(JSON.stringify({event:'owner_commit_uncertain',id,service,epoch:permit.epoch}));}});
        }
        const headers=new Headers(request.headers);
        if(service==='admin') {
          const read=async(name,ids=[])=>{
            if(!await current()) throw Error('report_fenced');
            const data=await env.OWNER_REPORTS.summary(name,ids,headers.get('cf-access-jwt-assertion'));
            if(!await current()) throw Error('report_fenced');
            return data;
          };
          scoped.ownerReports={activity:ids=>read('activity',ids),verification:()=>read('verification'),delivery:()=>read('delivery')};
        }
        headers.set('x-correlation-id',id);
        if (request.method!=='GET') {
          const key=headers.get('idempotency-key');
          if (key && !/^[a-zA-Z0-9._:-]{8,180}$/.test(key)) return closed(400);
          if (!key && !pathname.startsWith('/api/auth/')) return closed(400);
          if (key) {
            const claim=await checksum(JSON.stringify([permit.epoch,service,request.method,pathname,key]));
            if (!await provider.reserve(permit.stamp,permit.cutoff,'mutation',claim)) return closed(409);
          }
          if (!await current()) return closed(503);
        }
        if(service==='public' && permit.mail===true && pathname.startsWith('/api/auth/')) {
          scoped.TRANSACTIONAL_EMAIL_DISPATCH_ENABLED='true';
          scoped.TRANSACTIONAL_EMAIL_DISPATCH_QUEUE={
            async send(body) {
              if(typeof ctx?.waitUntil!=='function' || !await current() || Date.now()+35000>=permit.cutoff)
                throw Error('dispatch_fenced');
              const delivery=Promise.resolve(env.JOBS_COMPATIBILITY.deliver(body,
                headers.get('cf-access-jwt-assertion'),permit.stamp));
              ctx.waitUntil(delivery.catch(()=>console.error(JSON.stringify({event:'owner_dispatch_incomplete'}))));
              return delivery;
            },
          };
        }
        const result=await handler.fetch(new Request(request,{headers}),scoped);
        if (!await current()) return closed(503);
        const response=new Response(await result.arrayBuffer(),result);
        if (!await current()) return closed(503);
        response.headers.set('cache-control','private, no-store');
        response.headers.set('x-correlation-id',id);
        return response;
      } catch {return closed(503);}
    },
    queue(batch){batch.retryAll();},
    scheduled:blocked,
  };
}
