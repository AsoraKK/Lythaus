import assert from 'node:assert/strict';
import { after, before, test, mock } from 'node:test';
import { createHash, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import pg from 'pg';
import { exportJWK, exportPKCS8, generateKeyPair } from 'jose';
import { signAccessToken, uuidv7 } from '@lythaus/security';
import { fixtureHost, localFixtureDns } from '../../packages/db/tests/transaction-socket-fixture.mjs';
import { loadJobsModule } from '../../apps/lythaus-jobs/tests/helpers/load-jobs-module.mjs';
import { sourceReference } from '../../apps/lythaus-erasure-recovery/src/protocol.ts';
import publicApi from '../../apps/lythaus-public-api/src/index.ts';
import { runObjectRace } from './helpers/new-core-erasure-r2.mjs';
import { inspectRetainedExportInventory } from '../ci/inspect-retained-export-inventory.mjs';
import { exerciseServingJobs } from './helpers/exact-serving-jobs.mjs';

const target = new URL(process.env.PLANETSCALE_PG17_TEST_DATABASE_URL);
assert.equal(target.hostname, '127.0.0.1');
assert.equal(target.pathname, '/lythaus_auth_test_erasure');
const identities = JSON.parse(process.env.ERASURE_FIXTURE_LOGINS);
const operator = new pg.Client({connectionString:target.href});
const keyId = 'disposable-erasure';
let jobs, env, restoreDns, signingKey;
const redactions = [];
const featureDenials = new Map();
function binding(role) {
  const url = new URL(target);
  url.hostname = fixtureHost;
  url.username = identities[role].user;
  url.password = identities[role].password;
  url.searchParams.set('sslmode','disable');
  return {connectionString:url.href};
}
const sql = (text, args) => operator.query(text,args);
const value = async (text,args) => Object.values((await sql(text,args)).rows[0])[0];
before(async () => {
  await operator.connect();
  assert.equal(await value("SELECT current_setting('cluster_name')"),'disposable-erasure');
  jobs = await loadJobsModule();
  restoreDns = localFixtureDns();
  const {privateKey,publicKey} = await generateKeyPair('ES256',{extractable:true});
  signingKey = await exportPKCS8(privateKey);
  env = {
    ENVIRONMENT:'local',EXPECTED_HOSTNAMES:'api.lythaus.test',CORS_ALLOWED_ORIGINS:'https://app.lythaus.test',
    JWT_KEY_ID:keyId, JWT_PRIVATE_KEY:signingKey, JWT_PUBLIC_JWKS:JSON.stringify({keys:[{...await exportJWK(publicKey),kid:keyId,alg:'ES256'}]}),
    AUTH_PASSWORD_PEPPER_V1:randomBytes(32).toString('base64'), PII_HMAC_KEY_V1:randomBytes(32).toString('base64'),
    PII_ENCRYPTION_KEY_V1:randomBytes(32).toString('base64'),
    DB_APP_FRESH:binding('lythaus_runtime'),DB_JOBS_FRESH:binding('lythaus_jobs'),DB_PRIVACY_FRESH:binding('lythaus_privacy'),
    PRIVATE_EXPORTS:{async list(){return {objects:[],truncated:false};}},
    MEDIA_APPROVED:{async delete(){}}, MEDIA_QUARANTINE:{async delete(){}},
  };
  const original = pg.Client.prototype.query;
  mock.method(pg.Client.prototype,'query',function(text,...args) {
    if (typeof text==='string' && /UPDATE content\.(?:posts|comments) SET body = '\[deleted\]'/.test(text)) {
      redactions.push({user:this.user,subject:args[0][0],table:text.includes('content.comments')?'comments':'posts'});
    }
    const result = original.call(this,text,...args);
    if (this.user===identities.lythaus_runtime.user && typeof text==='string' && /FROM (editorial\.publications|trust\.reward_redemptions)/.test(text)) {
      const relation=text.match(/FROM (editorial\.publications|trust\.reward_redemptions)/)[1];
      result?.catch?.(error=>featureDenials.set(relation,error.code));
    }
    return result;
  });
  mock.method(globalThis,'fetch',async()=>{throw new Error('external_fetch_forbidden');});
});
after(async()=>{restoreDns?.(); await operator.end();});
async function subject() {
  const id=uuidv7(),post=uuidv7(),comment=uuidv7(),notification=uuidv7();
  await sql("INSERT INTO identity.users(id,display_name) VALUES($1,'Member')",[id]);
  await sql("INSERT INTO social.profiles(user_id,bio,moderation_state) VALUES($1,'Member bio','allowed')",[id]);
  await sql("INSERT INTO content.posts(id,author_id,body,declared_creation_mode,moderation_state,visibility,published_at) VALUES($1,$2,'Member post','human','allowed','public',now())",[post,id]);
  await sql("INSERT INTO content.content_declarations(post_id,declared_creation_mode,public_label) VALUES($1,'human','Human-authored')",[post]);
  await sql("INSERT INTO content.comments(id,post_id,author_id,body,moderation_state,declared_creation_mode) VALUES($1,$2,$3,'Member comment','allowed','human')",[comment,post,id]);
  await sql("INSERT INTO feed.user_inbox(user_id,post_id,source) VALUES($1,$2,'fixture')",[id,post]);
  await sql("INSERT INTO feed.feed_events(id,recipient_id,post_id,event_type) VALUES($1,$2,$3,'fixture')",[uuidv7(),id,post]);
  await sql("INSERT INTO feed.notifications(id,recipient_id,notification_type) VALUES($1,$2,'fixture')",[notification,id]);
  return {id,post,comment,notification};
}
async function snapshot({id,post,comment}) {
  return (await sql(`SELECT to_jsonb(u) AS account,(SELECT to_jsonb(s) FROM social.profiles s WHERE user_id=u.id) AS profile,
    (SELECT to_jsonb(p) FROM content.posts p WHERE p.id=$2) AS post,(SELECT to_jsonb(c) FROM content.comments c WHERE c.id=$3) AS comment,
    (SELECT count(*)::int FROM feed.feed_events WHERE recipient_id=u.id) AS events,
    (SELECT count(*)::int FROM feed.user_inbox WHERE user_id=u.id) AS inbox,
    (SELECT count(*)::int FROM feed.notifications WHERE recipient_id=u.id) AS notifications
    FROM identity.users u WHERE u.id=$1`,[id,post,comment])).rows[0];
}
async function service(role, work) {
  const c=new pg.Client({connectionString:binding(role).connectionString});
  await c.connect();
  try {assert.equal((await c.query('SELECT session_user=current_user AS ok')).rows[0].ok,true);return await work(c);}
  finally {await c.end();}
}
test('only Privacy can introduce deleted status on insert or update',async()=>{
  const account=await subject();
  for (const role of ['lythaus_runtime','lythaus_jobs']) {
    await service(role,async client=>{
      await assert.rejects(client.query("UPDATE identity.users SET status='deleted' WHERE id=$1",[account.id]),{code:'42501'});
      await assert.rejects(client.query("UPDATE identity.users SET deleted_at=now() WHERE id=$1",[account.id]),{code:'42501'});
      await assert.rejects(client.query("INSERT INTO identity.users(id,status) VALUES($1,'deleted')",[uuidv7()]),{code:'42501'});
    });
  }
  assert.equal((await snapshot(account)).account.status,'active');
});
for (const scenario of [
  {kind:'approved', holdAt:'intake'},
  {kind:'approved', holdAt:'received'},
  {kind:'approved', holdAt:'submitted'},
  {kind:'quarantine', holdAt:'received'},
  {kind:'export', holdAt:'applied', loseReply:true},
  {kind:'approved', loseReply:true},
  {kind:'beta', holdAt:'received'},
  {kind:'beta', holdAt:'applied', loseReply:true},
  {kind:'approved', holdAt:'received', retention:true},
]) {
  test('workerd R2 account erasure ' + JSON.stringify(scenario), async () => {
    await runObjectRace({...scenario, sql, value, subject, jobs, env});
  });
}
async function erase(actor, beforeStep=async()=>{}) {
  const requestId=uuidv7();
  await sql("INSERT INTO privacy.requests(id,subject_id,request_type) VALUES($1,$2,'delete')",[requestId,actor.id]);
  const steps=[];
  const step={async do(name,...args){steps.push(name);await beforeStep(name);return args.at(-1)();},async sleep(){}};
  const result=await new jobs.AccountDeleteWorkflow({},env).run({payload:{subjectId:actor.id,requestId},instanceId:uuidv7()},step);
  assert.equal(await value('SELECT state FROM privacy.requests WHERE id=$1',[requestId]),result.state);
  return {steps,state:result.state};
}
async function retainedExportBucket(t) {
  const require = createRequire(new URL('../../node_modules/wrangler/package.json', import.meta.url));
  const {Miniflare, convertV4MiniflareOptions} = require('miniflare');
  const storage = new Miniflare(convertV4MiniflareOptions({host:'127.0.0.1', workers:[{
    name:'four-pool', modules:true, compatibilityDate:'2026-07-27', r2Buckets:['EXPORTS'],
    script:'export default {fetch(){return new Response(null,{status:404})}}',
  }]}));
  t.after(() => storage.dispose());
  return storage.getR2Bucket('EXPORTS','four-pool');
}

test('four-pool export retries preserve ordinary history and reject mixed retained generations',async t=>{
  const {id:subjectId} = await subject();
  const requestId = uuidv7(), canonical = `exports/${subjectId}/${requestId}/g1.json`;
  await sql("INSERT INTO privacy.requests(id,subject_id,request_type,state,completed_at) VALUES($1,$2,'export','completed',now())",[requestId,subjectId]);
  t.after(async()=>{
    await sql('DELETE FROM privacy.export_manifests WHERE request_id=$1',[requestId]);
    await sql('DELETE FROM privacy.request_events WHERE request_id=$1',[requestId]);
  });
  const insert = (id,key,hash,offset) => sql(`INSERT INTO privacy.export_manifests(id,request_id,object_key,package_hash,expires_at)
    VALUES($1,$2,$3,$4,clock_timestamp()+$5::integer*interval '1 day')`,[id,requestId,key,hash,offset]);
  const latestId=uuidv7(), latestKey=canonical, latestHash='b'.repeat(64);
  await insert(uuidv7(),`exports/${subjectId}/${requestId}.json`,'a'.repeat(64),1);
  await insert(latestId,latestKey,latestHash,2);
  const lookups=[];
  const bindings={...env,ERASURE_RECOVERY:{async fetch(request) {
    assert.equal(new URL(request.url).pathname,'/lookup');
    const ref = sourceReference('jobs','lookup',{bucket:request.headers.get('x-source-bucket'),
      key:request.headers.get('x-source-key'),subjectId:request.headers.get('x-source-subject')});
    assert.equal(ref.generation,requestId);
    lookups.push(ref.key);
    return Response.json({version:'ordinary-fixture',sha256:latestHash});
  }}};
  const run = () => new jobs.AccountExportWorkflow({},bindings).run({instanceId:uuidv7(),payload:{requestId,subjectId}},
    {async do(name,...args){return args.at(-1)();},async sleep(){}});
  const manifestState = async ()=>(await sql('SELECT id,expires_at FROM privacy.export_manifests WHERE request_id=$1 ORDER BY id',[requestId])).rows;
  const before = await manifestState();
  assert.equal((await run()).state,'completed');
  assert.deepEqual(lookups,[latestKey]);
  assert.deepEqual(await manifestState(),before);
  assert.deepEqual(await value("SELECT metadata FROM privacy.request_events WHERE request_id=$1 AND event_type='completed'",[requestId]),
    {objectKey:canonical,packageHash:latestHash});
  await sql("UPDATE privacy.export_manifests SET expires_at=expires_at-interval '4 days' WHERE request_id=$1",[requestId]);
  const expired=await manifestState();
  assert.equal((await run()).state,'completed');
  assert.deepEqual(lookups,[latestKey]);
  assert.deepEqual(await manifestState(),expired);
  assert.equal(await value("SELECT count(*)::int FROM privacy.export_manifests WHERE request_id=$1 AND expires_at>clock_timestamp()",[requestId]),0);

  const retainedId=uuidv7(), retainedHash='c'.repeat(64);
  const retainedKey=`new-core/retained-exports-v1/${subjectId}/${requestId}/${retainedId}.json`;
  await insert(retainedId,retainedKey,retainedHash,-7);
  await assert.rejects(run(),/privacy_export_manifest_unreconciled/);
  assert.deepEqual(lookups,[latestKey]);
  await sql(`INSERT INTO privacy.request_events(id,request_id,event_type,metadata)
    VALUES($1,$2,'retained_export_reserved',jsonb_build_object('manifestId',$3::text,'sha256',$4::text))`,
    [uuidv7(),requestId,retainedId,retainedHash]);
  for (const offset of [-7,7]) {
    await sql("UPDATE privacy.export_manifests SET expires_at=clock_timestamp()+$2::integer*interval '1 day' WHERE id=$1",[retainedId,offset]);
    const mixed=await manifestState();
    await assert.rejects(run(),/privacy_export_manifest_unreconciled/);
    assert.deepEqual(await manifestState(),mixed);
    assert.deepEqual(lookups,[latestKey]);
  }
  await sql('DELETE FROM privacy.export_manifests WHERE id=$1',[retainedId]);
  await assert.rejects(run(),/privacy_export_manifest_unreconciled/);
  assert.deepEqual(lookups,[latestKey]);
});

test('four-pool serving intake, real export workflow and deferred storage cleanup', async t => {
  assert.deepEqual((await sql("SELECT to_regnamespace('private_recovery') IS NULL AS absent_schema, to_regrole('lythaus_erasure_recovery') IS NULL AS absent_role")).rows,
    [{absent_schema:true,absent_role:true}]);
  const actor = await subject();
  const token = await signAccessToken({userId:actor.id, privateKeyPem:signingKey, keyId});
  const pub = JSON.parse(await readFile('apps/lythaus-public-api/wrangler.jsonc', 'utf8')).vars;
  const jobsConfig = JSON.parse(await readFile('apps/lythaus-jobs/wrangler.jsonc', 'utf8')).vars;
  assert.equal(pub.MEDIA_UPLOADS_ENABLED, 'false');
  assert.equal(pub.AUTHENTICITY_ALPHA_ENABLED, 'false');
  assert.equal(pub.AUTHENTICITY_BETA_ENABLED, 'false');
  assert.equal(jobsConfig.MEDIA_PROCESSING_ENABLED, 'false');
  const exports = await retainedExportBucket(t);
  let servingPublic;
  const checkout = process.env.FOUR_POOL_SERVING_PUBLIC_WORKTREE;
  if (checkout) {
    const git = (...args) => execFileSync('git',['-C',checkout,...args],{encoding:'utf8'}).trim();
    assert.equal(git('rev-parse','HEAD'),'2961ad91f9ad62ff3276f87195b0a7a821b559e1');
    assert.equal(git('status','--porcelain','--untracked-files=no'),'');
    servingPublic = (await import(pathToFileURL(join(checkout,'apps/lythaus-public-api/src/index.ts')).href)).default;
  }
  const reviewCheckout = process.env.FOUR_POOL_REVIEW_PUBLIC_WORKTREE;
  let reviewedPublic;
  if (reviewCheckout) {
    assert.ok(servingPublic, 'run the unchanged serving control alongside the reviewed candidate');
    const src = 'apps/lythaus-public-api/src/index.ts';
    const git = (...args) => execFileSync('git',['-C',reviewCheckout,...args],{encoding:'utf8'}).trim();
    assert.equal(git('rev-parse','HEAD'),'2961ad91f9ad62ff3276f87195b0a7a821b559e1');
    assert.equal(git('diff','--name-only','HEAD'),src);
    assert.equal(git('hash-object','--path='+src,src),'4f182e2a761788b9742e9e4c7a34cafcdf4c36b6');
    reviewedPublic = (await import(pathToFileURL(join(reviewCheckout,src)).href)).default;
  }
  const publicEnv = {...pub,...env,PRIVATE_EXPORTS:exports};
  const jobsEnv = {...jobsConfig,...env,PRIVATE_EXPORTS:exports};
  const api = (method,path,body,bearer=token,handler=publicApi) => handler.fetch(new Request('https://api.lythaus.test'+path,{
    method,headers:{authorization:'Bearer '+bearer,origin:'https://app.lythaus.test','content-type':'application/json',
      'cf-connecting-ip':'192.0.2.13','idempotency-key':uuidv7()},body:body && JSON.stringify(body),
  }),publicEnv,{waitUntil(){}});
  for (const [path,status,consent] of [
    ['/api/media/uploads',404,''],
    ['/api/authenticity/alpha/cases',429,'lythaus-authenticity-private-alpha-v0.1.0'],
    ['/api/authenticity/cases',404,'lythaus-authenticity-beta-v0.1.0'],
  ]) {
    const result = await api('POST',path,{contentKind:'image',contentType:'image/png',size:128,
      checksumSha256:'a'.repeat(64),consentVersion:consent,trainingConsent:false});
    assert.equal(result.status,status,path+' '+JSON.stringify(await result.json()));
  }
  const staleMedia = uuidv7(), mediaDelivery = [];
  await jobs.default.queue({queue:'fixture-media',messages:[{id:staleMedia,body:{
    eventId:staleMedia,eventType:'media.upload.finalised',payload:{uploadSessionId:uuidv7(),objectKey:'fixture-old-source'}},
    ack(){mediaDelivery.push('ack');},retry(){mediaDelivery.push('retry');}}]},jobsEnv);
  assert.deepEqual(mediaDelivery,['retry']);
  assert.equal(await value('SELECT count(*)::int FROM system.consumer_inbox WHERE event_id=$1',[staleMedia]),0);
  const accepted = await api('POST','/api/privacy/requests',{requestType:'export'});
  assert.equal(accepted.status,202);
  const {requestId} = await accepted.json();
  const pending = (await sql('SELECT id,event_type,payload FROM system.outbox_events WHERE aggregate_id=$1',[requestId])).rows;
  assert.equal(pending.length,1);
  assert.equal(pending[0].event_type,'privacy.request.created');
  const started = [], ack = [];
  jobsEnv.ACCOUNT_EXPORT = {async create(options){started.push(options);return {id:options.id};}};
  const body = {eventType:pending[0].event_type,eventId:pending[0].id,payload:pending[0].payload,actorId:actor.id};
  const message = {id:pending[0].id,body,ack(){ack.push('ack');},retry(){ack.push('retry');}};
  for (let i=0;i<2;i++) await jobs.default.queue({queue:'fixture-local',messages:[message]},jobsEnv);
  assert.deepEqual(ack,['ack','ack']);
  assert.equal(started.length,1);
  const steps = [];
  const doStep = {async do(name,...args){steps.push(name);return args.at(-1)();},async sleep(){}};
  let failure;
  try { await new jobs.AccountExportWorkflow({},jobsEnv).run({instanceId:'fixture-export',payload:started[0].params},doStep); }
  catch (error) { failure = error; }
  assert.ok(failure);
  assert.equal(steps.at(-1),'store-export-and-complete-request',failure.message);
  assert.equal(failure.message,'recovery_service_unavailable');
  assert.equal((await exports.list()).objects.length,0);
  assert.equal(await value('SELECT count(*)::int FROM privacy.export_manifests WHERE request_id=$1',[requestId]),0);
  assert.equal(await value('SELECT state FROM privacy.requests WHERE id=$1',[requestId]),'received');
  assert.equal((await api('GET','/api/privacy/requests/'+requestId+'/export')).status,404);

  const alternative = {...jobsEnv,PRIVATE_EXPORT_RETAIN_ORIGINALS:'true'};
  const freshExport = (bindings,params) => new jobs.AccountExportWorkflow({},bindings).run({instanceId:uuidv7(),payload:params},doStep);
  const freshDelete = (params) => new jobs.AccountDeleteWorkflow({},alternative).run({instanceId:uuidv7(),payload:params},doStep);
  async function requestFor(subjectId,kind) {
    const id=uuidv7();
    await sql('INSERT INTO privacy.requests(id,subject_id,request_type) VALUES($1,$2,$3)',[id,subjectId,kind]);
    return {subjectId,requestId:id};
  }
  const {subjectId} = started[0].params;
  const legacyKey = 'exports/'+subjectId+'/'+requestId+'.json';
  const legacy = await exports.put(legacyKey,'synthetic previous database generation');
  const first = await freshExport({...alternative,PRIVATE_EXPORTS:{
    get(key) {assert.ok(key.startsWith('new-core/retained-exports-v1/'));return exports.get(key);},
    async put(key,...args){assert.ok(key.startsWith('new-core/retained-exports-v1/'));await exports.put(key,...args);throw new Error('simulated_lost_put_reply');},
  }}, {subjectId,requestId});
  assert.equal(first.state,'completed');
  const [manifest] = (await sql('SELECT id,object_key,package_hash,expires_at FROM privacy.export_manifests WHERE request_id=$1',[requestId])).rows;
  const key = manifest.object_key;
  assert.equal(key,'new-core/retained-exports-v1/'+subjectId+'/'+requestId+'/'+manifest.id+'.json');
  assert.ok(!key.startsWith('exports/'), '30-day Cloudflare expiry applies to the existing exports/ prefix');
  const original = await exports.get(key);
  const originalBytes = await original.text();
  const path = '/api/privacy/requests/'+requestId+'/export';
  const download = await api('GET',path);
  assert.equal(download.status,200);
  assert.equal(download.headers.get('cache-control'),'private, no-store');
  assert.equal(download.headers.get('x-content-sha256'),manifest.package_hash);
  assert.equal(download.headers.get('content-type'),'application/json');
  assert.equal(download.headers.get('content-disposition'),'attachment; filename="lythaus-export-'+requestId+'.json"');
  assert.equal(download.headers.get('vary'),'Origin, Authorization');
  assert.equal(await download.text(),originalBytes);
  const other=await subject();
  const otherToken=await signAccessToken({userId:other.id,privateKeyPem:signingKey,keyId});
  assert.equal((await api('GET',path,undefined,otherToken)).status,404);
  for (const handler of [servingPublic, reviewedPublic].filter(Boolean)) {
    const delivered = await api('GET',path,undefined,token,handler);
    assert.equal(delivered.status,200);
    assert.equal(delivered.headers.get('x-content-sha256'),manifest.package_hash);
    assert.equal(await delivered.text(),originalBytes);
    assert.equal((await api('GET',path,undefined,otherToken,handler)).status,404);
  }
  if (reviewedPublic) {
    const ordinary = await (await exports.get(legacyKey)).text();
    const ordinaryDigest = createHash('sha256').update(ordinary).digest('hex');
    await sql('UPDATE privacy.export_manifests SET object_key=$2,package_hash=$3 WHERE id=$1',[manifest.id,legacyKey,ordinaryDigest]);
    const headers = [];
    for (const handler of [servingPublic,reviewedPublic]) {
      const delivered = await api('GET',path,undefined,token,handler);
      assert.equal(delivered.status,200);
      assert.equal(await delivered.text(),ordinary);
      assert.equal(delivered.headers.get('x-content-sha256'),ordinaryDigest);
      assert.ok(delivered.headers.get('x-correlation-id'));
      headers.push([...delivered.headers].filter(([name])=>name!=='x-correlation-id'));
    }
    assert.deepEqual(headers[1],headers[0]);
    await sql('UPDATE privacy.export_manifests SET object_key=$2 WHERE id=$1',[manifest.id,key+'.unknown-generation']);
    let reads = 0;
    publicEnv.PRIVATE_EXPORTS = {get(){ reads++; throw new Error('unexpected_storage_read'); }};
    try {
      assert.equal((await api('GET',path,undefined,token,reviewedPublic)).status,503);
      assert.equal(reads,0);
    } finally {
      publicEnv.PRIVATE_EXPORTS = exports;
    }
    await sql('UPDATE privacy.export_manifests SET object_key=$2,package_hash=$3 WHERE id=$1',[manifest.id,key,manifest.package_hash]);
  }
  assert.equal((await freshExport(alternative,{subjectId,requestId})).state,'completed');
  assert.equal((await exports.head(key)).version,original.version);
  assert.equal(await value('SELECT count(*)::int FROM privacy.export_manifests WHERE request_id=$1',[requestId]),1);
  assert.equal(await value("SELECT metadata->>'version' FROM privacy.request_events WHERE request_id=$1 AND event_type='completed'",[requestId]),original.version);
  const damagedOwner = await subject(), damagedRequest = await requestFor(damagedOwner.id,'export');
  assert.equal((await freshExport(alternative,damagedRequest)).state,'completed');
  const damagedKey = await value('SELECT object_key FROM privacy.export_manifests WHERE request_id=$1',[damagedRequest.requestId]);
  await exports.put(damagedKey,'fixture-corruption');
  const damagedToken = await signAccessToken({userId:damagedOwner.id,privateKeyPem:signingKey,keyId});
  const corruptDownload = await api('GET','/api/privacy/requests/'+damagedRequest.requestId+'/export',undefined,damagedToken);
  assert.equal(corruptDownload.status,500);
  assert.equal((await corruptDownload.text()).includes('fixture-corruption'),false);
  if (servingPublic) {
    const changed = await api('GET','/api/privacy/requests/'+damagedRequest.requestId+'/export',undefined,damagedToken,servingPublic);
    assert.equal(changed.status,200);
    assert.equal(changed.headers.get('x-content-sha256'),await value('SELECT package_hash FROM privacy.export_manifests WHERE request_id=$1',[damagedRequest.requestId]));
    assert.equal(await changed.text(),'fixture-corruption');
  }
  if (reviewedPublic) {
    const changed = await api('GET','/api/privacy/requests/'+damagedRequest.requestId+'/export',undefined,damagedToken,reviewedPublic);
    assert.equal(changed.status,500);
    assert.equal((await changed.text()).includes('fixture-corruption'),false);
  }
  await assert.rejects(freshExport(alternative,damagedRequest),/privacy_export_unverified/);
  await sql('DELETE FROM privacy.export_manifests WHERE request_id=$1',[damagedRequest.requestId]);
  assert.equal((await freshDelete(await requestFor(damagedOwner.id,'delete'))).state,'processing');
  assert.equal(await value('SELECT count(*)::int FROM privacy.deletion_tombstones WHERE subject_id=$1',[damagedOwner.id]),0);
  await sql("UPDATE privacy.export_manifests SET expires_at=now()-interval '1 minute' WHERE id=$1",[manifest.id]);
  assert.equal((await api('GET',path)).status,404);
  for (const handler of [servingPublic,reviewedPublic].filter(Boolean)) {
    assert.equal((await api('GET',path,undefined,token,handler)).status,404);
  }
  await jobs.reconcileExpiredExports(alternative);
  assert.equal((await exports.head(key)).version,original.version);
  const deletion=await requestFor(subjectId,'delete');
  for (let i=0;i<2;i++) assert.equal((await freshDelete(deletion)).state,'processing');
  assert.equal(await value("SELECT count(*)::int FROM privacy.request_events WHERE request_id=$1 AND event_type='private_storage_reconciliation_pending'",[deletion.requestId]),1);
  assert.equal(await value("SELECT count(*)::int FROM privacy.deletion_tombstones WHERE subject_id=$1",[subjectId]),0);
  assert.equal(await value("SELECT status FROM identity.users WHERE id=$1",[subjectId]),'locked');
  assert.equal(await value("SELECT body FROM content.posts WHERE author_id=$1",[subjectId]),'Member post');
  await sql('INSERT INTO privacy.legal_holds(id,subject_id,reason) VALUES($1,$2,$3)',[uuidv7(),subjectId,'fixture']);
  assert.equal((await freshDelete(deletion)).state,'blocked');
  assert.equal(await (await exports.get(key)).text(),originalBytes);

  const inventoryClient = new pg.Client({connectionString:binding('lythaus_privacy').connectionString});
  await inventoryClient.connect();
  t.after(() => inventoryClient.end());
  const orphanOwner = await subject(), orphan = await requestFor(orphanOwner.id,'export'), orphanManifest = uuidv7();
  const prefix = 'new-core/retained-exports-v1/';
  await sql(`INSERT INTO privacy.export_manifests(id,request_id,object_key,package_hash,expires_at)
    VALUES ($1,$2,$3,$4,now()+interval '1 day')`,[orphanManifest,orphan.requestId,
    prefix+orphan.subjectId+'/'+orphan.requestId+'/'+orphanManifest+'.json','a'.repeat(64)]);
  await exports.put(prefix+'fixture-without-catalog-entry','private synthetic byte');
  await assert.rejects(inspectRetainedExportInventory(inventoryClient,{
    list:async()=>({objects:[],truncated:true}),get:()=>assert.fail('incomplete page should stop first'),
  }),/incomplete_storage_inventory/);
  const reservation = Promise.withResolvers(), release = Promise.withResolvers();
  const racingRequest = await requestFor(other.id,'export');
  const racingExport = freshExport({...alternative,PRIVATE_EXPORTS:{
    get:key=>exports.get(key),
    async put(...args){reservation.resolve();await release.promise;return exports.put(...args);},
  }},racingRequest);
  try {
    await Promise.race([reservation.promise,racingExport.then(()=>{throw new Error('expected storage barrier');})]);
    const beforeArrival = await inspectRetainedExportInventory(inventoryClient,exports,1);
    assert.deepEqual(beforeArrival,{pages:3,listed:3,reservations:3,missingManifests:1,manifestsWithoutReservation:1,
      uncertainPuts:1,missingPublished:0,verifiedPublished:1,verifiedUnpublished:0,verifiedHeld:1,
      integrityDiscrepancies:1,changedDuringObservation:0,reconciledAbsent:0,reconciledStillPresent:0,unregisteredObjects:1});
    const racingDelete=await requestFor(other.id,'delete');
    assert.equal((await freshDelete(racingDelete)).state,'processing');
    await sql('INSERT INTO privacy.legal_holds(id,subject_id,reason) VALUES($1,$2,$3)',[uuidv7(),other.id,'fixture']);
    release.resolve();
    await assert.rejects(racingExport,/privacy_export_account_unavailable/);
    const reserved = await value('SELECT object_key FROM privacy.export_manifests WHERE request_id=$1',[racingRequest.requestId]);
    assert.ok(await exports.head(reserved));
    assert.equal(await value("SELECT count(*)::int FROM privacy.request_events WHERE request_id=$1 AND event_type='completed'",[racingRequest.requestId]),0);
    assert.equal((await freshDelete(racingDelete)).state,'blocked');
    assert.equal(await value('SELECT count(*)::int FROM privacy.deletion_tombstones WHERE subject_id=$1',[other.id]),0);
    assert.equal((await exports.head(key)).version,original.version);
    assert.equal((await exports.head(legacyKey)).version,legacy.version);
    assert.equal(await (await exports.get(legacyKey)).text(),'synthetic previous database generation');
    const afterArrival = await inspectRetainedExportInventory(inventoryClient,exports,1);
    assert.deepEqual(afterArrival,{...beforeArrival,pages:4,listed:4,uncertainPuts:0,verifiedUnpublished:1,verifiedHeld:2});
  } finally {
    release.resolve();
    await Promise.allSettled([racingExport]);
  }
});
if (process.env.FOUR_POOL_REVIEW_JOBS_WORKTREE) {
  test('four-pool exact serving Jobs schedule, source fence and signed export', async t => {
    const storage = await retainedExportBucket(t);
    const owner = await subject();
    const token = await signAccessToken({userId:owner.id,privateKeyPem:signingKey,keyId});
    await exerciseServingJobs({sql,value,env,token,owner,storage});
  });
}
test('completed retained export disposition needs matching receipt and absence before account erasure resumes',async t=>{
  const actor=await subject(), outsider=await subject();
  const bucket=await retainedExportBucket(t);
  const bindings={...env,PRIVATE_EXPORTS:bucket,PRIVATE_EXPORT_RETAIN_ORIGINALS:'true'};
  assert.equal(await value("SELECT to_regrole('lythaus_erasure_recovery') IS NULL"),true);
  const requestId=uuidv7(), deleteId=uuidv7(), subjectId=actor.id;
  await sql("INSERT INTO privacy.requests(id,subject_id,request_type) VALUES($1,$3,'export'),($2,$3,'delete')",[requestId,deleteId,subjectId]);
  const steps={async do(name,...args){return args.at(-1)();},async sleep(){}};
  await new jobs.AccountExportWorkflow({},bindings).run({instanceId:uuidv7(),payload:{requestId,subjectId}},steps);
  const [manifest]=(await sql('SELECT id,object_key,package_hash FROM privacy.export_manifests WHERE request_id=$1',[requestId])).rows;
  const initial=await bucket.head(manifest.object_key);
  const sourceKey='exports/'+subjectId+'/'+requestId+'.json';
  const legacy=await bucket.put(sourceKey,'synthetic unrelated source era');
  const attempted=()=>new jobs.AccountDeleteWorkflow({},bindings).run({instanceId:uuidv7(),payload:{requestId:deleteId,subjectId}},steps);
  assert.equal((await attempted()).state,'processing');
  await sql('DELETE FROM privacy.export_manifests WHERE id=$1',[manifest.id]);
  const close = (sha,version) => sql(`INSERT INTO privacy.request_events(id,request_id,event_type,metadata)
    VALUES($1,$2,'retained_export_reconciled',$3::jsonb)`,[uuidv7(),requestId,JSON.stringify(
      {manifestId:manifest.id,sha256:sha,sourceVersion:version,disposition:'purged'})]);
  await close('0'.repeat(64),initial.version);
  assert.equal((await attempted()).state,'processing');
  await close(manifest.package_hash,'different-version');
  const syntheticAbsent = new jobs.AccountDeleteWorkflow({},{...bindings,PRIVATE_EXPORTS:{head:async()=>null}});
  assert.equal((await syntheticAbsent.run({instanceId:uuidv7(),payload:{requestId:deleteId,subjectId}},steps)).state,'processing');
  await close(manifest.package_hash,initial.version);
  assert.equal((await attempted()).state,'processing','known completed original is still in storage');
  assert.equal(await value('SELECT count(*)::int FROM privacy.deletion_tombstones WHERE subject_id=$1',[subjectId]),0);
  // The future closer's physical operation and qualified receipt are simulated only in this test.
  await bucket.delete(manifest.object_key);
  assert.equal(await bucket.head(manifest.object_key),null);
  assert.equal((await attempted()).state,'completed');
  assert.equal(await value('SELECT count(*)::int FROM privacy.deletion_tombstones WHERE subject_id=$1',[subjectId]),1);
  assert.equal((await bucket.head(sourceKey)).version,legacy.version);
  assert.equal(await value('SELECT status FROM identity.users WHERE id=$1',[outsider.id]),'active');
});
test('a held subject is retained; Jobs redacts only an unheld subject before Privacy completes erasure',async()=>{
  const traceStart = redactions.length;
  const held=await subject(), erased=await subject(), control=await subject();
  const before=await snapshot(control), hold=uuidv7();
  await sql("INSERT INTO privacy.legal_holds(id,subject_id,reason) VALUES($1,$2,'fixture')",[hold,held.id]);
  const heldBefore=await snapshot(held);
  const blocked=await erase(held);
  assert.equal(blocked.state,'blocked');
  assert.ok(!blocked.steps.includes('redact-authoritative-content'));
  const heldAfter=await snapshot(held);
  assert.equal(heldAfter.account.status,'locked');
  for(const field of ['profile','post','comment','events','inbox']) assert.deepEqual(heldAfter[field],heldBefore[field]);
  assert.equal(await value('SELECT active FROM privacy.legal_holds WHERE id=$1',[hold]),true);
  assert.equal(await value('SELECT count(*)::int FROM privacy.deletion_tombstones WHERE subject_id=$1',[held.id]),0);
  const complete=await erase(erased);
  assert.equal(complete.state,'completed');
  assert.ok(complete.steps.includes('redact-authoritative-content'));
  const after=await snapshot(erased);
  assert.equal(after.account.status,'deleted');
  assert.ok(after.account.deleted_at);
  assert.equal(after.profile,null);
  assert.equal(after.comment.body,'[deleted]'); assert.equal(after.comment.moderation_state,'blocked');
  assert.equal(after.post.body,'[deleted]'); assert.equal(after.post.moderation_state,'blocked');
  assert.equal(after.post.visibility,'private'); assert.equal(after.post.published_at,null);
  assert.deepEqual([after.events,after.inbox,after.notifications],[0,0,0]);
  assert.equal(await value('SELECT count(*)::int FROM privacy.deletion_tombstones WHERE subject_id=$1',[erased.id]),1);
  assert.deepEqual(redactions.slice(traceStart), ['comments','posts'].map(table=>({user:identities.lythaus_jobs.user,subject:erased.id,table})));
  assert.deepEqual(await snapshot(held),heldAfter);
  assert.deepEqual(await snapshot(control),before);
});
test('a hold placed after the initial evaluation blocks the Jobs redaction step',async()=>{
  const actor=await subject(), control=await subject();
  const original=await snapshot(actor), unchanged=await snapshot(control);
  const result=await erase(actor,async name=>{
    if(name==='redact-authoritative-content') await sql("INSERT INTO privacy.legal_holds(id,subject_id,reason) VALUES($1,$2,'late fixture')",[uuidv7(),actor.id]);
  });
  assert.equal(result.state,'blocked');
  assert.ok(!result.steps.includes('complete-request-and-tombstone'));
  const stopped=await snapshot(actor);
  for(const field of ['profile','post','comment','inbox','events']) assert.deepEqual(stopped[field],original[field]);
  assert.equal(stopped.account.status,'locked');
  assert.deepEqual(await snapshot(control),unchanged);
});
test('a newly committed hold between Jobs and Privacy protects the remaining account data',async(t)=>{
  const actor=await subject(), control=await subject();
  const original=await snapshot(actor), unchanged=await snapshot(control);
  const query=pg.Client.prototype.query;
  let placed=false;
  t.mock.method(pg.Client.prototype,'query',function(text,...args){
    if(!placed && this.user===identities.lythaus_privacy.user && typeof text==='string' &&
       text.includes('SELECT id FROM identity.users WHERE id = $1 FOR UPDATE') && args[0]?.[0]===actor.id){
      placed=true;
      return sql("INSERT INTO privacy.legal_holds(id,subject_id,reason) VALUES($1,$2,'between transactions')",[uuidv7(),actor.id])
        .then(()=>query.call(this,text,...args));
    }
    return query.call(this,text,...args);
  });
  const result=await erase(actor);
  assert.ok(placed); assert.equal(result.state,'blocked');
  const stopped=await snapshot(actor);
  assert.equal(stopped.account.status,'locked');
  assert.deepEqual(stopped.profile,original.profile);
  assert.equal(stopped.post.body,'[deleted]'); assert.equal(stopped.comment.body,'[deleted]');
  assert.equal(await value('SELECT count(*)::int FROM privacy.deletion_tombstones WHERE subject_id=$1',[actor.id]),0);
  assert.deepEqual(await snapshot(control),unchanged);
});
test('a hold after account redaction preserves a residual balance and the media ledger',async()=>{
  const actor = await subject();
  await sql('INSERT INTO media.storage_ledger(user_id,bytes_uploaded) VALUES ($1,200)', [actor.id]);
  const result = await erase(actor, async name => {
    if (name === 'purge-terminal-reputation-balance') {
      await sql('INSERT INTO trust.reputation_balances(user_id,points) VALUES ($1,17)', [actor.id]);
      await sql("INSERT INTO privacy.legal_holds(id,subject_id,reason) VALUES ($1,$2,'terminal fixture')", [uuidv7(),actor.id]);
    }
  });
  assert.equal(result.state, 'blocked');
  assert.equal(await value('SELECT points::int FROM trust.reputation_balances WHERE user_id=$1', [actor.id]), 17);
  assert.equal(await value('SELECT bytes_uploaded::int FROM media.storage_ledger WHERE user_id=$1', [actor.id]), 200);
  assert.equal(await value('SELECT status FROM identity.users WHERE id=$1', [actor.id]), 'deleted');
  assert.ok(!result.steps.includes('purge-media-and-mark-locator'));
  assert.equal(await value('SELECT count(*)::int FROM privacy.deletion_tombstones WHERE subject_id=$1', [actor.id]), 0);
});
test('the Jobs-only helper locks only its subject and releases it at rollback',async()=>{
  const actor=await subject(), other=await subject();
  for(const role of ['lythaus_runtime','lythaus_privacy']){
    await service(role,c=>assert.rejects(c.query('SELECT * FROM trust.lock_reputation_subject($1)',[actor.id]),{code:'42501'}));
  }
  await service('lythaus_jobs',async c=>{
    await c.query('BEGIN');
    try {
      assert.equal((await c.query('SELECT status FROM trust.lock_reputation_subject($1)',[actor.id])).rows[0].status,'active');
      await assert.rejects(sql('SELECT id FROM identity.users WHERE id=$1 FOR UPDATE NOWAIT',[actor.id]),{code:'55P03'});
      assert.equal(await value('SELECT id FROM identity.users WHERE id=$1 FOR UPDATE NOWAIT',[other.id]),other.id);
    } finally {await c.query('ROLLBACK');}
    assert.equal(await value('SELECT id FROM identity.users WHERE id=$1 FOR UPDATE NOWAIT',[actor.id]),actor.id);
  });
});
test('signed Runtime profile, feed, notification, device and idempotent replay routes',async()=>{
  const actor=await subject(), other=await subject(), baseline=await snapshot(other);
  const token=await signAccessToken({userId:actor.id,privateKeyPem:signingKey,keyId});
  async function call(method,path,body,key=uuidv7(),expected=200) {
    const response=await publicApi.fetch(new Request('https://api.lythaus.test'+path,{method,
      headers:{Authorization:'Bearer '+token,Origin:'https://app.lythaus.test','Idempotency-Key':key,
        'Content-Type':'application/json','CF-Connecting-IP':'192.0.2.50'},body:body===undefined?undefined:JSON.stringify(body)}),env,{waitUntil(){}});
    assert.equal(response.status,expected,method+' '+path+' returned '+response.status+' '+(response.ok?'':await response.clone().text()));
    return response.json();
  }
  assert.ok((await call('GET','/api/feed')).items.some(item=>item.id===actor.post));
  await call('PATCH','/api/users/me',{bio:'Updated by fixture'});
  assert.equal((await snapshot(actor)).profile.bio,'Updated by fixture');
  await call('GET','/api/notifications');
  await call('POST','/api/notifications/'+actor.notification+'/dismiss',{});
  assert.equal(await value('SELECT dismissed_at IS NOT NULL FROM feed.notifications WHERE id=$1',[actor.notification]),true);
  const key=uuidv7(), path='/api/notifications/preferences';
  const first=await call('PATCH',path,{pushEnabled:false},key);
  assert.deepEqual(await call('PATCH',path,{pushEnabled:false},key),first);
  assert.equal(await value('SELECT push_enabled FROM feed.notification_preferences WHERE user_id=$1',[actor.id]),false);
  const device=await call('POST','/api/notifications/devices',{platform:'web',token:'synthetic-device'},uuidv7(),201);
  await call('POST','/api/notifications/devices/'+device.id+'/revoke',{});
  assert.equal(await value('SELECT active FROM feed.notification_devices WHERE id=$1',[device.id]),false);
  assert.deepEqual(await snapshot(other),baseline);
});
test('release-scope evidence: news and rewards routes exercise the deferred permissions',async()=>{
  const actor=await subject();
  await sql("INSERT INTO identity.user_entitlements (user_id,subscription_tier) VALUES ($1,'black')",[actor.id]);
  const token=await signAccessToken({userId:actor.id,privateKeyPem:signingKey,keyId});
  for(const [path,relation] of [['/api/news-board','editorial.publications'],['/api/rewards/me','trust.reward_redemptions']]){
    const response=await publicApi.fetch(new Request('https://api.lythaus.test'+path,{headers:{Authorization:'Bearer '+token,Origin:'https://app.lythaus.test','CF-Connecting-IP':'192.0.2.60'}}),env,{waitUntil(){}});
    assert.equal(response.ok,false);
    assert.equal(featureDenials.get(relation),'42501',path+' '+response.status+' '+await response.text());
  }
});
test('unbound scheduled Jobs skips physical recovery scans, releases expired quota and delivers unrelated work once',async()=>{
  const id=uuidv7(),sent=[],actor=await subject(),upload=uuidv7(),caseId=uuidv7();
  await sql("INSERT INTO system.outbox_events(id,event_type,aggregate_type,aggregate_id,payload) VALUES($1,'fixture.delivery','fixture',$1,'{}')",[id]);
  await sql("INSERT INTO media.upload_sessions(id,user_id,object_key,content_type,expected_bytes,checksum_sha256,expires_at) VALUES($1,$2,$3,'image/png',1,$4,now()-interval '1 hour')",
    [upload,actor.id,`quarantine/${actor.id}/${upload}/g1`,'a'.repeat(64)]);
  await sql('INSERT INTO media.storage_ledger(user_id,bytes_reserved) VALUES($1,1)', [actor.id]);
  await sql("INSERT INTO moderation.cases(id,content_type,content_id,policy_version,source_event_id) VALUES($1,'image',$1,'fixture',$1)", [caseId]);
  await sql(`INSERT INTO moderation.authenticity_alpha(case_id,owner_id,content_kind,content_type,input_hash,original_key,state,consent_version,expires_at)
    VALUES($1,$2,'image','image/png',$3,$4,'uploading','fixture',now()-interval '1 hour')`,[caseId,actor.id,'a'.repeat(64),`alpha-original/${actor.id}/${caseId}/g1`]);
  const queue={async send(event){if(event.eventId===id)sent.push(id);}};
  function bounded(group) {
    const url=new URL(binding(group).connectionString);
    url.searchParams.set('options','-c lock_timeout=1s');
    return {connectionString:url.href};
  }
  const bindings={...env,AUDIT_QUEUE:queue,DB_JOBS_FRESH:bounded('lythaus_jobs'),DB_PRIVACY_FRESH:bounded('lythaus_privacy')};
  await sql('BEGIN');
  try {
    await sql('LOCK TABLE privacy.export_manifests,moderation.authenticity_alpha,moderation.authenticity_beta IN ACCESS EXCLUSIVE MODE');
    await jobs.default.scheduled({},bindings);
  } finally { await sql('ROLLBACK'); }
  assert.deepEqual((await sql('SELECT status,quarantine_deleted_at FROM media.upload_sessions WHERE id=$1',[upload])).rows[0],
    {status:'expired',quarantine_deleted_at:null});
  assert.equal(await value('SELECT bytes_reserved::int FROM media.storage_ledger WHERE user_id=$1',[actor.id]),0);
  await jobs.default.scheduled({},{...bindings,AUTHENTICITY_ALPHA_ENABLED:'true',AUTHENTICITY_BETA_STORAGE_ENABLED:'true'});
  assert.deepEqual((await sql('SELECT state,purge_state,purged_at FROM moderation.authenticity_alpha WHERE case_id=$1',[caseId])).rows[0],
    {state:'expired',purge_state:'pending',purged_at:null});
  assert.equal(await value('SELECT dispatched_at IS NOT NULL FROM system.outbox_events WHERE id=$1',[id]),true);
  assert.deepEqual(sent,[id]);
});
