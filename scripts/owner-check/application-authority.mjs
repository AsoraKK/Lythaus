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
export class AdminAccessFailure extends Error {
  constructor(code) {
    super('owner_authority_denied');
    this.code=code;
  }
}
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

export async function existingMember(env,subject,allowed,run=transaction,routine=false) {
  const match=await checksum(Uint8Array.from(atob(hmacLookup(subject,env.ACCESS_SUBJECT_HMAC_KEY)),c=>c.charCodeAt(0)));
  check(allowed());
  return run(env.DB_ADMIN_FRESH,async client=>{
    await verifyOwnerReadSession(client,'pscale_api_llz7lfnin3rf',allowed,true);
    if(routine) {
      const found=await client.query(`SELECT membership.role FROM identity.admin_memberships membership
        JOIN identity.users principal ON principal.id=membership.user_id
        WHERE membership.access_subject_hmac=decode($1,'base64') AND membership.active
          AND membership.revoked_at IS NULL AND principal.deleted_at IS NULL
          AND (principal.status='active' OR (principal.status='locked' AND EXISTS (
            SELECT 1 FROM system.audit_events event WHERE event.action='identity.first_admin_bootstrapped'
            AND event.actor_id=membership.user_id AND event.target_type='admin_membership'
            AND event.target_id=membership.user_id)))`,[hmacLookup(subject,env.ACCESS_SUBJECT_HMAC_KEY)]);
      return allowed() && found.rowCount===1 && found.rows.length===1 && found.rows[0].role==='administrator';
    }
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
  async function human(assertion,audience,freshSince,explain) {
    if (typeof assertion!=='string' || !assertion || assertion.length>=16384) {
      if(explain) throw new AdminAccessFailure('access_required');
      throw Error('owner_authority_denied');
    }
    const request=new Request('https://admin.lythaus.co/',{headers:{'cf-access-jwt-assertion':assertion}});
    try {
      return await verify(request,{ACCESS_TEAM_DOMAIN:env.ACCESS_TEAM_DOMAIN,
        ACCESS_JWKS_URL:'https://'+env.ACCESS_TEAM_DOMAIN+'/cdn-cgi/access/certs',ACCESS_AUDIENCES:audience,
        ACCESS_RECOVERY_AUDIENCE:audience,freshSince});
    } catch (error) {
      if(explain && ['access_required','access_assertion_invalid','access_token_type_invalid',
        'access_subject_missing','access_email_missing'].includes(error.message)) throw new AdminAccessFailure('access_required');
      throw error;
    }
  }
  async function administrator(assertion) {
    try {
      const audience=env.ACCESS_AUDIENCES.split(',')[0];
      check(sha(audience) && uuid(env.WORKER_VERSION?.id) && /^[a-f0-9]{40}$/.test(env.WORKER_VERSION.tag));
      const identity=await human(assertion,audience,0,true);
      const cutoff=Math.min(identity.expiresAt,Date.now()+30000);
      const valid=()=>Number.isSafeInteger(cutoff) && Date.now()+5000<cutoff;
      if(!valid()) throw new AdminAccessFailure('access_required');
      const active=await member(env,identity.subject,valid,transaction,true);
      if(!valid()) throw new AdminAccessFailure('access_required');
      if(active!==true) throw new AdminAccessFailure('admin_role_required');
      return {cutoff,epoch:env.WORKER_VERSION.id};
    } catch(error) {
      if(error instanceof AdminAccessFailure) throw error;
      throw new AdminAccessFailure('admin_unavailable');
    }
  }
  async function authorize(service,version,assertion) {
    const pins=JSON.parse(env.OWNER_PIN);
    const adminAudience=env.ACCESS_AUDIENCES.split(',')[0];
    const object=await bucket.get(pointer);
    check(object?.size>0 && object.size<=8192 && object.version);
    const p=await object.json();
    const end=checkWindow(p,version,service,env.WORKER_VERSION,Date.now());
    const audience=['public','jobs'].includes(service)?p.appAudience:p.adminAudience;
    check(p.adminAudience===adminAudience && p.ownerPin===pins.ownerPin
      && p.appAudience===pins.appAudience && pins.mailPins.every((pin,i)=>p.mailPins[i]===pin)
      && pins.mailPins.length===2 && p.mailboxProofDigest===pins.mailboxProofDigest && sha(p.mailboxProofDigest));
    const identity=await human(assertion,audience,Math.ceil(epoch(p.authorizedAt)/1000),false);
    check(await checksum('lythaus:owner-panel:v1:'+p.sha+':'+identity.email.toLowerCase())===p.ownerPin);
    const cutoff=Math.min(end,identity.expiresAt);
    const allowed=()=>Date.now()+5000<cutoff;
    check(await member(env,identity.subject,allowed) && allowed() && await current(object.version,cutoff));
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
  return {current,authorize,administrator,reserve};
}
