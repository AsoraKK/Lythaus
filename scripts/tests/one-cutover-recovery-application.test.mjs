import assert from 'node:assert/strict';
import test from 'node:test';
import { randomBytes, randomUUID } from 'node:crypto';
import {generateKeyPair, SignJWT} from 'jose';
import {verifiedHumanAccessIdentity, verifyHumanAccessAssertionWithKeySet} from '../../apps/lythaus-admin-api/src/solo-recovery/human-access.ts';
import { uuidv7 } from '@lythaus/security';
import { publishCommittedEmailDispatch } from '../../apps/lythaus-public-api/src/auth-email-dispatch-queue.ts';
import { authority,checkWindow,checksum } from '../owner-check/application-authority.mjs';
import { allowedRoute,applicationEntry } from '../owner-check/application-entry.mjs';
import { deliverOnce } from '../owner-check/controlled-mail.mjs';
import { inlineDigest,inlineBytes,reassessment,releaseContext,reviewInline,priorDigest } from '../ci/new-core-inline-review.mjs';
import { registeredReview } from '../ci/new-core-review-evidence.mjs';
import { ownerSession } from '../../packages/db/src/restricted-session.ts';
import { capacityLogins } from '../ci/new-core-physical-capacity-budget.mjs';
import { reviewedSuccessor } from '../ci/new-core-owner-review.mjs';
import { renderTransactionalEmail } from '../../packages/contracts/src/transactional-email.ts';

test('scheduled refresh requires an explicit scoped decision, exact interval and matching metadata',()=>{
  const checkpoint={"id":"r1xiwtlstl6h","source":"xwkb9quljkzd","main":"main","started":"2026-12-20T20:00:07.979Z","completed":"2026-12-20T20:01:10.036Z","expires":"2026-12-22T20:00:07.485Z","bytes":9315593,"logicalBytes":51567208,"volume":27917287424,"state":"success","required":true,"protected":false,"emergency":false,"deleted":null};
  const history={run:50636675247,verifiedAt:'2026-12-20T14:24:00.000Z',replacement:{id:'j7z5mg1ow3t9'}};
  const plan={successorId:checkpoint.id,successorRestored:false,application:true,ownerTestingOnly:true,
    publicTraffic:false,acceptSuccessorRisk:true,approvedAt:'2026-12-20T22:20:00.000Z',expiresAt:'2026-12-20T23:00:00.000Z'};
  const decision={nativeRun:history.run,prior:history.replacement.id,checkpoint,database:'87dbkhprjh30',
    branch:'xwkb9quljkzd',unrestored:true,ownerOnly:true,authorizedAt:plan.approvedAt,expiresAt:plan.expiresAt};
  plan.recoveryDecisionDigest=inlineDigest(decision);
  assert.deepEqual(reviewedSuccessor(history,plan).replacement,checkpoint);
  const next={...checkpoint,id:'test12345678',started:'2026-12-21T08:00:00.000Z',
    completed:'2026-12-21T08:01:00.000Z',expires:'2026-12-23T08:00:00.000Z'};
  const fresh={...plan,scheduledCheckpoint:next,successorId:next.id,successorStartedAt:next.started,
    successorExpiresAt:next.expires,approvedAt:'2026-12-21T08:30:00.000Z',expiresAt:'2026-12-21T10:00:00.000Z',additionalCostUSD:0};
  const renew=(meta=next,p={})=>reviewedSuccessor(history,{...fresh,scheduledCheckpoint:meta,
    recoveryDecisionDigest:inlineDigest({...decision,checkpoint:meta,prior:checkpoint.id,additionalCostUSD:0,
      authorizedAt:fresh.approvedAt,expiresAt:fresh.expiresAt}),...p});
  assert.deepEqual(renew().replacement,next);
  assert.throws(()=>reviewedSuccessor(history,fresh));
  for(const patch of [{required:false},{protected:true},{deleted:'yesterday'},{emergency:true},{source:'vqa2g2xc9wsl'},
    {id:checkpoint.id},{bytes:0},{volume:0},{state:'pending'},{completed:'2026-12-21T08:45:00.000Z'}])
    assert.throws(()=>renew({...next,...patch}));
  for(const patch of [{additionalCostUSD:1},{acceptSuccessorRisk:false},{successorRestored:true},{publicTraffic:true}])
    assert.throws(()=>renew(next,patch));
  assert.equal(history.replacement.id,'j7z5mg1ow3t9');
  for(const patch of [{successorId:history.replacement.id},{successorId:'aaaaaaaaaaaa'},{publicTraffic:true},
    {acceptSuccessorRisk:false},{successorRestored:true},{recoveryDecisionDigest:inlineDigest({...decision,unrestored:false})},
    {approvedAt:'2026-12-20T22:20:01.000Z'},{expiresAt:'2026-12-20T23:00:01.000Z'}])
    assert.throws(()=>reviewedSuccessor(history,{...plan,...patch}));
  const expiresAt='2026-12-21T04:00:08.000Z';
  assert.throws(()=>reviewedSuccessor(history,{...plan,expiresAt,recoveryDecisionDigest:inlineDigest({...decision,expiresAt})}));
});

