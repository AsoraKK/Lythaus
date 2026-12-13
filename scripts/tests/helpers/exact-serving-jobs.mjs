import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { uuidv7 } from '@lythaus/security';
import { createTransactionalEmailDispatchMessage } from '../../../packages/security/src/transactional-email-dispatch.ts';
import { loadJobsModule } from '../../../apps/lythaus-jobs/tests/helpers/load-jobs-module.mjs';

export async function exerciseServingJobs({sql,value,env,token,owner,storage}) {
  const source = process.env.FOUR_POOL_REVIEW_JOBS_WORKTREE;
  const publicSource = process.env.FOUR_POOL_REVIEW_PUBLIC_WORKTREE;
  assert.ok(publicSource,'the signed download requires the separately reviewed Public source assembly');
  const git = (root,...args) => execFileSync('git',['-C',root,...args],{encoding:'utf8'}).trim();
  const base = '2961ad91f9ad62ff3276f87195b0a7a821b559e1';
  assert.equal(git(source,'rev-parse','HEAD'),base);
  assert.equal(git(publicSource,'rev-parse','HEAD'),base);
  const patch = await readFile(new URL('../fixtures/new-core-retained-jobs.patch',import.meta.url),'utf8');
  const files = new Set();
  for (const match of patch.matchAll(/^diff --git a\/(\S+) b\/\1\r?\n(?:new file mode \d+\r?\n)?index ([a-f0-9]{40})\.\.([a-f0-9]{40})/gm)) {
    const [,path,before,after] = match;
    files.add(path);
    if (!/^0{40}$/.test(before)) assert.equal(git(source,'rev-parse',base+':'+path),before);
    assert.equal(git(source,'hash-object','--path='+path,path),after);
  }
  assert.equal(files.size,6);
  for (const path of git(source,'diff','HEAD','--name-only').split(/\r?\n/)) assert.ok(files.has(path),path);
  const pubEntry = 'apps/lythaus-public-api/src/index.ts';
  assert.equal(git(publicSource,'hash-object','--path='+pubEntry,pubEntry),'4f182e2a761788b9742e9e4c7a34cafcdf4c36b6');
  const jobs = await loadJobsModule(source);
  const pub = (await import(pathToFileURL(join(publicSource,pubEntry)).href)).default;
  const messages = [], workflows = [];
  const emailQueue = 'lythaus-email-lifecycle-dev';
  const queue = {async send(msg){messages.push(msg);}};
  const secret = randomBytes(32).toString('base64');
  const opts = {...env,CLEAN_CUTOVER_QUEUE_ADMISSION:'destination-outbox', PRIVATE_EXPORTS:storage,
    AUTHENTICITY_ALPHA_ENABLED:'false',AUTHENTICITY_BETA_ENABLED:'false',AUTHENTICITY_BETA_STORAGE_ENABLED:'true',
    MEDIA_PROCESSING_ENABLED:'false',TRANSACTIONAL_EMAIL_DISPATCH_ENABLED:'true',TRANSACTIONAL_EMAIL_ENCRYPTION_KEY_V1:secret,
    EMAIL_LIFECYCLE_WEBHOOK_SECRET:secret,AUDIT_QUEUE:queue,PRIVACY_QUEUE:queue,NOTIFICATIONS_QUEUE:queue,
    ACCOUNT_EXPORT:{async create(cmd){workflows.push(cmd);return {id:cmd.id};}}};
  const step = {async do(name,...args){return args.at(-1)();},async sleep(){}};
  function api(method,path,body) {
    return pub.fetch(new Request('https://api.lythaus.test'+path,{method,
      headers:{authorization:'Bearer '+token,origin:'https://app.lythaus.test','content-type':'application/json',
        'cf-connecting-ip':'192.0.2.15','idempotency-key':uuidv7()},body:body && JSON.stringify(body)}),
    {...env,PRIVATE_EXPORTS:storage},{waitUntil(){}});
  }
  async function deliver(queue,body) {
    const receipts = [];
    await jobs.default.queue({queue,messages:[{id:uuidv7(),body,ack(){receipts.push('ack');},retry(){receipts.push('retry');}}]},opts);
    assert.equal(receipts.length,1);
    return receipts[0];
  }
  const post = await api('POST','/api/privacy/requests',{requestType:'export'});
  assert.equal(post.status,202);
  const {requestId} = await post.json();
  const eventId = await value('SELECT id FROM system.outbox_events WHERE aggregate_id=$1',[requestId]);
  assert.ok(eventId);
  const upload=uuidv7();
  await sql("INSERT INTO media.upload_sessions(id,user_id,object_key,content_type,expected_bytes,checksum_sha256,expires_at) VALUES($1,$2,$3,'image/png',1,$4,now()-interval '1 hour')",
    [upload,owner.id,'quarantine/'+owner.id+'/'+upload,'a'.repeat(64)]);
  await sql('INSERT INTO media.storage_ledger(user_id,bytes_reserved) VALUES($1,1)',[owner.id]);
  let physicalDeletes=0;
  opts.MEDIA_QUARANTINE = opts.MEDIA_APPROVED = {async delete(){physicalDeletes++;}};
  assert.equal(await value("SELECT to_regclass('trust.monthly_reputation_sources') IS NULL"),true);
  await jobs.default.scheduled({},opts);
  assert.equal(physicalDeletes,0);
  assert.equal(await value('SELECT bytes_reserved::int FROM media.storage_ledger WHERE user_id=$1',[owner.id]),0);
  assert.deepEqual((await sql('SELECT status,quarantine_deleted_at FROM media.upload_sessions WHERE id=$1',[upload])).rows,
    [{status:'expired',quarantine_deleted_at:null}]);
  const canonical = messages.find(body=>body.eventId===eventId);
  assert.ok(canonical);
  const sourceId=uuidv7();
  assert.equal(await deliver('fixture-privacy',{...canonical,eventId:sourceId}),'retry');
  assert.equal(await deliver('fixture-privacy',{...canonical,correlationId:uuidv7()}),'retry');
  assert.equal(await value('SELECT count(*)::int FROM system.consumer_inbox WHERE event_id IN ($1,$2)',[sourceId,eventId]),0);
  assert.equal(await deliver('fixture-privacy',canonical),'ack');
  assert.equal(await deliver('fixture-privacy',canonical),'ack');
  assert.equal(workflows.length,1);
  const run = () => new jobs.AccountExportWorkflow({},opts).run({instanceId:uuidv7(),payload:workflows[0].params},step);
  assert.equal((await run()).state,'completed');
  const manifest= (await sql('SELECT id,object_key,package_hash FROM privacy.export_manifests WHERE request_id=$1',[requestId])).rows[0];
  assert.equal(manifest.object_key,'new-core/retained-exports-v1/'+owner.id+'/'+requestId+'/'+manifest.id+'.json');
  const version = (await storage.head(manifest.object_key)).version;
  assert.equal(await value("SELECT metadata->>'version' FROM privacy.request_events WHERE request_id=$1 AND event_type='completed'",[requestId]),version);
  assert.equal((await run()).state,'completed');
  assert.equal((await storage.head(manifest.object_key)).version,version);
  const download=await api('GET','/api/privacy/requests/'+requestId+'/export');
  assert.equal(download.status,200);
  assert.equal(createHash('sha256').update(Buffer.from(await download.arrayBuffer())).digest('hex'),manifest.package_hash);
  const foreignRequest=uuidv7();
  await assert.rejects(new jobs.AccountExportWorkflow({},opts).run({instanceId:uuidv7(),
    payload:{subjectId:owner.id,requestId:foreignRequest}},step),/privacy_request_source_unmatched/);
  assert.equal(await value('SELECT count(*)::int FROM privacy.request_events WHERE request_id=$1',[foreignRequest]),0);
  const unrelated=uuidv7();
  await sql("INSERT INTO system.transactional_email_outbox(id,purpose,template_version,correlation_id,state,updated_at) VALUES($1,'verification','v1','fixture','processing',now()-interval '6 minutes')",[unrelated]);
  assert.equal(await deliver(emailQueue,await createTransactionalEmailDispatchMessage(uuidv7(),secret)),'retry');
  assert.equal(await value('SELECT state FROM system.transactional_email_outbox WHERE id=$1',[unrelated]),'processing');
  const callback=await jobs.default.fetch(new Request('https://jobs.fixture/internal/email/lifecycle',{method:'POST',
    headers:{authorization:'Bearer '+secret,'content-type':'application/json'},body:JSON.stringify({eventType:'message.delivered',messageId:'source-'+uuidv7()})}),opts);
  assert.equal(callback.status,409);
  const known=uuidv7();
  await sql("INSERT INTO system.transactional_email_outbox(id,purpose,template_version,correlation_id,state,provider,provider_message_id) VALUES($1,'verification','v1','fixture','provider_accepted','cloudflare-email',$2)",[known,'fixture-'+known]);
  assert.equal(await deliver(emailQueue,await createTransactionalEmailDispatchMessage(known,secret)),'ack');
  const matched=await jobs.default.fetch(new Request('https://jobs.fixture/internal/email/lifecycle',{method:'POST',
    headers:{authorization:'Bearer '+secret},body:JSON.stringify({eventType:'message.delivered',messageId:'fixture-'+known})}),opts);
  assert.equal(matched.status,200);
  assert.equal(await value('SELECT state FROM system.transactional_email_outbox WHERE id=$1',[known]),'delivered');
  const deletion=await api('POST','/api/privacy/requests',{requestType:'delete'});
  assert.equal(deletion.status,202);
  const {requestId:deleteId}=await deletion.json();
  const erase=()=>new jobs.AccountDeleteWorkflow({},opts).run({instanceId:uuidv7(),payload:{subjectId:owner.id,requestId:deleteId}},step);
  assert.equal((await erase()).state,'processing');
  assert.equal((await erase()).state,'processing');
  assert.equal(await value("SELECT count(*)::int FROM privacy.request_events WHERE request_id=$1 AND event_type='private_storage_reconciliation_pending'",[deleteId]),1);
  assert.equal((await storage.head(manifest.object_key)).version,version);
  assert.equal(await value('SELECT body FROM content.posts WHERE author_id=$1',[owner.id]),'Member post');
  await sql('INSERT INTO privacy.legal_holds(id,subject_id,reason) VALUES($1,$2,$3)',[uuidv7(),owner.id,'fixture']);
  assert.equal((await erase()).state,'blocked');
  await assert.rejects(new jobs.RetentionCleanupWorkflow({},opts).run({instanceId:uuidv7(),payload:{runId:'fixture'}},{
    do(){assert.fail('unsupported physical retention must stay behind the fence');},
  }),/retention_reconciliation_pending/);
  const monthlyId=uuidv7(), monthly={eventId:monthlyId,eventType:'trust.monthly_assessment.requested',
    actorId:null,correlationId:null,payload:{sourceId:monthlyId}};
  await sql("INSERT INTO system.outbox_events(id,event_type,aggregate_type,aggregate_id,payload) VALUES($1,$2,'monthly_reputation_source',$1,$3)",
    [monthlyId,monthly.eventType,monthly.payload]);
  assert.equal(await deliver('fixture-monthly',monthly),'ack');
  assert.equal(await value('SELECT last_error_code FROM system.outbox_events WHERE id=$1',[monthlyId]),'monthly_reputation_shadow_paused');
  assert.equal(await value('SELECT count(*)::int FROM system.consumer_inbox WHERE event_id=$1',[monthlyId]),0);
  await jobs.default.scheduled({},opts);
  await sql('CREATE TABLE trust.monthly_reputation_sources(id uuid PRIMARY KEY)');
  try {
    assert.equal(await deliver('fixture-monthly',monthly),'retry');
    const mandatory=uuidv7();
    await sql("INSERT INTO system.outbox_events(id,event_type,aggregate_type,aggregate_id,payload) VALUES($1,'fixture.required','fixture',$1,'{}')",[mandatory]);
    await assert.rejects(jobs.default.scheduled({},opts),{code:'42501'});
    assert.ok(messages.some(message=>message.eventId===mandatory));
  } finally {
    await sql('DROP TABLE trust.monthly_reputation_sources');
  }
}
