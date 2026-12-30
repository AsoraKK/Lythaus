import assert from 'node:assert/strict';
import {after, mock, test} from 'node:test';
import {createHash, randomBytes} from 'node:crypto';
import pg from 'pg';
import {exportJWK,exportPKCS8,generateKeyPair,SignJWT} from 'jose';
import * as db from '@lythaus/db';
import * as observability from '@lythaus/observability';
import {uuidv7,hmacLookup} from '@lythaus/security';
import {createTransactionalEmailDispatchMessage} from '../../../packages/security/src/transactional-email-dispatch.ts';
import {verifyIsolatedMail} from '../../../scripts/member-release/release.mjs';
import {textSafetyFixture} from '../../../scripts/tests/member-text-safety.mjs';
import {checkPublicText} from '../../../packages/authenticity/src/text-publication.ts';
import {createOpenAIModerationProvider} from '../../../packages/authenticity/src/openai-moderation.ts';
import {waitlistReads,waitlistUpdates,auditAppends,verifyAdminWaitlist} from '../../../scripts/ci/new-core-release-catalog.mjs';

// Run this suite with its own database and mailbox via scripts/member-release/test.sh.
const connectionString=process.env.PLANETSCALE_PG17_TEST_DATABASE_URL;
const target=new URL(connectionString??'file:///missing');
if (!['localhost','127.0.0.1'].includes(target.hostname) || target.pathname!=='/lythaus_auth_test_member') {
  throw Error('Requires a dedicated local disposable member database');
}
const random=()=>randomBytes(32).toString('base64');
const localAdmin='member_admin_'+randomBytes(6).toString('hex');
const pool=new pg.Pool({connectionString,ssl:false,max:12});
const sql=(text,params)=>pool.query(text,params);
const failures=[];
const logs=[];
const deliveries=[];
const notifications=[];
after(async()=>{await pool.end();});

async function transaction(binding,work) {
  const role=binding.role;
  assert.ok(['lythaus_runtime','lythaus_jobs',localAdmin].includes(role));
  const client=await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL ROLE '+role);
    const result=await work(client);
    const commit=await client.query('COMMIT');
    assert.equal(commit.command,'COMMIT');
    return result;
  } catch(error) {
    failures.push([error.code,error.constraint,error.table,error.code==='42501'?error.message:undefined]);
    await client.query('ROLLBACK');
    throw error;
  } finally {client.release();}
}
mock.module('@lythaus/db',{namedExports:{...db,transaction,
  query:(binding,text,values)=>transaction(binding,client=>client.query(text,values))}});
mock.module('@lythaus/observability',{namedExports:{...observability,logEvent:event=>logs.push(event)}});
const {default:application}=await import('../src/index.ts');
const {default:control}=await import('../../lythaus-admin-api/src/index.ts');
const {addOwnerWaitlistContact,issueInvitation,invitationStates}=await import('../src/invitation-codes.ts');
const {invitationTransition}=await import('../../lythaus-admin-api/src/invitation-authority.ts');
const {dispatchTransactionalEmailQueueMessage,relayTransactionalEmailOutbox}=
  await import('../../lythaus-jobs/src/transactional-email-runtime.ts');
const ownerId=uuidv7();
const ownerSubject=uuidv7();
const ownerAddress='owner@example.test';
const {privateKey,publicKey}=await generateKeyPair('ES256',{extractable:true});
const access=await generateKeyPair('RS256',{extractable:true});
const audience=randomBytes(32).toString('hex');
const domain='tenant.cloudflareaccess.com';
const keyId='local-member';
const appUrl='https://app.lythaus.co',adminUrl='https://admin.lythaus.co',siteUrl='https://lythaus.co';
const base={ENVIRONMENT:'production',WORKER_VERSION:{id:uuidv7(),tag:'a'.repeat(40)},
  PII_ENCRYPTION_KEY_V1:random(),TRANSACTIONAL_EMAIL_ENCRYPTION_KEY_V1:random(),TRANSACTIONAL_EMAIL_DISPATCH_ENABLED:'true',
  EMAIL_PROVIDER_MODE:'cloudflare',EMAIL_FROM:'no-reply@mail.lythaus.co',
  EMAIL_PASSWORD_RESET_BASE_URL:siteUrl+'/reset-password?token=',EMAIL_VERIFICATION_BASE_URL:siteUrl+'/verify-email?token=',
  EMAIL_INVITE_BASE_URL:appUrl+'/invite'};