test('protected template links use only same-origin account pages with fragment tokens',()=>{
  for(const [purpose,path] of [['verification','verify-email'],['password_reset','reset-password']]){
    const url='https://app.lythaus.co/'+path;
    const input={purpose,token:'t'.repeat(42),verificationBaseUrl:url,resetBaseUrl:url,restrictedOwner:true};
    const expected=url+'#token='+input.token;
    const message=renderTransactionalEmail(input);
    assert.ok(message.html.includes(expected) && message.text.includes(expected));
    assert.throws(()=>renderTransactionalEmail({...input,restrictedOwner:false}));
    assert.throws(()=>renderTransactionalEmail({...input,acceptanceContext:'context'}));
    const publicUrl='https://lythaus.co/'+path;
    assert.throws(()=>renderTransactionalEmail({...input,verificationBaseUrl:publicUrl,resetBaseUrl:publicUrl}));
  }
});

const h='a'.repeat(64),sha='b'.repeat(40),email='owner@example.org',team='team.cloudflareaccess.com';
const versions={admin:randomUUID(),public:randomUUID(),jobs:randomUUID(),coordinator:randomUUID()};
const version=key=>({id:versions[key],tag:sha});
const t=ms=>new Date(Date.now()+ms).toISOString();
const base={enabled:true,scope:'owner_only_new_core',ownerTestingOnly:true,publicTraffic:false,
  successorRestored:false,acceptSuccessorRisk:true,independentRecovery:'OUTSTANDING',database:'87dbkhprjh30',
  successorId:'abcdefghijkl',branch:'xwkb9quljkzd',successorExpiresAt:t(200000),successorStartedAt:t(-180000),
  authorizedAt:t(-30000),expiresAt:t(110000),adminAudience:h,appAudience:'c'.repeat(64),releaseDigest:h,
  ownerPin:await checksum('lythaus:owner-panel:v1:'+sha+':'+email),mailboxProofDigest:h,versions,sha,ordinaryDelivery:false,
  ordinaryBackground:false,mailPins:await Promise.all([email,'other@example.org'].map(s=>checksum('lythaus:owner-mail:v1:'+sha+':'+s)))};

function make(policy=base) {
  const reservations=new Set();
  const bucket={
    active:'a',
    async get(){return {version:this.active,size:1024,json:async()=>policy};},
    async head(){return {version:this.active};},
    async put(k,_,o){
      assert.deepEqual(o,{onlyIf:{etagDoesNotMatch:'*'}});
      if(reservations.has(k)) return null;
      reservations.add(k);
      return {version:'new'};
    },
  };
  const env={WORKER_VERSION:version('admin'),OWNER_PIN:JSON.stringify({ownerPin:base.ownerPin,mailPins:base.mailPins,
    appAudience:base.appAudience,mailboxProofDigest:base.mailboxProofDigest}),AUDIT_ARCHIVE:bucket,
    ACCESS_AUDIENCES:h,ACCESS_TEAM_DOMAIN:team};
  const provider=authority(env,async(req,config)=>{
    if(req.headers.get('cf-access-jwt-assertion')!=='signed' || config.ACCESS_RECOVERY_AUDIENCE!==base.appAudience)
      throw Error('invalid');
    return {email,subject:'enrolled',expiresAt:Date.now()+90000};
  },async(_,sub,allowed)=>sub==='enrolled'&&allowed());
  return {bucket,env,provider};
}

