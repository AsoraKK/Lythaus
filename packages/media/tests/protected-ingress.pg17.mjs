import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import pg from 'pg';
import sharp from 'sharp';
import { exportJWK, exportPKCS8, generateKeyPair } from 'jose';
import { signAccessToken, uuidv7 } from '@lythaus/security';
import { deleteRecoverySource, writeRecoverySource } from '@lythaus/media/private-recovery';
import worker from '../../../apps/lythaus-public-api/src/index.ts';
import { fixtureHost, localFixtureDns } from '../../db/tests/transaction-socket-fixture.mjs';
import { recoveryTestServices } from '../../../scripts/tests/helpers/private-erasure-service.mjs';

test('generation-safe Public upload transports and finalisation on new-core grants', async t => {
  const target = new URL(process.env.PLANETSCALE_PG17_TEST_DATABASE_URL);
  assert.equal(target.hostname,'127.0.0.1');
  assert.equal(target.pathname,'/lythaus_auth_test_erasure');
  const control = new pg.Client({connectionString:target.href});
  await control.connect();
  t.after(() => control.end());
  assert.equal((await control.query("select current_setting('cluster_name') as marker")).rows[0].marker,'disposable-erasure');
  const logins = JSON.parse(process.env.ERASURE_FIXTURE_LOGINS);
  const login = logins.lythaus_runtime;
  const runtime = new URL(target); runtime.hostname=fixtureHost; runtime.username=login.user; runtime.password=login.password;
  runtime.searchParams.set('sslmode','disable');
  const require = createRequire(new URL('../../../node_modules/wrangler/package.json',import.meta.url));
  const {Miniflare,convertV4MiniflareOptions} = require('miniflare');
  const storage = new Miniflare(convertV4MiniflareOptions({host:'127.0.0.1',workers:[
    {name:'source-only',modules:true,compatibilityDate:'2026-07-27',script:'export default {fetch(){return new Response(null,{status:404})}}',r2Buckets:['QUARANTINE','APPROVED','EXPORTS']},
    {name:'private-only',modules:true,compatibilityDate:'2026-07-27',script:'export default {fetch(){return new Response(null,{status:404})}}',r2Buckets:['VAULT']},
  ]}));
  t.after(()=>storage.dispose());
  const sources={quarantine:await storage.getR2Bucket('QUARANTINE','source-only'),approved:await storage.getR2Bucket('APPROVED','source-only'),exports:await storage.getR2Bucket('EXPORTS','source-only')};
  const vault=await storage.getR2Bucket('VAULT','private-only');
  const services=recoveryTestServices(sources,vault),service=services.public;
  const restore=localFixtureDns(); t.after(restore);
  const pub=(await readFile(new URL('../../../apps/lythaus-public-api/wrangler.jsonc',import.meta.url),'utf8'));
  const {privateKey,publicKey}=await generateKeyPair('ES256',{extractable:true});
  const kid='fixture-public-ingress',pem=await exportPKCS8(privateKey);
  const owner=uuidv7(), stranger=uuidv7();
  await control.query("INSERT INTO identity.users(id,status) VALUES($1,'active'),($2,'active')",[owner,stranger]);
  const env={...JSON.parse(pub).vars,EXPECTED_HOSTNAMES:'api.lythaus.test',CORS_ALLOWED_ORIGINS:'https://app.lythaus.test',
    DB_APP_FRESH:{connectionString:runtime.href},MEDIA_UPLOADS_ENABLED:'true',MEDIA_QUARANTINE:sources.quarantine,
    AUTHENTICITY_BETA_ENABLED:'true',AUTHENTICITY_ALPHA_ENABLED:'true',AUTHENTICITY_ALPHA_STORAGE_ENABLED:'true',
    MEDIA_QUOTA_BYTES:'16777216',AUTH_PASSWORD_PEPPER_V1:randomBytes(32).toString('base64'),PII_HMAC_KEY_V1:randomBytes(32).toString('base64'),
    R2_ACCOUNT_ID:'fixture',R2_ACCESS_KEY_ID:'synthetic',R2_SECRET_ACCESS_KEY:randomBytes(32).toString('hex'),MEDIA_QUARANTINE_BUCKET:'fixture-quarantine',
    JWT_PUBLIC_JWKS:JSON.stringify({keys:[{...await exportJWK(publicKey),kid,alg:'ES256'}]}),ERASURE_RECOVERY:service,
    LYTHAUS_CONFIG:{get:async()=>({enabled:true,expiresAt:new Date(Date.now()+3600000).toISOString(),allowlist:[owner,stranger],
      budgetApproval:'a'.repeat(64),budgetEvidenceSha256:'a'.repeat(64),budgetObservedAt:new Date(Date.now()-30000).toISOString(),
      budgetExpiresAt:new Date(Date.now()+3600000).toISOString(),caseReservationUsd:0.01,authenticitySubBudgetUsd:2,authenticityHeadroomUsd:0.4})}};
  const ownerToken=await signAccessToken({userId:owner,privateKeyPem:pem,keyId:kid});
  const strangerToken=await signAccessToken({userId:stranger,privateKeyPem:pem,keyId:kid});
  const bytes=new Uint8Array(await sharp({create:{width:2,height:2,channels:4,background:{r:70,g:35,b:10,alpha:1}}}).png().toBuffer());
  const sha=createHash('sha256').update(bytes).digest('hex');
  const upload={contentType:'image/png',size:bytes.length,checksumSha256:sha};
  function call(path,method,data,token=ownerToken,bind=env) {
    const headers={'authorization':'Bearer '+token,origin:'https://app.lythaus.test','cf-connecting-ip':'192.0.2.22',
      'content-type':method==='PUT'?'image/png':'application/json','idempotency-key':uuidv7()};
    return worker.fetch(new Request(new URL(path,'https://api.lythaus.test'),{method,headers,body:method==='PUT'?data:data?JSON.stringify(data):undefined}),bind,{waitUntil(){}});
  }
  async function ok(path,method,data,status) {
    const response=await call(path,method,data);
    const body=await response.json();
    assert.equal(response.status,status,JSON.stringify(body));
    return body;
  }
  const session=id=>control.query('SELECT object_key,status,observed_bytes FROM media.upload_sessions WHERE id=$1',[id]).then(r=>r.rows[0]);
  await t.test('authenticated standard upload retries reuse its generation; a stale terminal retry cannot erase a later session',async()=>{
    const one=await ok('/api/media/uploads','POST',upload,201),two=await ok('/api/media/uploads','POST',upload,201);
    assert.equal((await call(one.uploadUrl,'PUT',bytes,strangerToken)).status,409);
    await ok(one.uploadUrl,'PUT',bytes,201);
    const firstKey=(await session(one.uploadSessionId)).object_key;
    const firstVersion=(await sources.quarantine.head(firstKey)).version;
    await ok(one.uploadUrl,'PUT',bytes,201);
    assert.equal((await sources.quarantine.head(firstKey)).version,firstVersion);
    await ok(two.uploadUrl,'PUT',bytes,201);
    const secondKey=(await session(two.uploadSessionId)).object_key;
    const newerVersion=(await sources.quarantine.head(secondKey)).version;
    assert.notEqual(secondKey,firstKey);
    await control.query("UPDATE media.upload_sessions SET status='expired' WHERE id=$1",[one.uploadSessionId]);
    const stale=await call('/api/media/uploads/'+one.uploadSessionId+'/finalise','POST',{});
    assert.equal(stale.status,400);
    assert.equal(await sources.quarantine.head(firstKey),null);
    assert.equal((await call(one.uploadUrl,'PUT',bytes)).status,409);
    assert.equal((await sources.quarantine.head(secondKey)).version,newerVersion);
    assert.deepEqual(new Uint8Array(await (await sources.quarantine.get(secondKey)).arrayBuffer()),bytes);
    await control.query("UPDATE media.upload_sessions SET status='expired' WHERE id=$1",[two.uploadSessionId]);
    const unbound=await call('/api/media/uploads/'+two.uploadSessionId+'/finalise','POST',{},ownerToken,{...env,ERASURE_RECOVERY:undefined});
    assert.equal(unbound.status,400);
    assert.equal((await sources.quarantine.head(secondKey)).version,newerVersion);
    const privateCopy=(await vault.list()).objects[0];
    assert.ok(privateCopy);
    const ordinary=await call('/api/'+privateCopy.key,'GET');
    assert.equal(ordinary.status,404);
    assert.notEqual(ordinary.headers.get('content-type'),'image/png');
  });
  for(const family of ['alpha','beta']) await t.test(family+' authenticated and legacy-signed ingress remain separate',async()=>{
    const base=family==='alpha'?'/api/authenticity/alpha/cases':'/api/authenticity/cases';
    const input={...upload,trainingConsent:false,contentKind:'image',
      consentVersion:family==='alpha'?'lythaus-authenticity-private-alpha-v0.1.0':'lythaus-authenticity-beta-v0.1.0'};
    const created=await ok(base+'?uploadTransport=protected-v1','POST',input,201);
    assert.equal(created.uploadUrl,'https://api.lythaus.test'+base+'/'+created.caseId+'/bytes');
    assert.ok([403,404].includes((await call(created.uploadUrl,'PUT',bytes,strangerToken)).status));
    await ok(created.uploadUrl,'PUT',bytes,201);
    const key=(await session(created.caseId)).object_key, prior=(await sources.quarantine.head(key)).version;
    await ok(created.uploadUrl,'PUT',bytes,201);
    assert.equal((await sources.quarantine.head(key)).version,prior);
    const lostCleanupReply={fetch:async req=>{
      if (new URL(req.url).pathname==='/erase') return new Response(null,{status:503});
      return service.fetch(req);
    }};
    const committed=await call(base+'/'+created.caseId+'/finalise','POST',{},ownerToken,{...env,ERASURE_RECOVERY:lostCleanupReply});
    assert.equal(committed.status,202);
    assert.equal((await committed.json()).sourceCleanup,'pending');
    assert.equal((await session(created.caseId)).status,'queued');
    assert.equal((await sources.quarantine.head(key)).version,prior);
    const replay=await ok(base+'/'+created.caseId+'/finalise','POST',{},family==='alpha'?202:200);
    assert.equal(replay.sourceCleanup,undefined);
    assert.equal((await control.query("SELECT count(*)::int AS n FROM system.outbox_events WHERE aggregate_id=$1 AND event_type=$2",[created.caseId,'moderation.authenticity_'+family+'.requested'])).rows[0].n,1);
    assert.equal(await sources.quarantine.head(key),null);
    assert.equal((await call(created.uploadUrl,'PUT',bytes)).status,409);
    const original=family+'-original/'+owner+'/'+created.caseId+'/g1';
    assert.deepEqual(new Uint8Array(await (await sources.quarantine.get(original)).arrayBuffer()),bytes);
    const legacy=await ok(base,'POST',input,201);
    assert.equal(new URL(legacy.uploadUrl).hostname,'fixture.r2.cloudflarestorage.com');
    const legacyKey=(await session(legacy.caseId)).object_key;
    assert.equal(legacyKey,'quarantine/'+owner+'/'+legacy.caseId);
    await sources.quarantine.put(legacyKey,bytes);
    assert.equal((await ok(base+'/'+legacy.caseId+'/finalise','POST',{},202)).sourceCleanup,'pending');
    const accepted=family+'-original/'+owner+'/'+legacy.caseId+'/g1';
    const pinned=(await sources.quarantine.head(accepted)).version;
    const lateBytes=Uint8Array.from([38,1,0,78]);
    await sources.quarantine.put(legacyKey,lateBytes);
    assert.equal((await sources.quarantine.head(accepted)).version,pinned);
    assert.deepEqual(new Uint8Array(await (await sources.quarantine.get(accepted)).arrayBuffer()),bytes);
    assert.deepEqual(new Uint8Array(await (await sources.quarantine.get(legacyKey)).arrayBuffer()),lateBytes);
    if(family==='alpha') {
      const deleted=await ok(base+'/'+created.caseId,'DELETE',undefined,200);
      assert.equal(deleted.status,'deleted');
      assert.equal(await sources.quarantine.head(original),null);
      return;
    }
    const testCase=await call(base+'?uploadTransport=protected-v1','POST',input,strangerToken);
    assert.equal(testCase.status,201);
    const other=await testCase.json();
    assert.equal((await call(other.uploadUrl,'PUT',bytes,strangerToken)).status,201);
    const outside=(await session(other.caseId)).object_key;
    const outsideVersion=(await sources.quarantine.head(outside)).version;
    const run=uuidv7(),display=`beta-display/${owner}/${created.caseId}/${run}/g1.png`;
    await control.query("INSERT INTO moderation.authenticity_beta_steps (id,case_id,revision,step,state,reuse_key,completed_at) VALUES ($1,$2,1,'safe','completed',$3,now())",[run,created.caseId,'fixture:'+run]);
    await control.query("UPDATE moderation.authenticity_beta SET state='complete' WHERE case_id=$1",[created.caseId]);
    const ref={bucket:'quarantine',key:display,subjectId:owner};
    await writeRecoverySource(services.jobs,ref,bytes,'image/png');
    await assert.rejects(()=>deleteRecoverySource(service,ref),/recovery_operation_unconfirmed/);
    assert.equal((await ok(base+'/'+legacy.caseId,'DELETE',undefined,200)).purgeStatus,'pending');
    assert.equal((await ok(base+'/'+created.caseId,'DELETE',undefined,200)).purgeStatus,'pending');
    assert.equal((await ok(base+'/'+created.caseId,'DELETE',undefined,200)).purgeStatus,'pending');
    assert.ok(await sources.quarantine.head(display));
    assert.equal((await call(base+'/'+created.caseId+'/image','GET')).status,404);
    await control.query("UPDATE media.upload_sessions SET expires_at=now()-interval '20 minutes' WHERE id=ANY($1::uuid[])",[[legacy.caseId,created.caseId]]);
    await control.query("UPDATE moderation.authenticity_beta SET deleted_at=now()-interval '20 minutes' WHERE case_id=ANY($1::uuid[])",[[legacy.caseId,created.caseId]]);
    const jobsUrl=new URL(runtime); jobsUrl.username=logins.lythaus_jobs.user; jobsUrl.password=logins.lythaus_jobs.password;
    const jobsEnv={MEDIA_QUARANTINE:sources.quarantine,ERASURE_RECOVERY:services.jobs,
      DB_JOBS_FRESH:{connectionString:jobsUrl.href},AUTHENTICITY_ALPHA_ENABLED:'false',AUTHENTICITY_BETA_STORAGE_ENABLED:'false'};
    const {reconcilePrivateAuthenticityExpiry}=await import('../../../apps/lythaus-jobs/src/authenticity-expiry.ts');
    await reconcilePrivateAuthenticityExpiry(jobsEnv);
    assert.equal(await sources.quarantine.head(original),null);
    assert.equal(await sources.quarantine.head(display),null);
    assert.equal((await ok(base+'/'+created.caseId,'DELETE',undefined,200)).purgeStatus,'completed');
    assert.equal((await ok(base+'/'+legacy.caseId,'DELETE',undefined,200)).purgeStatus,'pending');
    assert.deepEqual(new Uint8Array(await (await sources.quarantine.get(legacyKey)).arrayBuffer()),lateBytes);
    assert.equal((await sources.quarantine.head(outside)).version,outsideVersion);
  });
});
