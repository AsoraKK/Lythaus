import { randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';
import path from 'node:path';

export async function runApplicationFixture({root,port,password,principal,login}) {
  const {hmacLookup}=await import('../../packages/security/src/index.ts');
  const {createRequire}=await import('node:module');
  const {Miniflare,convertV4MiniflareOptions}=createRequire(path.resolve('node_modules/wrangler/package.json'))('miniflare');
  const {SignJWT,generateKeyPair,exportJWK}=await import('jose');
  const fs=await import('node:fs');
  const {checksum}=await import('../owner-check/application-authority.mjs');
  const {stagingConfigs}=await import('../ci/new-core-release-guard.mjs');
  const {privateKey,publicKey}=await generateKeyPair('RS256');
  const jwk={...await exportJWK(publicKey),kid:'fixture',use:'sig',alg:'RS256'};
  const email='owner@example.invalid',subject='synthetic-admin',team='owner-fixture.cloudflareaccess.com';
  const issuer='https://'+team,jwks=issuer+'/cdn-cgi/access/certs',key=randomBytes(32).toString('base64');
  const secondary='second@example.org',sha='b'.repeat(40),h='a'.repeat(64);
  const mailPins=await Promise.all([email,secondary].map(address=>checksum('lythaus:owner-mail:v1:'+sha+':'+address)));
  const ownerPin=await checksum('lythaus:owner-panel:v1:'+sha+':'+email);
  const names=['public','admin','jobs','coordinator'];
  const versions=Object.fromEntries(names.map(n=>[n,crypto.randomUUID()]));
  const pins={ownerPin,mailPins,mailboxProofDigest:h,appAudience:'c'.repeat(64)};
  const t=ms=>new Date(Date.now()+ms).toISOString();
  const base={enabled:true,scope:'owner_only_new_core',ownerTestingOnly:true,publicTraffic:false,
    successorRestored:false,acceptSuccessorRisk:true,independentRecovery:'OUTSTANDING',database:'87dbkhprjh30',
    successorId:'abcdefghijkl',branch:'xwkb9quljkzd',successorExpiresAt:t(200000),successorStartedAt:t(-180000),
    authorizedAt:t(-30000),expiresAt:t(110000),adminAudience:h,releaseDigest:h,...pins,versions,sha,allowTestMail:true,ordinaryDelivery:false,ordinaryBackground:false};
  await root.query("UPDATE identity.admin_memberships SET access_subject_hmac=decode($1,'base64')",[hmacLookup(subject,key)]);
  const jwt=async(aud,sub=subject)=>new SignJWT({type:'app',email}).setProtectedHeader({alg:'RS256',kid:'fixture'})
    .setIssuedAt().setAudience([aud]).setIssuer(issuer).setExpirationTime('4m').setSubject(sub).sign(privateKey);
  const artifacts=JSON.parse(fs.readFileSync('node_modules/.restricted-candidates.json','utf8'));
  const getCode=name=>Buffer.from(artifacts[stagingConfigs()[names.indexOf(name)].name],'base64').toString('utf8');
  let external=0;
  let action='account_signup';
  const outboundService=req=>{
    if(req.url.startsWith('https://api.pwnedpasswords.com/range/'))return new Response('A'.repeat(35)+':0');
    if(req.url==='https://challenges.cloudflare.com/turnstile/v0/siteverify')return Response.json({success:true,hostname:'app.lythaus.co',action});
    if(req.url===jwks&&req.method==='GET'){return Response.json({keys:[jwk]});}
    external++;return new Response(null,{status:403});
  };
  const config=stagingConfigs()[1];
  await root.query("CREATE ROLE pscale_api_vh7k6gc2ep8n LOGIN PASSWORD '"+password+"';GRANT USAGE ON SCHEMA privacy TO pscale_api_vh7k6gc2ep8n;GRANT SELECT ON privacy.requests TO pscale_api_vh7k6gc2ep8n");
  const adminWorker={name:'admin',modules:true,script:getCode('admin'),compatibilityDate:'2026-07-27',compatibilityFlags:['nodejs_compat'],
    routes:['admin.lythaus.co/*'],r2Buckets:['AUDIT_ARCHIVE'],outboundService,
    hyperdrives:{DB_ADMIN_FRESH:'postgresql://'+login+':'+password+'@127.0.0.1:'+port+'/postgres',
      DB_PRIVACY_FRESH:'postgresql://pscale_api_vh7k6gc2ep8n:'+password+'@127.0.0.1:'+port+'/postgres'},
    bindings:{...config.vars,WORKER_VERSION:{tag:sha,id:versions.admin},ACCESS_TEAM_DOMAIN:team,ACCESS_JWKS_URL:jwks,
      ACCESS_AUDIENCES:h+','+'e'.repeat(64),PII_ENCRYPTION_KEY_V1:randomBytes(32).toString('base64'),ACCESS_SUBJECT_HMAC_KEY:key,OWNER_PIN:JSON.stringify(pins)}};
  adminWorker.serviceBindings={OWNER_REPORTS:{name:'public',entrypoint:'OwnerReports'}};
  const {freshKeys}=await import('../ci/new-core-candidates.mjs');
  const {restrictedSecrets}=await import('../ci/verify-scoped-worker-secret-bindings.mjs');
  const keys=await freshKeys({CODEX_TEST_EMAIL:email,CODEX_TEST_SECONDARY_EMAIL:secondary,DATABASE_READINESS_TOKEN:'fixture'},
    {name:'Lythaus Website Waitlist',domains:['admin.lythaus.co','app.lythaus.co','lythaus.co','www.lythaus.co'],sitekey:'A'.repeat(25),secret:'fixture',mode:'managed'});
  const [runtimeKeys,adminKeys,jobsKeys,coordinatorKeys]=stagingConfigs().map((c,i)=>restrictedSecrets(c.name,keys[i]));
  Object.assign(adminWorker.bindings,adminKeys);
  const grantSql=fs.readFileSync('database/planetscale/grants/roles.sql','utf8').match(/GRANT USAGE ON SCHEMA identity, content,[\s\S]*?GRANT EXECUTE ON FUNCTION privacy\.set_retention_rule\([^;]+;/)[0]
    .replace('lythaus_runtime, lythaus_admin, lythaus_jobs, lythaus_privacy','lythaus_runtime').replaceAll('lythaus_runtime','pscale_api_ewk14m4mlqyx');
  await root.query(grantSql);
  const publicWorker={name:'public',modules:true,script:getCode('public'),compatibilityDate:'2026-07-27',compatibilityFlags:['nodejs_compat'],
    serviceBindings:{OWNER_AUTHORITY:{name:'admin',entrypoint:'OwnerAuthority'}},outboundService,
    hyperdrives:{DB_APP_FRESH:'postgresql://pscale_api_ewk14m4mlqyx:'+password+'@127.0.0.1:'+port+'/postgres'},
    bindings:{...stagingConfigs()[0].vars,...runtimeKeys,TURNSTILE_EXPECTED_HOSTNAMES:'app.lythaus.co',WORKER_VERSION:{tag:sha,id:versions.public}}};
  publicWorker.serviceBindings.JOBS_COMPATIBILITY={name:'jobs',entrypoint:'OwnerJobs'};
  await root.query("CREATE ROLE pscale_api_hmrt4jathnoj LOGIN PASSWORD '"+password+"'; GRANT USAGE ON SCHEMA identity,system TO pscale_api_hmrt4jathnoj;GRANT SELECT,UPDATE ON system.transactional_email_outbox TO pscale_api_hmrt4jathnoj; GRANT SELECT(id,user_id,expires_at,consumed_at,superseded_at) ON identity.email_verification_tokens,identity.password_reset_tokens TO pscale_api_hmrt4jathnoj;");
  const jobsWorker={name:'jobs',modules:true,script:getCode('jobs'),compatibilityDate:'2026-07-27',compatibilityFlags:['nodejs_compat'],
    serviceBindings:{OWNER_AUTHORITY:{name:'admin',entrypoint:'OwnerAuthority'},EMAIL:{name:'local',entrypoint:'Mailbox'}},outboundService,
    hyperdrives:{DB_JOBS_FRESH:'postgresql://pscale_api_hmrt4jathnoj:'+password+'@127.0.0.1:'+port+'/postgres'},
    bindings:{...stagingConfigs()[2].vars,...jobsKeys,WORKER_VERSION:{tag:sha,id:versions.jobs}}};
  const mailbox=[];
  const sink={name:'local',modules:true,compatibilityDate:'2026-07-27',
    script:`import {WorkerEntrypoint} from 'cloudflare:workers';export class Mailbox extends WorkerEntrypoint {async send(mail){await fetch('https://fixture.invalid/',{method:'POST',body:JSON.stringify(mail)});return {messageId:crypto.randomUUID()};}}export default {fetch(){return new Response(null,{status:403});}}`,
    outboundService:async req=>{assert.equal(req.url,'https://fixture.invalid/');mailbox.push(await req.json());return new Response(null,{status:200});}};
  await root.query("CREATE ROLE pscale_api_zz9u4vjqr8j6 LOGIN PASSWORD '"+password+"';GRANT USAGE ON SCHEMA system TO pscale_api_zz9u4vjqr8j6;GRANT SELECT ON system.production_auth_acceptance_runs TO pscale_api_zz9u4vjqr8j6");
  const coordinator={name:'coordinator',modules:true,script:getCode('coordinator'),compatibilityDate:'2026-07-27',compatibilityFlags:['nodejs_compat'],
    serviceBindings:{OWNER_AUTHORITY:{name:'admin',entrypoint:'OwnerAuthority'}},outboundService,
    hyperdrives:{DB_ADMIN_FRESH:'postgresql://pscale_api_zz9u4vjqr8j6:'+password+'@127.0.0.1:'+port+'/postgres'},
    bindings:{...stagingConfigs()[3].vars,...coordinatorKeys,WORKER_VERSION:{tag:sha,id:versions.coordinator},
      ACCESS_TEAM_DOMAIN:team,ACCESS_JWKS_URL:jwks,ACCESS_AUDIENCES:h,AUTH_ACCEPTANCE_TURNSTILE_SITE_KEY:'A'.repeat(25)}};
  jobsWorker.hyperdrives.DB_PRIVACY_FRESH=adminWorker.hyperdrives.DB_PRIVACY_FRESH;
  const mf=new Miniflare(convertV4MiniflareOptions({workers:[publicWorker,adminWorker,jobsWorker,coordinator,sink]}));
  try {
    await mf.ready;
    const w=await mf.getWorker('admin'),bucket=await mf.getR2Bucket('AUDIT_ARCHIVE','admin');
    const filename='restricted-application/current.json';
    await bucket.put(filename,JSON.stringify(base));
    const status=async (url,assertion)=>{
      const res=await w.fetch('https://admin.lythaus.co/api/admin/'+url,{headers:{'cf-access-jwt-assertion':assertion}});
      return res.status;
    };
    const valid=await jwt(h);
    const protectedWorker=await mf.getWorker('coordinator');
    const requestSummary=(suffix,assertion,method='GET')=>protectedWorker.fetch(
      'https://admin.lythaus.co/api/admin/production-auth-acceptance/'+suffix,
      {method,headers:{'cf-access-jwt-assertion':assertion}});
    assert.equal((await requestSummary('turnstile',valid)).status,200);
    assert.equal((await requestSummary('turnstile',await jwt(pins.appAudience))).status,403);
    assert.equal((await requestSummary('runs',valid,'POST')).status,403);
    const absent=await requestSummary('runs/01940000-0000-7000-8000-100000000099',valid);
    assert.equal(absent.status,404);
    assert.equal((await absent.json()).error.code,'acceptance_run_not_found');
    const app={fetch:(url,options)=>mf.dispatchFetch(url,options)};
    const appAssertion=await jwt(pins.appAudience);
    const pass=randomBytes(27).toString('hex');
    const call=async (expected,url,body,other={},method=body?'POST':'GET')=>{
      const headers={'cf-access-jwt-assertion':appAssertion,'origin':'https://app.lythaus.co',...other};
      if(body) Object.assign(headers,{'content-type':'application/json','idempotency-key':headers['idempotency-key']??crypto.randomUUID()});
      const r=await app.fetch('https://app.lythaus.co/api/'+url,{method,body:body?JSON.stringify(body):undefined,headers});
      const data=await r.json().catch(()=>null);
      assert.equal(r.status,expected,method+' '+url.split('/')[0]+' expected '+expected+' got '+r.status);
      return {status:r.status,data:data?.data??data,cookie:r.headers.get('set-cookie')?.split(';')[0]};
    };
    await call(200,'feed/discover');
    await call(401,'auth/userinfo');
    await call(403,'auth/email',{mode:'register',email:'other@example.invalid',password:pass});
    await call(202,'auth/email',{mode:'register',email,password:pass,turnstileToken:'fixture-only'});
    assert.equal(mailbox.length,1);
    {
      assert.ok(mailbox[0].to===email);
      const token=mailbox[0].text.match(/https:\/\/app\.lythaus\.co\/verify-email#token=([\w-]+)/)?.[1];
      assert.ok(token);
      await call(200,'auth/email/verify',{token,password:pass});
      await call(400,'auth/email/verify',{token,password:pass});
      const transport={'x-lythaus-auth-transport':'cookie-v1'};
      const signed=await call(200,'auth/email',{mode:'login',email,password:pass},transport);
      assert.ok(signed.data?.accessToken && signed.cookie);
      {
        const bearer={authorization:'Bearer '+signed.data.accessToken};
        await call(200,'auth/userinfo',null,bearer);
        await call(200,'users/me',null,bearer);
        await call(200,'feed',null,bearer);
        await call(200,'users/me/posts',null,bearer);
        await call(200,'reputation/me',null,bearer);
        await call(200,'reputation/me/ledger',null,bearer);
        await call(200,'privacy/requests',null,bearer);
        await call(200,'notifications',null,bearer);
        await call(200,'subscription/status',null,bearer);
        await call(200,'users/me/region',{countryCode:'ZA',visibilityLevel:'private'},bearer,'PUT');
        await call(200,'users/me/retention',{contentType:'post',retentionDays:90},bearer,'PUT');
        await call(200,'users/me',{displayName:'Local fixture'},bearer,'PATCH');
        const post=await call(201,'posts',{body:'Synthetic ADR-003 fixture',declaredCreationMode:'human',geoScope:'none'},bearer);
        assert.ok(post.data?.id);
        const pending='posts/'+post.data.id;
        const comment={body:'Synthetic reply fixture',declaredCreationMode:'human'};
        await call(404,pending,null,bearer);
        await call(400,pending+'/comments',comment,bearer);
        await call(400,pending+'/reactions',{reactionType:'like'},bearer);
        const second='01940000-0000-7000-8000-100000000001';
        await root.query("INSERT INTO identity.users(id,status) VALUES ($1,'active')",[second]);
        const subject=JSON.parse(Buffer.from(signed.data.accessToken.split('.')[1],'base64url').toString()).sub;
        assert.match(subject,/^[a-f0-9]{8}-[a-f0-9]{4}-7[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
        const own=crypto.randomUUID(), foreign=crypto.randomUUID();
        await root.query(`INSERT INTO trust.reputation_events(id,subject_user_id,event_type,policy_version,points_delta,impact)
          VALUES ($1,$2,'fixture','v1',0,0),($3,$4,'fixture','v1',0,0)`,[own,subject,foreign,second]);
        const ledger=await call(200,'reputation/me/ledger',null,bearer);
        assert.ok(ledger.data.items.some(item=>item.id===own));
        assert.ok(!JSON.stringify(ledger.data).includes(foreign));
        const {rows:[approved]}=await root.query(`
          INSERT INTO content.posts(id,author_id,body,declared_creation_mode,geo_scope,moderation_state,visibility,published_at)
          VALUES ($1,$2,'Local interaction fixture','human','none','allowed','public',now())
          RETURNING id`,['01940000-0000-7000-8000-100000000002',second]);
        await root.query(`INSERT INTO content.content_declarations(post_id,declared_creation_mode,public_label)
          VALUES ($1,'human','Human-authored')`,[approved.id]);
        const visible='posts/'+approved.id;
        await call(200,visible,null,bearer);
        const once={...bearer,'idempotency-key':crypto.randomUUID()};
        await call(201,visible+'/comments',comment,once);
        await call(409,visible+'/comments',comment,once);
        await call(201,visible+'/reactions',{reactionType:'like'},bearer);
        await call(200,visible+'/reactions',{reactionType:'like'},bearer);
        const refreshed=await call(200,'auth/refresh',{}, {...transport,cookie:signed.cookie});
        assert.ok(refreshed.data?.accessToken && refreshed.cookie && refreshed.cookie!==signed.cookie);
        {
          const fresh={authorization:'Bearer '+refreshed.data.accessToken};
          action='password_reset_request';
          await call(202,'auth/password/reset/request',{email,turnstileToken:'fixture-only'});
          assert.equal(mailbox.length,2);
          const reset=mailbox[1].text.match(/https:\/\/app\.lythaus\.co\/reset-password#token=([\w-]+)/)?.[1];
          assert.ok(reset && mailbox[1].to===email);
          const replacement=randomBytes(27).toString('hex');
          await call(200,'auth/password/reset/complete',{token:reset,password:replacement});
          await call(400,'auth/password/reset/complete',{token:reset,password:replacement});
          await call(401,'auth/userinfo',null,fresh);
          await call(401,'auth/email',{mode:'login',email,password:pass},transport);
          const again=await call(200,'auth/email',{mode:'login',email,password:replacement},transport);
          const final={authorization:'Bearer '+again.data.accessToken};
          await call(200,'auth/logout',{}, {...transport,...final,cookie:again.cookie});
          await call(401,'auth/userinfo',null,final);
          if(process.env.LYTHAUS_LOCAL_OWNER_BROWSER==='1'){
            const {verifyOwnerBrowser}=await import('./new-core-owner-browser.mjs');
            await verifyOwnerBrowser({app,w,appAssertion,valid,email,replacement});
          }
        }
      }
    }
    assert.equal(await status('health',await jwt(pins.appAudience)),401);
    assert.equal(await status('health',await jwt(h,'distinct')),403);
    const failed=[];
    for(const url of ['health','privacy/requests','moderation/cases','users/search?q=nobody','appeals/pending-adjudication','waitlist','audit','overview','users','users/'+principal,'auth/summary','email-health'])
      if(await status(url,valid)!==(url==='overview'?403:200)) failed.push(url.split('/')[0]);
    assert.equal(mailbox.length,3);
    assert.ok(mailbox.every(entry=>entry.to===email));
    assert.deepEqual(failed,[]);
    await bucket.put(filename,JSON.stringify({...base,allowTestMail:false}));
    action='account_signup';
    await call(202,'auth/email',{mode:'register',email:secondary,password:pass,turnstileToken:'fixture-only'});
    assert.equal(mailbox.length,3);
    const stale=await root.query(`SELECT id, user_id, challenge_id FROM system.transactional_email_outbox
      WHERE purpose='verification' AND state='queued' AND attempt_count=0 AND provider_message_id IS NULL`);
    assert.equal(stale.rowCount,1);
    const row=stale.rows[0];
    assert.equal((await root.query(`UPDATE identity.email_verification_tokens
      SET created_at=now()-interval '2 hours',expires_at=now()-interval '1 hour'
      WHERE id=$1 AND user_id=$2 AND consumed_at IS NULL`,[row.challenge_id,row.user_id])).rowCount,1);
    await root.query("UPDATE system.transactional_email_outbox SET created_at=now()-interval '2 hours' WHERE id=$1",[row.id]);
    await bucket.put(filename,JSON.stringify(base));
    action='verification_resend';
    const resend={mode:'resend_verification',email:secondary,turnstileToken:'fixture-only'};
    await call(202,'auth/email',resend);
    await call(202,'auth/email',resend);
    assert.equal(mailbox.length,4);
    assert.ok(mailbox[3].to===secondary);
    const effects=await root.query(`SELECT state,attempt_count,id=$2 AS original,
      delivery_envelope_ciphertext IS NULL AS cleared, provider_message_id IS NOT NULL AS accepted
      FROM system.transactional_email_outbox WHERE user_id=$1 AND purpose='verification' ORDER BY created_at`,[row.user_id,row.id]);
    assert.equal(effects.rowCount,2);
    assert.deepEqual(effects.rows[0],{state:'cancelled',attempt_count:0,original:true,cleared:true,accepted:false});
    assert.ok(!effects.rows[1].original && effects.rows[1].accepted && effects.rows[1].attempt_count===1);
    const replacementToken=mailbox[3].text.match(/https:\/\/app\.lythaus\.co\/verify-email#token=([\w-]+)/)?.[1];
    assert.ok(replacementToken);
    await call(200,'auth/email/verify',{token:replacementToken,password:pass});
    await call(400,'auth/email/verify',{token:replacementToken,password:pass});
    await bucket.delete(filename);
    for(const route of ['health','moderation/cases','users','auth/summary','email-health','audit','waitlist'])
      assert.equal(await status(route,valid),200,route);
    await call(403,'feed/discover');
    assert.equal((await requestSummary('turnstile',valid)).status,403);
    if(process.env.LYTHAUS_LOCAL_ADMIN_BROWSER==='1') {
      const {verifyOwnerBrowser}=await import('./new-core-owner-browser.mjs');
      await verifyOwnerBrowser({w:app,valid,adminOnly:true});
    }
    const blocked=await mf.dispatchFetch('https://admin.lythaus.co/api/admin/account-support/lookup',
      {method:'POST',body:'{}',headers:{'cf-access-jwt-assertion':valid,'content-type':'application/json',
        'idempotency-key':crypto.randomUUID(),origin:'https://admin.lythaus.co'}});
    assert.equal(blocked.status,503,(await blocked.clone().text()).slice(0,100));
    assert.deepEqual(await blocked.json(),{error:'protected_operation_unavailable'});
    assert.equal(mailbox.length,4);
    await root.query('UPDATE identity.admin_memberships SET revoked_at=now() WHERE user_id=$1',[principal]);
    assert.equal(await status('health',valid),403);
    assert.equal(external,0);
  } finally {await mf.dispose();}
}