test('Admin reads require a current human session and membership, independently of testing and releases',async()=>{
  const {privateKey,publicKey}=await generateKeyPair('RS256');
  const now=Math.floor(Date.now()/1000);
  const token=(overrides={})=>new SignJWT({email,sub:'enrolled',type:'app',aud:h,iss:'https://'+team,
    iat:now-1,exp:now+300,...overrides}).setProtectedHeader({alg:'RS256'}).sign(privateKey);
  const signed=await token();
  const verify=(request,config)=>verifiedHumanAccessIdentity(request,config,(value,options)=>
    verifyHumanAccessAssertionWithKeySet(value,options,async()=>publicKey));
  const {env,bucket}=make();
  env.DB_ADMIN_FRESH={};
  env.DB_PRIVACY_FRESH={};
  let lookups=0,served=0,policy=base,member=true,reads=0;
  const get=async()=>{reads++;return {version:'a',size:1024,json:async()=>policy};};
  bucket.get=get;
  const entry=applicationEntry('admin',{fetch:async(_,scope)=>{
    assert.equal(ownerSession(scope.DB_ADMIN_FRESH).window.adminRead,true);
    assert.equal(ownerSession(scope.DB_PRIVACY_FRESH).window.readOnly,true);
    assert.equal(scope.TRANSACTIONAL_EMAIL_DISPATCH_ENABLED,'false');
    served++;
    return Response.json({status:'ok'});
  }},e=>authority(e,verify,async(_,subject,allowed,run,routine)=>{
      lookups++;
      assert.equal(routine,true);
      if(subject!=='enrolled') return false;
      if(member instanceof Error) throw member;
      return member;
    }),capacityLogins());
  async function request(value,status,reason,path='health',headers={}) {
    const response=await entry.fetch(new Request('https://admin.lythaus.co/api/admin/'+path,
      {headers:{...(value?{'cf-access-jwt-assertion':value}:{}),...headers}}),env);
    assert.equal(response.status,status);
    assert.equal(response.headers.get('cache-control'),'private, no-store');
    if(status===200) assert.deepEqual(await response.json(),{status:'ok'});
    else if(reason) assert.deepEqual(await response.json(),{error:reason});
    else assert.equal(await response.text(),'');
  }
  for(const patch of [{expiresAt:t(-5000)},{authorizedAt:t(30000)},{enabled:false},
    {versions:{...versions,admin:randomUUID()}},{sha:'e'.repeat(40),ownerPin:'d'.repeat(64)}]) {
    policy={...base,...patch};
    await request(signed,200);
    await request(null,401,'access_required');
    await request('invalid',401,'access_required');
    await request(signed,200,null,'moderation/cases');
  }
  assert.equal(reads,0);
  assert.equal(lookups,10);
  await request(await token({sub:'different',email:'someone@example.org'}),403,'admin_role_required');
  await request(await token({aud:base.appAudience}),401,'access_required');
  await request(await token({exp:now-1}),401,'access_required');
  await request(await token({exp:now+3}),401,'access_required');
  await request(await token({aud:[h,base.appAudience]}),401,'access_required');
  await request(await token({common_name:'service'}),401,'access_required');
  await request(signed,403,null,'health',{'cloudflare-workers-version-overrides':'forbidden'});
  bucket.get=async()=>null;
  await request(signed,200);
  bucket.get=async()=>{throw Error('storage failure');};
  await request(signed,200);
  env.WORKER_VERSION={id:randomUUID(),tag:'d'.repeat(40)};
  delete env.OWNER_PIN;
  await request(signed,200);
  bucket.get=get;
  policy=base;
  await request(null,401,'access_required');
  await request(await token({iat:now-100}),200);
  assert.equal(lookups,15);
  member=false;
  await request(signed,403,'admin_role_required');
  member=Error('private database error');
  await request(signed,503,'admin_unavailable');
  member=true;
  bucket.active='changed';
  await request(signed,200);
  assert.equal(served,15);
  bucket.active='a';
  await request(signed,200);
  assert.equal(lookups,19);
  assert.equal(served,16);
  const denied=await entry.fetch(new Request('https://admin.lythaus.co/api/admin/moderation/cases/'+randomUUID()+'/decision',
    {method:'POST',headers:{'cf-access-jwt-assertion':signed,origin:'https://admin.lythaus.co','idempotency-key':randomUUID()}}),env);
  assert.equal(denied.status,503);
  assert.deepEqual(await denied.json(),{error:'protected_operation_unavailable'});
  assert.equal(served,16);
});

test('a replaced bucket pointer cannot change staged mail or identity scope',async()=>{
  for(const patch of [{appAudience:'d'.repeat(64)},{ownerPin:'e'.repeat(64)},{mailPins:[h,base.mailPins[1]]},
    {mailboxProofDigest:'f'.repeat(64)}]) {
    const {bucket,provider}=make();
    bucket.get=async()=>({version:bucket.active,size:1024,json:async()=>({...base,...patch})});
    await assert.rejects(provider.authorize('public',version('public'),'signed'),/denied/);
  }
});

