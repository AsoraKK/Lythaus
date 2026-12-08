import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import pg from 'pg';
import { uuidv7 } from '@lythaus/security';
import { applyHoldRequest, cleanup, digest, erase, installJournal, overdueReconciliation, recordHoldRequest, recoverPrivate, registerSource } from './helpers/new-core-private-erasure-recovery.mjs';

const require = createRequire(import.meta.url);
const { Miniflare, convertV4MiniflareOptions } = createRequire(require.resolve('wrangler/package.json'))('miniflare');
const sourceBucket = 'disposable-sealed-originals';
const archiveBucket = 'disposable-private-erasure-copies';
const syntheticBytes = Buffer.from([0,255,19,10,13,128,37,0,254,195,40,1,2,3,0,0]);
const eraserScript = `export default { async fetch(request, env) {
  if (new URL(request.url).pathname === '/run') return env.COORDINATE.fetch(request);
  const { id, key } = await request.json();
  await env.BARRIER.fetch('http://fixture.invalid/accepted', {method:'POST',body:id});
  await env.SOURCE.delete(key);
  const result = await env.BARRIER.fetch('http://fixture.invalid/applied', {method:'POST',body:id});
  return new Response(null,{status:result.status});
} };`;
const normalApp = `export default {fetch(req,env){
  const path = new URL(req.url).pathname;
  return req.method === 'GET' && path.startsWith('/media/') ? env.READ_MEDIA.fetch(req) : new Response(null,{status:404});
}};`;
const readMedia = `export default {async fetch(req,env){
  const object = await env.SOURCE.get(new URL(req.url).pathname.slice('/media/'.length));
  return new Response(object?.body ?? null,{status:object ? 200 : 404});
}};`;

