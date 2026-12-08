import assert from 'node:assert/strict';
import { after, before, test, mock } from 'node:test';
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { exportJWK, exportPKCS8, generateKeyPair } from 'jose';
import { signAccessToken, uuidv7 } from '@lythaus/security';
import { fixtureHost, localFixtureDns } from '../../packages/db/tests/transaction-socket-fixture.mjs';
import { loadJobsModule } from '../../apps/lythaus-jobs/tests/helpers/load-jobs-module.mjs';
import publicApi from '../../apps/lythaus-public-api/src/index.ts';
import { runObjectRace } from './helpers/new-core-erasure-r2.mjs';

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
