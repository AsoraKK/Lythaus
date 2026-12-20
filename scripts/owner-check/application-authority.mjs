import { transactionWithVerifiedFailureCleanup as transaction } from '@lythaus/db';
import { hmacLookup } from '@lythaus/security';
import { verifiedHumanAccessIdentity } from '../../apps/lythaus-admin-api/src/solo-recovery/human-access.ts';
import { SUBJECT_DIAGNOSTIC_SQL } from '../../apps/lythaus-admin-api/src/solo-recovery/subject-diagnostic.ts';
import { verifyOwnerReadSession } from '../../apps/lythaus-admin-api/src/owner-check.ts';

export async function checksum(value) {
  const data=typeof value==='string'?new TextEncoder().encode(value):value;
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),b=>b.toString(16).padStart(2,'0')).join('');
}

const pointer='restricted-application/current.json';
const sha=x=>typeof x==='string' && /^[a-f0-9]{64}$/.test(x) && !/^0+$/.test(x);
const uuid=x=>typeof x==='string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x);
const check=value=>{if(!value) throw Error('owner_authority_denied');};
const epoch=x=>typeof x==='string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(x)
  && new Date(x).toISOString()===x ? Date.parse(x):NaN;

export function checkWindow(policy,version,service,admin,now) {
  const p=policy, until=epoch(p.expiresAt), from=epoch(p.authorizedAt);
  check(['admin','public','coordinator','jobs'].includes(service)
    && p.scope==='owner_only_new_core' && p.publicTraffic===false && p.ownerTestingOnly===true
    && p.independentRecovery==='OUTSTANDING' && p.successorRestored===false && p.acceptSuccessorRisk===true
    && p.database==='87dbkhprjh30' && p.branch==='xwkb9quljkzd' && /^[a-z0-9]{12}$/.test(p.successorId)
    && p.ordinaryDelivery===false && p.ordinaryBackground===false && p.enabled===true
    && from<=now && now+5000<until && epoch(p.successorStartedAt)<=from
    && until<=epoch(p.successorStartedAt)+28800000 && until<epoch(p.successorExpiresAt)
    && sha(p.releaseDigest) && sha(p.ownerPin) && sha(p.adminAudience) && sha(p.appAudience)
    && p.adminAudience!==p.appAudience && /^[a-f0-9]{40}$/.test(p.sha)
    && version.tag===p.sha && admin.tag===p.sha && Object.keys(p.versions).sort().join(',')==='admin,coordinator,jobs,public'
    && Object.values(p.versions).every(uuid) && new Set(Object.values(p.versions)).size===4
    && p.versions[service]===version.id && p.versions.admin===admin.id
    && Array.isArray(p.mailPins) && p.mailPins.length===2 && p.mailPins.every(sha)
    && new Set(p.mailPins).size===2);
  return until;
}

export async function existingMember(env,subject,allowed,run=transaction) {
  const match=await checksum(Uint8Array.from(atob(hmacLookup(subject,env.ACCESS_SUBJECT_HMAC_KEY)),c=>c.charCodeAt(0)));
  check(allowed());
  return run(env.DB_ADMIN_FRESH,async client=>{
    await verifyOwnerReadSession(client,'pscale_api_llz7lfnin3rf',allowed,true);
    const result=await client.query(SUBJECT_DIAGNOSTIC_SQL);
    const r=result.rows[0];
    return allowed() && result.rowCount===1 && result.rows.length===1 && r.binding_checksum===match
      && r.role==='administrator' && r.active===true && r.revoked===false && r.principal_deleted===false
      && r.principal_status==='locked' && r.bootstrap_principal===true;
  });
}

export function authority(env,verify=verifiedHumanAccessIdentity,member=existingMember) {
  const bucket=env.AUDIT_ARCHIVE;
  async function current(stamp,cutoff) {
    if (!Number.isSafeInteger(cutoff) || Date.now()+5000>=cutoff || !stamp) return false;
    const object=await bucket.head(pointer);
    return object?.version===stamp && Date.now()+5000<cutoff;
  }
  async function authorize(service,version,assertion,report=false) {
    const object=await bucket.get(pointer);
    check(object?.size>0 && object.size<=8192 && object.version);
    const p=await object.json();
    const end=checkWindow(p,version,service,env.WORKER_VERSION,Date.now());
    check(!report || service==='public');
    const audience=!report && ['public','jobs'].includes(service)?p.appAudience:p.adminAudience;
    const pins=JSON.parse(env.OWNER_PIN);
    check(p.adminAudience===env.ACCESS_AUDIENCES.split(',')[0] && p.ownerPin===pins.ownerPin
      && p.appAudience===pins.appAudience && pins.mailPins.every((pin,i)=>p.mailPins[i]===pin)
      && pins.mailPins.length===2 && p.mailboxProofDigest===pins.mailboxProofDigest && sha(p.mailboxProofDigest)
      && typeof assertion==='string' && assertion.length>0 && assertion.length<16384);
    const request=new Request('https://admin.lythaus.co/',{headers:{'cf-access-jwt-assertion':assertion}});
    const identity=await verify(request,{ACCESS_TEAM_DOMAIN:env.ACCESS_TEAM_DOMAIN,
      ACCESS_JWKS_URL:'https://'+env.ACCESS_TEAM_DOMAIN+'/cdn-cgi/access/certs',ACCESS_AUDIENCES:audience,
      ACCESS_RECOVERY_AUDIENCE:audience,freshSince:Math.ceil(epoch(p.authorizedAt)/1000)});
    check(await checksum('lythaus:owner-panel:v1:'+p.sha+':'+identity.email.toLowerCase())===p.ownerPin);
    const cutoff=Math.min(end,identity.expiresAt);
    const allowed=()=>Date.now()+5000<cutoff;
    check(await member(env,identity.subject,allowed) && await current(object.version,cutoff));
    return {stamp:object.version,cutoff,mailPins:p.mailPins,epoch:p.releaseDigest,from:p.authorizedAt,
      mail:p.allowTestMail===true && sha(p.mailboxProofDigest)};
  }
  async function reserve(stamp,cutoff,kind,digest) {
    check(['dispatch','mutation'].includes(kind) && sha(digest) && await current(stamp,cutoff));
    const path='restricted-application/claims/'+kind+'/'+digest+'.json';
    const saved=await bucket.put(path,JSON.stringify({stamp,at:new Date().toISOString(),state:'reserved'}),
      {onlyIf:{etagDoesNotMatch:'*'}});
    return Boolean(saved) && await current(stamp,cutoff);
  }
  return {current,authorize,reserve};
}