const admin={...base,EXPECTED_HOSTNAMES:'admin.lythaus.co',CORS_ALLOWED_ORIGINS:adminUrl,
  ownerEmailDigest:createHash('sha256').update(ownerAddress).digest('hex'),DB_ADMIN_FRESH:{role:localAdmin},
  ACCESS_SUBJECT_HMAC_KEY:random(),ACCESS_TEAM_DOMAIN:domain,ACCESS_JWKS_URL:'https://'+domain+'/cdn-cgi/access/certs',ACCESS_AUDIENCES:audience,
  invitationCodes:{states:ids=>invitationStates(app,ids),issue:input=>issueInvitation(app,input),
    addContact:input=>addOwnerWaitlistContact(app,input)}};
const invitationCodes={transition:(...args)=>invitationTransition(admin,...args)};
const moderationKey=random(),screened=[];
const safety=createOpenAIModerationProvider({apiKey:moderationKey,flaggedResult:'BLOCK',
  fetchImpl:(url,init)=>textSafetyFixture(new Request(url,init),moderationKey,screened)});
const app={...base,EXPECTED_HOSTNAMES:'app.lythaus.co',CORS_ALLOWED_ORIGINS:appUrl+','+siteUrl,
  checkPublicText:input=>checkPublicText(input,safety,async body=>{
    assert.equal(body,'Flagged browser fixture.'.padEnd(250,'.'));
    assert.equal(screened.at(-1),body);
    return 'flag';
  }),
  DB_APP_FRESH:{role:'lythaus_runtime'},AUTH_PASSWORD_PEPPER_V1:random(),PII_HMAC_KEY_V1:random(),
  JWT_KEY_ID:keyId,JWT_PRIVATE_KEY:await exportPKCS8(privateKey),
  JWT_PUBLIC_JWKS:JSON.stringify({keys:[{...await exportJWK(publicKey),kid:keyId,use:'sig',alg:'ES256'}]}),
  TURNSTILE_REQUIRED:'true',TURNSTILE_SECRET_KEY:random(),TURNSTILE_EXPECTED_HOSTNAMES:'lythaus.co,app.lythaus.co',
  WAITLIST_INVITES_REQUIRED:'true',invitationCodes,
  TRANSACTIONAL_EMAIL_DISPATCH_QUEUE:{send:async message=>notifications.push(message)}};
const jobs={...base,DB_JOBS_FRESH:{role:'lythaus_jobs'},invitationCodes,
  EMAIL:{send:async message=>{deliveries.push(message); return {messageId:uuidv7()}}}};
const originalFetch=globalThis.fetch;
after(()=>{globalThis.fetch=originalFetch;});
globalThis.fetch=async (url,init)=>{
  if (String(url)===admin.ACCESS_JWKS_URL) return Response.json({keys:[{...await exportJWK(access.publicKey),kid:'local-access',alg:'RS256'}]});
  if (String(url)==='https://challenges.cloudflare.com/turnstile/v0/siteverify') {
    const response=init.body instanceof URLSearchParams ? init.body.get('response') : JSON.parse(init.body).response;
    return Response.json({success:response!=='invalid-turnstile',hostname:'lythaus.co',action:response});
  }
  if (String(url).startsWith('https://api.pwnedpasswords.com/range/')) return new Response('0'.repeat(35)+':0');
  throw Error('No external calls allowed');
};
const sign=(email=ownerAddress,sub=ownerSubject,overrides={})=>new SignJWT({email,type:'app',...overrides})
  .setProtectedHeader({alg:'RS256',kid:'local-access'}).setAudience(audience).setIssuer('https://'+domain)
  .setSubject(sub).setIssuedAt().setExpirationTime('5m').sign(access.privateKey);