test('private recovery journal and immutable R2 receipts on disposable PostgreSQL 17', async t => {
  const url = new URL(process.env.PLANETSCALE_PG17_TEST_DATABASE_URL);
  assert.equal(url.hostname,'127.0.0.1');
  assert.equal(url.pathname,'/lythaus_auth_test_erasure');
  const pool = new pg.Pool({connectionString:url.href,max:12});
  const root = await pool.connect();
  const path = mkdtempSync(join(tmpdir(),'lythaus-private-r2-'));
  let runtime, source, vault, reader, prototypeInstalled = false;
  const hooks = new Map(), arrivals = [], deletions = [];
  async function reopenStorage() {
    if (runtime) await runtime.dispose();
    const workers = [
      {name:'ordinary-app',script:normalApp,serviceBindings:{READ_MEDIA:'origin-reader'}},
      {name:'origin-reader',script:readMedia,r2Buckets:{SOURCE:sourceBucket}},
      {name:'evidence-reader',script:'export default {fetch(){return new Response(null,{status:404})}}',
        r2Buckets:{RECOVERY_PRIVATE:archiveBucket}},
      ...['eraser-a','eraser-b'].map(name => ({name,script:eraserScript,
        r2Buckets:{SOURCE:sourceBucket,RECOVERY_PRIVATE:archiveBucket},
        serviceBindings:{
          COORDINATE: async request => {
            const {id,operation} = await request.json();
            const client = await pool.connect();
            try {
              const worker = await runtime.getWorker(name);
              const resources = {
                source:await runtime.getR2Bucket('SOURCE',name), vault:await runtime.getR2Bucket('RECOVERY_PRIVATE',name),
                verifier:reader, checkpoint:async phase => hooks.get(id)?.(phase),
                deleteOriginal:async key => {
                  const result = await worker.fetch('http://fixture.invalid/remove', {method:'POST',body:JSON.stringify({id,key})});
                  if (!result.ok) throw new Error('original_delete_ack_lost');
                },
              };
              const pid = (await client.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
              arrivals.push({name,id,pid});
              await hooks.get(id)?.('worker-start-' + name);
              const state = operation === 'cleanup' ? await cleanup(client,id,resources) : await erase(client,id,resources);
              return Response.json({state});
            } catch (error) {
              return Response.json({error:error.code ?? error.message},{status:409});
            } finally {client.release();}
          },
          BARRIER: async request => {
            const id = await request.text(), phase = new URL(request.url).pathname.slice(1);
            deletions.push({name,id,phase});
            const acknowledged = await hooks.get(id)?.(phase);
            return new Response(null,{status:acknowledged === false ? 503 : 204});
          },
        },
      })),
    ];
    runtime = new Miniflare({...convertV4MiniflareOptions({
      host:'127.0.0.1',workers:workers.map(worker=>({...worker,modules:true,compatibilityDate:'2026-07-27',
        outboundService:()=>{throw new Error('fixture_outbound_forbidden');}})),
    }),resourcePersistencePath:path});
    source = await runtime.getR2Bucket('SOURCE','eraser-a');
    vault = await runtime.getR2Bucket('RECOVERY_PRIVATE','eraser-a');
    reader = await runtime.getR2Bucket('RECOVERY_PRIVATE','evidence-reader');
  }
  async function fixture(bytes = syntheticBytes) {
    const id=uuidv7(), subject=uuidv7(),key='immutable/' + uuidv7();
    await root.query('INSERT INTO identity.users(id) VALUES ($1)',[subject]);
    const sourceVersion=await registerSource(root,source,{id,key,subject,bytes});
    return {id,subject,key,sourceVersion,bytes};
  }
  async function state(f) {
    return (await root.query('SELECT * FROM recovery_trial.intents WHERE id=$1',[f.id])).rows[0];
  }
  async function run(f,operation='erase',name='eraser-a') {
    const worker = await runtime.getWorker(name);
    const response = await worker.fetch('http://fixture.invalid/run', {method:'POST',body:JSON.stringify({id:f.id,operation})});
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    return result.state;
  }
  async function hold(f) {
    const id=uuidv7();
    await root.query("INSERT INTO privacy.legal_holds(id,subject_id,reason) VALUES($1,$2,'synthetic hold')",[id,f.subject]);
    return id;
  }
  const release = id => root.query('UPDATE privacy.legal_holds SET active=false,released_at=now() WHERE id=$1',[id]);
  const age = f => root.query("UPDATE recovery_trial.intents SET created_at=created_at-interval '25 hours', resolved_at=resolved_at-interval '25 hours' WHERE id=$1",[f.id]);
  const original = async f => Buffer.from(await (await source.get(f.key)).arrayBuffer());
  const countDeletes = f => deletions.filter(event=>event.id===f.id && event.phase==='applied').length;
  try {
    await installJournal(root);
    prototypeInstalled = true;
    await reopenStorage();
    await t.test('committed hold wins admission before copy; no delete, no copy and no cleanup', async () => {
      const f=await fixture(); await hold(f);
      assert.equal(await run(f),'held');
      assert.deepEqual(await original(f),f.bytes);
      assert.equal(await reader.head(f.id),null);
      assert.equal(countDeletes(f),0);
    });
    await t.test('separately authenticated operational roles cannot enter the recovery journal', async () => {
      const logins = JSON.parse(process.env.ERASURE_FIXTURE_LOGINS);
      for (const role of ['lythaus_runtime','lythaus_jobs','lythaus_privacy']) {
        const client = new pg.Client({host:url.hostname,port:Number(url.port),database:url.pathname.slice(1),...logins[role]});
        try {
          await client.connect();
          const {rows:[result]} = await client.query(`SELECT current_user AS login,
            has_schema_privilege('recovery_trial','USAGE') AS access,
            has_schema_privilege($1,'recovery_trial','USAGE') AS group_access`,[role]);
          assert.deepEqual(result,{login:logins[role].user,access:false,group_access:false});
          await assert.rejects(client.query('SELECT id FROM recovery_trial.intents LIMIT 0'),{code:'42501'});
          await assert.rejects(client.query('SET ROLE '+role),{code:'42501'});
        } finally { await client.end(); }
      }
    });
    await t.test('two Workers with separate sessions, a committed hold, exact private recovery after storage restart', async () => {
      const f=await fixture(), other=await fixture(Buffer.from([255,2,0]));
      const secondArrived=Promise.withResolvers(), firstAdmitted=Promise.withResolvers();
      hooks.set(f.id,async phase => {
        if (phase==='worker-start-eraser-b') secondArrived.resolve();
        if (phase==='accepted') {
          firstAdmitted.resolve();
          await secondArrived.promise;
          const receipt = await state(f);
          assert.equal(receipt.phase,'admitted');
          assert.equal(receipt.source_version,f.sourceVersion);
          assert.equal(receipt.copy_version,(await reader.head(f.id)).version);
          assert.equal(receipt.sha,digest(f.bytes));
          await assert.rejects(registerSource(root,source,{...f,id:uuidv7()}),{code:'23505'});
          await hold(f);
        }
        if (phase==='applied') assert.equal((await state(f)).held,true);
      });
      const first = run(f);
      await Promise.race([firstAdmitted.promise,first.then(()=>{throw new Error('first_worker_finished_before_admission');})]);
      const second = run(f,'erase','eraser-b');
      assert.deepEqual(await Promise.all([first,second]),['held','held']);
      assert.equal(new Set(arrivals.filter(e=>e.id===f.id).map(e=>e.pid)).size,2);
      assert.equal(countDeletes(f),1);
      assert.equal(await source.head(f.key),null);
      const receipt=await state(f);
      await reopenStorage();
      const reopened = await pool.connect();
      try { assert.deepEqual(await recoverPrivate(reopened,f.id,reader),f.bytes); }
      finally { reopened.release(); }
      assert.equal((await reader.head(f.id)).version,receipt.copy_version);
      assert.deepEqual(await original(other),other.bytes);
      assert.equal(await reader.head(other.id),null);
      assert.equal(await source.head(f.key),null);
      const app = await runtime.getWorker('ordinary-app');
      const visible=await app.fetch('http://fixture.invalid/media/'+other.key);
      assert.deepEqual(Buffer.from(await visible.arrayBuffer()),other.bytes);
      for (const suffix of ['/media/'+f.key,'/media/'+f.id,'/recovery/'+f.id,'/run','/remove']) {
        assert.equal((await app.fetch('http://fixture.invalid'+suffix)).status,404);
      }
      await age(f);
      assert.equal(await run(f,'cleanup'),'held');
      assert.deepEqual(await recoverPrivate(root,f.id,reader),f.bytes);
    });
    await t.test('hold active and released during lost delete reply stays latched across retry and TTL',async()=>{
      const f=await fixture();
      hooks.set(f.id,async phase=>{
        if (phase==='accepted') await release(await hold(f));
        if (phase==='applied') return false;
      });
      await assert.rejects(run(f),/original_delete_ack_lost/);
      assert.equal((await state(f)).phase,'admitted');
      await root.query("UPDATE recovery_trial.intents SET delete_started_at=delete_started_at-interval '6 minutes' WHERE id=$1",[f.id]);
      assert.deepEqual((await overdueReconciliation(root)).find(item=>item.id===f.id),{id:f.id,operation:'source_delete'});
      hooks.delete(f.id);
      assert.equal(await run(f,'erase','eraser-b'),'held');
      assert.equal(countDeletes(f),1);
      await age(f); assert.equal(await run(f,'cleanup'),'held');
      assert.deepEqual(await recoverPrivate(root,f.id,reader),f.bytes);
    });
    await t.test('ordinary lost replies reconcile one version; 24h cleanup removes bytes and sensitive journal fields',async()=>{
      const f=await fixture();
      hooks.set(f.id,phase=>{if(phase==='after-copy')throw new Error('lost_archive_reply');});
      await assert.rejects(run(f),/lost_archive_reply/);
      const copyVersion=(await reader.head(f.id)).version;
      assert.equal((await state(f)).copy_version,null);
      assert.deepEqual(await original(f),f.bytes);
      hooks.set(f.id,phase=>phase==='applied'?false:undefined);
      await assert.rejects(run(f),/original_delete_ack_lost/);
      assert.equal((await state(f)).copy_version,copyVersion);
      hooks.delete(f.id);
      assert.equal(await run(f,'erase','eraser-b'),'removed');
      assert.equal(countDeletes(f),1);
      assert.equal(await run(f,'cleanup'),'deferred');
      await age(f);
      hooks.set(f.id,phase=>{if(phase==='after-cleanup-delete')throw new Error('lost_private_delete_reply');});
      await assert.rejects(run(f,'cleanup'),/lost_private_delete_reply/);
      hooks.delete(f.id);
      assert.equal(await run(f,'cleanup','eraser-b'),'cleaned');
      assert.equal(await run(f,'cleanup'),'cleaned');
      assert.equal(await reader.head(f.id),null);
      assert.equal(await source.head(f.key),null);
      const receipt=await state(f);
      for(const field of ['subject','source_key','source_version','copy_version','sha','size']) assert.equal(receipt[field],null);
      await assert.rejects(registerSource(root,source,{...f,id:uuidv7()}),{code:'23505'});
    });
    await t.test('copy/verifier outages and wrong bytes or archive versions leave the original in place',async()=>{
      const f=await fixture();
      for(const phase of ['before-copy','before-verification']) {
        hooks.set(f.id,value=>{if(value===phase)throw new Error('fixture_unavailable');});
        await assert.rejects(run(f),/fixture_unavailable/);
        assert.deepEqual(await original(f),f.bytes);
        assert.equal(countDeletes(f),0);
      }
      hooks.set(f.id,async phase=>{
        if(phase==='before-verification') await vault.put(f.id,Buffer.alloc(f.bytes.length,19),
          {customMetadata:{intent:f.id,sourceVersion:f.sourceVersion}});
      });
      await assert.rejects(run(f),/recovery_receipt_mismatch/);
      assert.deepEqual(await original(f),f.bytes);
      assert.equal(countDeletes(f),0);
      hooks.delete(f.id);
      await age(f);
      assert.equal(await run(f,'cleanup'),'abandoned');
      assert.equal(await reader.head(f.id),null);
      assert.deepEqual(await original(f),f.bytes);
      const g=await fixture();
      hooks.set(g.id,phase=>{if(phase==='before-final-source-check')throw new Error('interrupted');});
      await assert.rejects(run(g),/interrupted/);
      const old=await state(g);
      await vault.put(g.id,g.bytes,{customMetadata:{intent:g.id,sourceVersion:g.sourceVersion}});
      assert.notEqual((await reader.head(g.id)).version,old.copy_version);
      hooks.delete(g.id);
      await assert.rejects(run(g),/recovery_receipt_mismatch/);
      assert.deepEqual(await original(g),g.bytes);
      await vault.delete(g.id);
      await assert.rejects(run(g),/pinned_recovery_copy_missing/);
      assert.deepEqual(await original(g),g.bytes);
      assert.equal(countDeletes(g),0);
    });
    await t.test('R2 checksum failure, final archive overwrite and lost source registration preserve the original',async()=>{
      const f=await fixture(), other=await fixture();
      const rejectingWriter = {
        head: key=>vault.head(key),
        put: (key,bytes,options)=>vault.put(key,bytes,{...options,sha256:'f'.repeat(64)}),
      };
      await assert.rejects(erase(root,f.id,{source,vault:rejectingWriter,verifier:reader,
        deleteOriginal:()=>assert.fail('must preserve original')}), /checksum|SHA-256|BadDigest|digest/i);
      assert.equal(await reader.head(f.id),null);
      assert.deepEqual(await original(f),f.bytes);
      await assert.rejects(run(f),/private_upload_outcome_unknown/);
      hooks.set(other.id,async phase=>{
        if(phase==='before-final-source-check') await vault.put(other.id,other.bytes);
      });
      await assert.rejects(run(other),/recovery_version_changed/);
      assert.equal(countDeletes(other),0);
      assert.deepEqual(await original(other),other.bytes);
      const lost={id:uuidv7(),subject:other.subject,key:'immutable/'+uuidv7(),bytes:syntheticBytes};
      await assert.rejects(registerSource(root,source,lost,()=>{throw new Error('lost_source_receipt');}),/lost_source_receipt/);
      await assert.rejects(registerSource(root,source,lost),{code:'23505'});
      await assert.rejects(run(lost),/unknown_intent/);
      assert.deepEqual(await original(lost),lost.bytes);
    });
    await t.test('late private PUT after timeout cannot be retried or abandoned based on absence',async()=>{
      const f=await fixture(), release=Promise.withResolvers();
      let delayedWrite, submissions=0;
      const delayed = {
        head:key=>vault.head(key),
        put:(key,bytes,options)=>{
          submissions++;
          delayedWrite=release.promise.then(()=>vault.put(key,bytes,options));
          throw new Error('disconnected_during_upload');
        },
      };
      await assert.rejects(erase(root,f.id,{source,vault:delayed,verifier:reader,
        deleteOriginal:()=>assert.fail('source must remain intact')}),/disconnected_during_upload/);
      assert.equal(await reader.head(f.id),null);
      await age(f);
      await assert.rejects(run(f,'erase','eraser-b'),/private_upload_outcome_unknown/);
      assert.equal(await run(f,'cleanup'),'reconcile_pending_upload');
      assert.equal((await state(f)).phase,'copying');
      assert.deepEqual(await original(f),f.bytes);
      await root.query("UPDATE recovery_trial.intents SET put_started_at=put_started_at-interval '6 minutes' WHERE id=$1",[f.id]);
      assert.deepEqual((await overdueReconciliation(root)).find(item=>item.id===f.id),{id:f.id,operation:'private_upload'});
      release.resolve();
      const uploaded=await delayedWrite;
      assert.equal(await run(f),'removed');
      assert.equal((await state(f)).copy_version,uploaded.version);
      assert.equal(countDeletes(f),1);
      assert.equal(submissions,1);
      assert.equal(await run(f,'cleanup'),'deferred');
      await age(f);
      assert.equal(await run(f,'cleanup'),'cleaned');
      assert.equal(await reader.head(f.id),null);
      assert.equal((await overdueReconciliation(root)).some(item=>item.id===f.id),false);
    });
    await t.test('interruption before durable upload admission expires without a storage write',async()=>{
      const f=await fixture();
      hooks.set(f.id,phase=>{if(phase==='before-copy')throw new Error('interrupted_before_upload');});
      await assert.rejects(run(f),/interrupted_before_upload/);
      assert.equal((await state(f)).put_started_at,null);
      assert.equal(await reader.head(f.id),null);
      hooks.delete(f.id);
      await age(f);
      assert.equal(await run(f,'cleanup'),'abandoned');
      assert.deepEqual(await original(f),f.bytes);
      assert.equal(countDeletes(f),0);
    });
    await t.test('a durable pending hold wins before purge admission even before the hold is applied',async()=>{
      const f=await fixture(), unrelated=await fixture(), request=uuidv7();
      assert.equal(await run(f),'removed');
      await age(f);
      await recordHoldRequest(root,request,f.subject);
      await recordHoldRequest(root,request,f.subject);
      await assert.rejects(recordHoldRequest(root,request,unrelated.subject),/hold_request_subject_mismatch/);
      assert.equal(await run(f,'cleanup'),'held');
      await applyHoldRequest(root,request);
      await release(request);
      assert.deepEqual(await recoverPrivate(root,f.id,reader),f.bytes);
      assert.equal(await run(f,'cleanup'),'held');
    });
    await t.test('same bytes with a different source version and missing fencing prevent deletion',async()=>{
      const f=await fixture();
      hooks.set(f.id,async phase=>{if(phase==='before-final-source-check')await source.put(f.key,f.bytes);});
      await assert.rejects(run(f),/source_version_changed/);
      assert.notEqual((await source.head(f.key)).version,f.sourceVersion);
      assert.deepEqual(await original(f),f.bytes);
      assert.equal(countDeletes(f),0);
      const g=await fixture();
      await root.query('DELETE FROM recovery_trial.spent_keys WHERE key_digest=$1',[digest(g.key)]);
      await assert.rejects(run(g),/unfenced_original/);
      assert.equal(await reader.head(g.id),null);
      assert.deepEqual(await original(g),g.bytes);
    });
    await t.test('overlap latch covers a hold committed after private verification but before final admission',async()=>{
      const f=await fixture();
      hooks.set(f.id,async phase=>{if(phase==='before-final-source-check')await release(await hold(f));});
      assert.equal(await run(f),'held');
      assert.equal(countDeletes(f),0);
      assert.deepEqual(await original(f),f.bytes);
      await age(f);assert.equal(await run(f,'cleanup'),'held');
      assert.deepEqual(await recoverPrivate(root,f.id,reader),f.bytes);
    });
    await t.test('ordinary purge durably fences same-subject hold activation until lost response is reconciled',async()=>{
      const f = await fixture(), unrelated = await fixture();
      assert.equal(await run(f),'removed');
      await age(f);
      const inactive = await hold(unrelated);
      const request = uuidv7();
      await release(inactive);
      const activate = () => root.query('UPDATE privacy.legal_holds SET subject_id=$1,active=true,released_at=NULL WHERE id=$2',[f.subject,inactive]);
      hooks.set(f.id,async phase=>{
        if (phase==='before-cleanup-delete') {
          assert.equal((await state(f)).phase,'cleaning');
          await recordHoldRequest(root,request,f.subject);
          await assert.rejects(applyHoldRequest(root,request),{code:'55P03'});
          await assert.rejects(hold(f),{code:'55P03'});
          await assert.rejects(activate(),{code:'55P03'});
          await hold(unrelated);
        }
        if (phase==='after-cleanup-delete') throw new Error('uncertain_purge');
      });
      await assert.rejects(run(f,'cleanup'),/uncertain_purge/);
      await root.query("UPDATE recovery_trial.intents SET cleanup_started_at=cleanup_started_at-interval '6 minutes' WHERE id=$1",[f.id]);
      assert.deepEqual((await overdueReconciliation(root)).find(item=>item.id===f.id),{id:f.id,operation:'private_purge'});
      assert.equal(await reader.head(f.id),null);
      assert.equal((await root.query('SELECT FROM recovery_trial.hold_intake WHERE id=$1 AND applied_at IS NULL',[request])).rowCount,1);
      await assert.rejects(hold(f),{code:'55P03'});
      assert.equal((await root.query('SELECT FROM privacy.legal_holds WHERE subject_id=$1 AND active',[f.subject])).rowCount,0);
      hooks.delete(f.id);
      assert.equal(await run(f,'cleanup','eraser-b'),'cleaned');
      await applyHoldRequest(root,request);
      await applyHoldRequest(root,request);
      assert.equal((await root.query('SELECT FROM recovery_trial.hold_intake WHERE id=$1 AND applied_at IS NOT NULL',[request])).rowCount,1);
      await activate();
      assert.equal((await root.query('SELECT FROM privacy.legal_holds WHERE subject_id=$1 AND active',[f.subject])).rowCount,2);
      assert.deepEqual(await original(unrelated),unrelated.bytes);
      assert.equal(await run(unrelated),'held');
    });
  } finally {
    if (prototypeInstalled) {
      await root.query('DROP TRIGGER record_activated_hold ON privacy.legal_holds');
    }
    if (runtime) await runtime.dispose();
    assert.equal(dirname(path),resolve(tmpdir()));
    assert.match(basename(path),/^lythaus-private-r2-[a-zA-Z0-9]+$/);
    rmSync(path,{recursive:true});
    root.release();
    await pool.end();
  }
});