test('all four physical versions require the trusted current epoch and finite checkpoint',()=>{
  for(const service of Object.keys(versions)){
    const open=p=>checkWindow(p,version(service),service,version('admin'),Date.now());
    assert.ok(open(base)>Date.now());
    for (const patch of [{enabled:false},{publicTraffic:true},{successorRestored:true},{ordinaryDelivery:true},
      {ordinaryBackground:true},{branch:'wrong'},{expiresAt:t(4000)},{expiresAt:base.successorExpiresAt},
      {authorizedAt:t(20000)},{successorStartedAt:t(-28800000)},{versions:{...versions,[service]:randomUUID()}}])
      assert.throws(()=>open({...base,...patch}),/authority_denied/);
  }
});

test('real application dispatcher excludes alternate ingress, unapproved addresses, replay and background events',async()=>{
  const {bucket,provider}=make();
  let count=0;
  const entry=applicationEntry('public',{async fetch(req,env){
    count++;
    assert.equal(env.EMAIL,undefined);
    assert.equal(env.AUDIT_ARCHIVE,undefined);
    assert.equal(env.OWNER_AUTHORITY,undefined);
    assert.equal(env.TRANSACTIONAL_EMAIL_DISPATCH_ENABLED,'false');
    assert.equal(ownerSession(env.DB_APP_FRESH).window.role,capacityLogins().runtime);
    assert.throws(()=>env.DB_APP_FRESH.connectionString,/unmanaged_connection/);
    return Response.json({ok:true});
  }},()=>provider,capacityLogins());
  const origin='https://app.lythaus.co';
  const request=(path='auth/email',address=email,headers={},method='POST')=>new Request(origin+'/api/'+path,
    {method,headers:{origin,'cf-access-jwt-assertion':'signed','idempotency-key':'unique-001',...headers},
      body:method==='GET'?undefined:JSON.stringify({email:address})});
  const env={WORKER_VERSION:version('public'),DB_APP_FRESH:{},EMAIL:{},AUDIT_ARCHIVE:{}};
  const run=async r=>(await entry.fetch(r,env)).status;
  for (const h of [{'cf-access-jwt-assertion':'unsigned'},{origin:'https://different.invalid'},
    {'cf-access-client-secret':'no'},{'cloudflare-workers-version-overrides':'no'}])
    assert.equal(await run(request('auth/email',email,h)),403);
  assert.equal(await run(request('auth/email','third@example.org')),403);
  for(const path of ['admin/bootstrap/first-administrator','internal/readiness','media/uploads','auth/email/other'])
    assert.equal(await run(request(path)),403);
  assert.equal(await run(request()),200);
  assert.equal(await run(request()),409);
  assert.equal(count,1);
  const old=await provider.authorize('public',env.WORKER_VERSION,'signed');
  bucket.active='replacement';
  assert.equal(await provider.current(old.stamp,old.cutoff),false);
  assert.equal(allowedRoute('admin',request('admin/users',email,{},'GET')),false);
  assert.throws(()=>entry.scheduled(),/background_fenced/);
  let retry=0;entry.queue({retryAll:()=>retry++});assert.equal(retry,1);
});

test('owner routes cover application writes and keep enrollment and arbitrary delivery inaccessible',()=>{
  const id=randomUUID();
  const route=(service,method,path)=>{
    const origin=service==='public'?'https://app.lythaus.co':'https://admin.lythaus.co';
    return allowedRoute(service,new Request(origin+'/api/'+path,{method,headers:{origin}}));
  };
  for (const [method,path] of [['POST','posts'],['GET','custom-feeds/'+id+'/items'],['PATCH','users/me'],
    ['POST','posts/'+id+'/reactions'],['DELETE','posts/'+id+'/reactions'],['GET','feed/discover']])
    assert.ok(route('public',method,path));
  for (const [method,path] of [['GET','health'],['GET','users/search'],['POST','moderation/cases/'+id+'/decision'],
    ['GET','appeals/'+id+'/evidence'],['POST','appeals/'+id+'/triage']]) assert.ok(route('admin',method,'admin/'+path));
  for (const path of ['bootstrap','users','waitlist/'+id+'/invite','users/'+id+'/resend-verification','privacy/legal-holds'])
    assert.equal(route('admin','POST','admin/'+path),false);
});