const assertion=await sign();
const call=(path,body,{origin,credential=assertion,bearer,headers={},method}={})=>{
  const internal=path.startsWith('/api/admin/');
  const host=internal?adminUrl:appUrl;
  return (internal?control:application).fetch(new Request(host+path,{
    method:method??(body?'POST':'GET'),headers:{origin:origin??host,'Content-Type':'application/json',
      'cf-connecting-ip':'192.0.2.1','x-correlation-id':uuidv7(),...(internal && credential?{'cf-access-jwt-assertion':credential}:{}),
      ...(bearer?{authorization:'Bearer '+bearer}:{}),...headers},body:body?JSON.stringify(body):undefined}),internal?admin:app);
};
async function expect(response,expected) {
  response=await response;
  const body=await response.json().catch(()=>({}));
  assert.ok([expected].flat().includes(response.status),
    JSON.stringify({expected,actual:response.status,code:body.error??body.state,failures:failures.slice(-2),log:logs.at(-1)?.errorCode}));
  return body;
}
async function setup(){
  await sql(`CREATE ROLE ${localAdmin} NOLOGIN;
    GRANT USAGE ON SCHEMA marketing, identity, system TO ${localAdmin};
    GRANT SELECT (${waitlistReads}) ON marketing.waitlist_signups TO ${localAdmin};
    GRANT UPDATE (${waitlistUpdates}) ON marketing.waitlist_signups TO ${localAdmin};
    GRANT INSERT (${auditAppends}) ON system.audit_events TO ${localAdmin};
    GRANT SELECT (actor_id,action,target_type,target_id) ON system.audit_events TO ${localAdmin};
    GRANT SELECT ON identity.admin_memberships,identity.users TO ${localAdmin};
    GRANT SELECT,INSERT,UPDATE ON system.rate_limit_windows TO ${localAdmin};`);
  await verifyAdminWaitlist(pool,localAdmin);
  await sql("INSERT INTO identity.users(id,status) VALUES($1,'locked')",[ownerId]);
  await sql("INSERT INTO identity.admin_memberships(user_id,access_subject_hmac,role) VALUES($1,decode($2,'base64'),'administrator')",
    [ownerId,hmacLookup(ownerSubject,admin.ACCESS_SUBJECT_HMAC_KEY)]);
  await sql(`INSERT INTO system.audit_events(id,actor_id,action,target_type,target_id,reason_code,correlation_id)
    VALUES($1,$2,'identity.first_admin_bootstrapped','admin_membership',$2,'TEST',$3)`,[uuidv7(),ownerId,uuidv7()]);
}
const waitlist='/api/admin/waitlist';
const email='reader-'+uuidv7()+'@example.test';
const other='other-'+uuidv7()+'@example.test';
const password=random()+'strong';
const submit=(email,turnstileToken='waitlist_signup')=>call('/api/waitlist',
  {email,turnstileToken,source:'lythaus.co',consentVersion:'waitlist-v1'},{origin:siteUrl});
const send=(id,key=uuidv7(),options={})=>call(waitlist+'/'+id+'/invite',
  {reasonCode:'OWNER_INVITATION',confirmation:'SEND WAITLIST INVITE '+id,...options},{headers:{'Idempotency-Key':key}});
const verify=(email,token)=>call('/api/auth/email/verify',{email,token,password});
const auth=(email,mode='login')=>call('/api/auth/email',{email,mode,password});
const getCode=message=>message.text.match(/Invitation code: ([a-zA-Z0-9_-]{32,128})/)[1];
const count=async table=>Number((await sql('SELECT COUNT(*) AS value FROM '+table)).rows[0].value);

