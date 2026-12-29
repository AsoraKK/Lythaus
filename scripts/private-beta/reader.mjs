import { decodeCursor, encodeCursor } from '@lythaus/contracts';
import { ownerDatabase } from '@lythaus/db';
import { discoveryFeed } from '../../apps/lythaus-public-api/src/index.ts';

const origin='https://app.lythaus.co';
const session='/api/beta/session';
const discovery='/api/feed/discover';
const headers={
  'cache-control':'private, no-store',
  'cross-origin-resource-policy':'same-origin',
  'x-content-type-options':'nosniff',
};
const closed=status=>new Response(null,{status,headers});

// A small, isolate-local backstop, independent of the signed Access gate.
// Retain only recent timestamps and an in-flight count per opaque subject.
const subjects=new Map();
function reserve(key) {
  const now=Date.now();
  for(const [id,bucket] of subjects) {
    while(bucket.times.length && bucket.times[0]<=now-60000) bucket.times.shift();
    if(!bucket.times.length && !bucket.busy) subjects.delete(id);
  }
  if(!subjects.has(key) && subjects.size>=128) return;
  const bucket=subjects.get(key) ?? {times:[],busy:0};
  if(bucket.times.length>=30 || bucket.busy>=2) return;
  subjects.set(key,bucket);
  bucket.times.push(now);
  bucket.busy++;
  return ()=>{ bucket.busy--; };
}

function validPage(url) {
  const params=url.searchParams;
  if(url.search.length>384 || [...params.keys()].some(key=>key!=='limit' && key!=='cursor')
    || params.getAll('limit').length!==1 || !/^(?:[1-9]|1\d|2[0-5])$/.test(params.get('limit'))) return false;
  if(!params.has('cursor')) return true;
  const value=params.get('cursor');
  if(params.getAll('cursor').length!==1 || !/^[A-Za-z0-9_-]{1,256}$/.test(value)) return false;
  try {
    const page=decodeCursor(value);
    return encodeCursor(page)===value && new Date(page.timestamp).toISOString()===page.timestamp;
  } catch { return false; }
}

// The enclosing Worker has already verified the signed Access assertion.
// No browser credentials are forwarded to the guest feed.
export async function betaReader(request,env,permit,dependencies={}) {
  const url=new URL(request.url);
  if(request.method!=='GET' || ![session,discovery].includes(url.pathname)) return closed(404);
  const h=request.headers;
  if(url.origin!==origin || url.hash || h.has('authorization') || h.has('x-http-method-override')
    || (!h.has('origin') && !h.has('sec-fetch-site'))
    || (h.has('origin') && h.get('origin')!==origin)
    || (h.has('sec-fetch-site') && h.get('sec-fetch-site')!=='same-origin')) return closed(403);
  if(url.pathname===session ? url.search : !validPage(url)) return closed(400);
  const {cutoff,subjectKey}=permit ?? {};
  if(!Number.isSafeInteger(cutoff) || cutoff>8640000000000000 || typeof permit.current!=='function'
    || typeof subjectKey!=='string' || !/^[a-f0-9]{64}$/.test(subjectKey)) return closed(403);
  let uncertain=false;
  const open=()=>!uncertain && !request.signal.aborted && Date.now()+5000<cutoff;
  const current=async()=>open() && await permit.current()===true && open();
  if(!open()) return closed(403);
  const release=reserve(subjectKey);
  if(!release) return new Response(null,{status:429,headers:{...headers,'retry-after':'60'}});
  try {
    if(!await current()) return closed(403);
    if(url.pathname===session) return Response.json({active:true,expiresAt:new Date(cutoff).toISOString()},{headers});
    const db=ownerDatabase(env.DB_APP_FRESH,{
      role:'pscale_api_ewk14m4mlqyx',readOnly:true,cutoff,current,signal:request.signal,
      uncertain(){uncertain=true;},
    });
    // Avoid the public router's counter writes, personalized routes and tag search.
    const read=dependencies.discoveryFeed ?? discoveryFeed;
    const page=await read(new Request(url,{signal:request.signal}),{DB_APP_FRESH:db});
    if(!await current()) return closed(403);
    if(page.status!==200 || !page.headers.get('content-type')?.startsWith('application/json')) return closed(503);
    return new Response(page.body,{headers:{...headers,'content-type':'application/json; charset=utf-8'}});
  } catch {
    return closed(503);
  } finally {
    release();
  }
}