test('one controlled Jobs call survives the intake timeout and still checks the original window',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const origin='https://app.lythaus.co';
  for(const stop of [false,true]) {
    const {provider,bucket}=make({...base,allowTestMail:true});
    const started=Promise.withResolvers(),resume=Promise.withResolvers(),pending=[];
    let calls=0,sends=0;
    const entry=applicationEntry('public',{async fetch(req,env){
      const state=await publishCommittedEmailDispatch(env,uuidv7());
      return Response.json({state});
    }},()=>provider,capacityLogins());
    const env={WORKER_VERSION:version('public'),DB_APP_FRESH:{},
      TRANSACTIONAL_EMAIL_ENCRYPTION_KEY_V1:randomBytes(32).toString('base64'),
      JOBS_COMPATIBILITY:{async deliver(message,assertion,stamp){
        calls++;
        started.resolve();
        await resume.promise;
        const permit=await provider.authorize('jobs',version('jobs'),assertion);
        if(stamp!==permit.stamp) throw Error('dispatch_fenced');
        await deliverOnce(provider,permit,version('jobs'),message.outboxId,
          {from:{email:'no-reply@mail.lythaus.co'},to:email},async()=>{sends++;return {messageId:'fixture'};});
      }}};
    const request=new Request(origin+'/api/auth/email',{method:'POST',
      headers:{origin,'cf-access-jwt-assertion':'signed'},body:JSON.stringify({email})});
    const response=entry.fetch(request,env,{waitUntil:p=>pending.push(p)});
    await Promise.race([started.promise,response.then(()=>assert.fail('Jobs call did not start'))]);
    t.mock.timers.tick(3000);
    assert.deepEqual(await (await response).json(),{state:'deferred'});
    assert.equal(pending.length,1);
    assert.equal(sends,0);
    if(stop) bucket.active='stopped';
    resume.resolve();
    await Promise.all(pending);
    assert.equal(calls,1);
    assert.equal(sends,stop?0:1);
  }
});

test('scoped mail reserves one effect, rejects stale or wrong recipients and never retries an unknown send',async()=>{
  const {bucket,provider}=make();
  const p={...await provider.authorize('public',version('public'),'signed'),mail:true};
  let deliveries=0;
  const deliver=(permit,to,id,send=async()=>{deliveries++;return {messageId:'fixture'};})=>deliverOnce(
    provider,permit,version('jobs'),id,{to,from:{email:'no-reply@mail.lythaus.co'}},send);
  for(const change of [{mail:false},{cutoff:Date.now()+29000},{stamp:'closed'}])
    await assert.rejects(deliver({...p,...change},email,'one'),/denied/);
  await assert.rejects(deliver(p,'outside@example.org','one'),/denied/);
  const pair=await Promise.allSettled([deliver(p,email,'one'),deliver(p,email,'one')]);
  assert.equal(pair.filter(r=>r.status==='fulfilled').length,1);
  await assert.rejects(deliver(p,email,'two',async()=>{deliveries++;throw Error('unavailable');}),/uncertain/);
  await assert.rejects(deliver(p,email,'two'),/denied/);
  bucket.active='stop';
  await assert.rejects(deliver(p,email,'three'),/denied/);
  assert.equal(deliveries,2);
});

test('review digest binds executable inputs without a commit or dispatch cycle',()=>{
  const prior=reassessment();
  assert.equal(registeredReview().openBlockers,7);assert.equal(prior.review.openBlockers,6);
  assert.equal(prior.review.humanApproval,false);assert.deepEqual(prior.closed,['B01']);
  assert.equal(inlineBytes({z:1,a:'abc'}).toString(),'{"a":"abc","z":1}\n');
  const plan={...base,application:true,auditRunId:11,restrictedStageRunId:12,accessServiceDigest:h,stageAuditDigest:h,
    auditDigest:h,credentialDigest:h,routeDigest:h,capacityDigest:h,recoveryDecisionDigest:h,approvedAt:t(5000),
    candidates:Object.values(versions).map(id=>({id,module:h,settings:h}))};
  const findings=prior.open.map(id=>({id,finding:'fixture finding',evidenceSha256:h}));
  const disposition=prior.open.map(id=>({id,status:'OPEN',reason:'unverified'}));
  const review={...prior.review,reviewedAt:t(-1000),priorDigest,contextDigest:releaseContext(plan),
    findingsSha256:inlineDigest(findings),dispositionSha256:inlineDigest(disposition)};
  const verify=(change={},r=review)=>reviewInline({review:r,findings,disposition},
    {...plan,releaseRunId:13,reviewDigest:inlineDigest(r),...change});
  assert.deepEqual(verify(),{review,openBlockers:6,activationAuthorized:false});
  assert.throws(()=>verify({sha:'f'.repeat(40)}),/lineage/);
  assert.throws(()=>verify({auditRunId:12}),/target/);
  assert.throws(()=>verify({successorId:'abcdefghijkx'}),/lineage/);
  assert.throws(()=>verify({},{...review,openBlockers:0}),/count/);
  assert.throws(()=>verify({},{...review,humanApproval:true}),/lineage/);
  findings[0].finding='edited';
  assert.throws(()=>verify(),/content/);
});