test('preflight accounts for historical, never attempted mail and rejects any unexplained delivery',async()=>{
  const client=await pool.connect();
  try {
    await client.query('BEGIN');
    const effects={queued:1,ambiguous:0};
    const id=uuidv7();
    await verifyIsolatedMail(client,{queued:0,ambiguous:0});
    await client.query(`INSERT INTO system.transactional_email_outbox
      (id,purpose,template_version,correlation_id,created_at)
      VALUES($1,'password_reset','v1',$2,'2026-12-19T10:00:00Z')`,[id,uuidv7()]);
    await verifyIsolatedMail(client,effects);
    for(const invalid of [{queued:0,ambiguous:0},{queued:1,ambiguous:1},{queued:-1,ambiguous:0}])
      await assert.rejects(verifyIsolatedMail(client,invalid),/pending_mail/);
    for(const change of [`attempt_count=1`,`last_attempt_at=now()`,`provider_message_id='uncertain'`,
        `provider_error_category='unknown'`,`created_at='2026-12-30T00:07:07Z'`,
        `template_version='member-account-v1'`,`template_version='member-waitlist-v1'`,`template_version='member-unknown'`]) {
      await client.query('SAVEPOINT changed');
      await client.query('UPDATE system.transactional_email_outbox SET '+change+' WHERE id=$1',[id]);
      await assert.rejects(verifyIsolatedMail(client,effects),/pending_mail/);
      await client.query('ROLLBACK TO SAVEPOINT changed');
    }
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
});

test('waitlist, owner selection, delivery, email + code + password, real member access and safe reissue',async()=>{
  await setup();
  const users=await count('identity.users');
  const initial=await count('system.transactional_email_outbox');
  await expect(call('/api/feed/discover'),401);
  await expect(submit(email,'invalid-turnstile'),[400,403]);
  await expect(submit(email),200);
  await expect(submit(email.toUpperCase()),200);
  await expect(submit(other),200);
  assert.equal(await count('identity.users'),users);
  assert.equal(await count('system.transactional_email_outbox'),initial);
  assert.equal(notifications.length,0);
  for (const credential of ['',await sign('someone@example.test'),await sign(ownerAddress,uuidv7()),
    await sign(ownerAddress,ownerSubject,{common_name:'service'})]) {
    await expect(call(waitlist,null,{credential}),[401,403]);
  }
  const list=await expect(call(waitlist),200);
  const id=list.items.find(r=>r.email===email).id;
  const otherId=list.items.find(r=>r.email===other).id;
  assert.equal(list.inviteFeatureEnabled,true);
  assert.equal(list.manualStatusEnabled,false);
  assert.equal(list.items.filter(r=>r.email===email).length,1);
  for (const mode of ['register','resend_verification']) await expect(auth(email,mode),403);
  await expect(call('/api/admin/users',{email}),403);
  await expect(send(id,uuidv7(),{email:other}),400);
  await expect(send(id,uuidv7(),{confirmation:'SEND WAITLIST INVITE '+otherId}),400);
  const key=uuidv7();
  await Promise.all([expect(send(id,key),202),expect(send(id,key),202)]);
  assert.equal(await count('identity.users'),users+1);
  assert.equal(notifications.length,1);
  await expect(send(id),[400,409]);
  await expect(auth(email),401);
  await expect(call('/api/auth/password/reset/request',{email,turnstileToken:'password_reset_request'},{headers:{'Idempotency-Key':uuidv7()}}),[200,202]);
  assert.equal(notifications.length,1);
  // Even a valid, signed dispatch for an old invitation with a working
  // envelope must neither send, cancel nor place it on an endless retry.
  const held=[];
  for(const [version,acceptance] of [['waitlist-v1',false],['v1',false],['member-account-v1',false],
      ['member-waitlist-v1',true],['member-unknown',false]]) {
    const cloneId=uuidv7();
    const inserted=await sql(`INSERT INTO system.transactional_email_outbox
      (id,user_id,contact_email_user_id,purpose,challenge_id,template_version,correlation_id,
       delivery_envelope_ciphertext,delivery_envelope_encryption_key_version,created_at,
       acceptance_context_ciphertext,acceptance_context_encryption_key_version)
      SELECT $2,user_id,contact_email_user_id,purpose,challenge_id,$3,correlation_id,
       delivery_envelope_ciphertext,delivery_envelope_encryption_key_version,'2026-12-19T10:00:00Z',
       CASE WHEN $4 THEN 'fixture' END,CASE WHEN $4 THEN 'v1' END
      FROM system.transactional_email_outbox WHERE id=$1`,[notifications[0].outboxId,cloneId,version,acceptance]);
    assert.equal(inserted.rowCount,1);
    held.push(cloneId);
    const dispatch=await createTransactionalEmailDispatchMessage(cloneId,jobs.TRANSACTIONAL_EMAIL_ENCRYPTION_KEY_V1);
    assert.deepEqual(await dispatchTransactionalEmailQueueMessage(jobs,dispatch),{retryAfterSeconds:null});
  }
  assert.equal(deliveries.length,0);
  await dispatchTransactionalEmailQueueMessage(jobs,notifications[0]);
  await dispatchTransactionalEmailQueueMessage(jobs,notifications[0]);
  assert.equal(deliveries.length,1);
  assert.equal(deliveries[0].to,email);
  const token=getCode(deliveries[0]);
  assert.ok(deliveries[0].text.includes(appUrl+'/invite#token='+token));
  const listed=await expect(call(waitlist),200);
  assert.equal(listed.items.find(r=>r.id===id).status,'invited');
  assert.equal(listed.items.find(r=>r.id===otherId).status,'waiting');
  assert.ok(!JSON.stringify(listed).includes(token));
  await expect(verify(other,token),[400,401]);
  await expect(verify(undefined,token),[400,401]);
  await expect(verify(email,undefined),[400,401]);
  await expect(call('/api/auth/email/verify',{email,token}),400);
  await expect(verify(email.toUpperCase(),token),200);
  await expect(verify(email,token),[400,401]);
  assert.equal((await expect(call(waitlist),200)).items.find(r=>r.id===id).status,'converted');
  const login=await expect(auth(email),200);
  const bearer=login.accessToken??login.access_token;
  assert.ok(bearer);
  await expect(call('/api/auth/userinfo',null,{bearer}),200);
  await expect(call('/api/feed/discover?limit=25',null,{bearer}),200);
  await expect(send(id),[400,409]);
  await expect(send(otherId),202);
  await relayTransactionalEmailOutbox(jobs);
  const old=getCode(deliveries.at(-1));
  await sql(`UPDATE identity.email_verification_tokens SET expires_at=now()-interval '1 second'
    WHERE id=(SELECT challenge_id FROM system.transactional_email_outbox WHERE correlation_id=$1)`,[otherId]);
  await expect(verify(other,old),[400,401]);
  await expect(send(otherId),202);
  await relayTransactionalEmailOutbox(jobs);
  const next=getCode(deliveries.at(-1));
  assert.notEqual(old,next);
  await expect(verify(other,old),[400,401]);
  await sql("UPDATE marketing.waitlist_signups SET status='unsubscribed' WHERE id=$1",[otherId]);
  await expect(verify(other,next),[400,401]);
  await expect(send(otherId),[400,409]);
  assert.ok(![email,other,token,next,old,password].some(value=>JSON.stringify(logs).includes(value)));
  assert.equal(deliveries.length,3);
  const preserved=await sql(`SELECT id FROM system.transactional_email_outbox
    WHERE id=ANY($1::uuid[]) AND state='queued' AND attempt_count=0 AND last_attempt_at IS NULL
      AND provider_message_id IS NULL AND delivery_envelope_ciphertext IS NOT NULL`,[held]);
  assert.equal(preserved.rowCount,held.length);
});

test('owner entries are distinct, private, atomic and cannot reactivate a contact or send mail',async()=>{
  const newEmail='manual-'+uuidv7()+'@example.test';
  const body={email:newEmail,reasonCode:'OWNER_WAITLIST_ADD',confirmation:'ADD WAITLIST'};
  const post=(changes={},opts={})=>call(waitlist,{...body,...changes},opts);
  const counts=async()=>Promise.all(['marketing.waitlist_signups','identity.users',
    'system.transactional_email_outbox','identity.email_verification_tokens'].map(count));
  const initial=await counts(), sent=deliveries.length;
  for(const credential of ['',await sign('someone@example.test'),await sign(ownerAddress,uuidv7()),
    await sign(ownerAddress,ownerSubject,{common_name:'service'})]) {
    await expect(post({},{credential}),[401,403]);
  }
  await expect(post({},{origin:siteUrl}),403);
  for(const changes of [{email:'invalid'},{email:'a@example.test,b@example.test'},{source:'lythaus.co'},
    {consentVersion:'waitlist-v1'},{status:'invited'},{send:true},{actorId:ownerId},
    {confirmation:'SEND CODE'},{reasonCode:'OTHER'}]) await expect(post(changes),400);
  assert.equal((await expect(post({email}),409)).error,'user_email_exists');
  assert.deepEqual(await counts(),initial);
  const pair=await Promise.all([post(),post({email:'  '+newEmail.toUpperCase()+' '})]);
  assert.deepEqual(pair.map(r=>r.status).sort(),[201,409]);
  const saved=await expect(pair.find(r=>r.status===201),201);
  assert.deepEqual(saved,{id:saved.id,status:'waiting',source:'owner'});
  assert.equal((await expect(pair.find(r=>r.status===409),409)).error,'waitlist_duplicate');
  await expect(submit(newEmail),200);
  const row=(await sql('SELECT * FROM marketing.waitlist_signups WHERE id=$1',[saved.id])).rows[0];
  assert.equal(row.consent_version,'owner-invitation-v1');
  assert.equal(row.source,'owner');
  assert.equal(row.status,'waiting');
  assert.equal(row.email_ciphertext.toString().includes(newEmail),false);
  const audit=await sql("SELECT metadata FROM system.audit_events WHERE action='marketing.waitlist_created' AND metadata->>'waitlistId'=$1",[saved.id]);
  assert.deepEqual(audit.rows,[{metadata:{actorId:ownerId,waitlistId:saved.id,source:'owner'}}]);
  await sql("UPDATE marketing.waitlist_signups SET retention_hold=true, status='unsubscribed' WHERE id=$1",[saved.id]);
  await expect(post(),409);
  await expect(send(saved.id),[400,409]);
  const unchanged=(await sql('SELECT status,retention_hold FROM marketing.waitlist_signups WHERE id=$1',[saved.id])).rows[0];
  assert.deepEqual(unchanged,{status:'unsubscribed',retention_hold:true});
  assert.deepEqual(await counts(),[initial[0]+1,...initial.slice(1)]);
  assert.equal(deliveries.length,sent);
  assert.ok(!JSON.stringify(logs).toLowerCase().includes(newEmail));
});

async function renderedSignup(entry) {
  const {browserJourney}=await import('../../../scripts/tests/member-release-browser.mjs');
  const domain=entry==='manual'?'subdomain-'.repeat(5)+'example.test':'example.test';
  const address='browser-'+uuidv7()+'@'+domain;
  const api=async request=>{
    const internal=new URL(request.url()).origin===adminUrl;
    // Playwright omits the secure session cookie from the abbreviated header set.
    const headers=new Headers(await request.allHeaders());
    if(internal) headers.set('cf-access-jwt-assertion',assertion);
    headers.set('cf-connecting-ip','192.0.2.56');
    const req=new Request(request.url(),{method:request.method(),headers,body:request.postData()??undefined});
    const result=await (internal?control:application).fetch(req,internal?admin:app);
    if (internal && request.url().endsWith('/invite') && result.status===202)
      await dispatchTransactionalEmailQueueMessage(jobs,notifications.at(-1));
    return result;
  };
  await browserJourney({api,email:address,deliveries,password,getCode,entry});
  if(entry==='link') assert.deepEqual(screened,['unsafe browser fixture','A neighbourhood garden opens on Saturday.',
    'Flagged browser fixture.'.padEnd(250,'.')]);
}

if (process.env.MEMBER_WEB === 'true') {
  test('rendered waitlist, owner selection and signup by entering a code',()=>renderedSignup('code'));
  test('rendered waitlist, owner selection and signup from the email link',()=>renderedSignup('link'));
  test('owner adds a recipient on a phone, confirms just one code and the person signs in',()=>renderedSignup('manual'));
}
