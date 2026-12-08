import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { uuidv7 } from '@lythaus/security';
import { createHash } from 'node:crypto';
import { writeRecoverySource } from '@lythaus/media/private-recovery';
import { recoveryTestServices } from './private-erasure-service.mjs';
import { purgeBetaMedia } from '../../../packages/db/src/authenticity-beta.ts';

const require = createRequire(import.meta.url);
const { Miniflare, convertV4MiniflareOptions } = createRequire(require.resolve('wrangler/package.json'))('miniflare');
const names = ['MEDIA_APPROVED', 'MEDIA_QUARANTINE', 'PRIVATE_EXPORTS'];

// The barrier runs inside a separate local Worker, before and after its actual R2 operation.
const script = `export default {
  async fetch(request, env) {
    const { name, key, observeSubmission } = await request.json();
    const bucket = env[name];
    async function report(phase) {
      return env.BARRIER.fetch('http://fixture.invalid/barrier', {
        method: 'POST', body: JSON.stringify({ name, key, phase, exists: Boolean(await bucket.head(key)) })
      });
    }
    await report('received');
    const deletion = bucket.delete(key);
    if (observeSubmission) {
      const observation = env.BARRIER.fetch('http://fixture.invalid/barrier', {
        method: 'POST', body: JSON.stringify({ name, key, phase: 'submitted' })
      });
      await Promise.all([deletion, observation]);
    } else {
      await deletion;
    }
    return report('applied');
  }
};`;

async function seedObjects(db, services, actor, kind) {
  const objects = [];
  for (let index = 0; index < 2; index++) {
    const id = uuidv7();
    const add = async (name, bucket, key, type, service) => {
      const bytes = Buffer.from('synthetic ' + key);
      const { version } = await writeRecoverySource(service, {bucket,key,subjectId:actor.id}, bytes, type);
      objects.push({ name, key, version });
    };
    if (kind === 'export') {
      await db("INSERT INTO privacy.requests(id,subject_id,request_type) VALUES($1,$2,'export')", [id,actor.id]);
      await add('PRIVATE_EXPORTS','exports',`exports/${actor.id}/${id}/g1.json`,'application/json',services.jobs);
      continue;
    }
    const key = `quarantine/${actor.id}/${id}/g1`;
    const bytes = Buffer.from('synthetic ' + key);
    const hash = createHash('sha256').update(bytes).digest('hex');
    const purpose = kind === 'beta' ? 'authenticity_beta' : 'standard';
    await db(`INSERT INTO media.upload_sessions(id,user_id,object_key,content_type,expected_bytes,checksum_sha256,expires_at,purpose)
      VALUES($1,$2,$3,'image/webp',$4,$5,now()+interval '1 hour',$6)`, [id,actor.id,key,bytes.length,hash,purpose]);
    if (kind !== 'approved') await add('MEDIA_QUARANTINE','quarantine',key,'image/webp',services.public);
    if (kind === 'beta') {
      const original = `beta-original/${actor.id}/${id}/g1`, run = uuidv7();
      await db("INSERT INTO moderation.cases(id,content_type,content_id,policy_version,source_event_id) VALUES($1,'image',$1,'fixture',$1)",[id]);
      await db(`INSERT INTO moderation.authenticity_beta(case_id,owner_id,upload_session_id,original_key,input_hash,consent_version,expires_at)
        VALUES($1,$2,$1,$3,$4,'fixture',now()+interval '1 hour')`,[id,actor.id,original,hash]);
      await db("INSERT INTO moderation.authenticity_beta_steps(id,case_id,revision,step,state,reuse_key) VALUES($1,$2,1,'safe','started',$3)",[run,id,run]);
      await add('MEDIA_QUARANTINE','quarantine',original,'image/webp',services.public);
      await add('MEDIA_QUARANTINE','quarantine',`beta-display/${actor.id}/${id}/${run}/g1.png`,'image/png',services.jobs);
    } else {
      const derivative = `approved/${actor.id}/${id}/g1.webp`;
      await add('MEDIA_APPROVED','approved',derivative,'image/webp',services.jobs);
      if (kind === 'approved') {
        await db("INSERT INTO media.objects(id,owner_id,object_key,content_type,byte_size,state) VALUES($1,$2,$3,'image/webp',$4,'approved')",
          [id,actor.id,derivative,Buffer.byteLength('synthetic '+derivative)]);
      }
    }
    await db("UPDATE media.upload_sessions SET expires_at=now()-interval '1 hour' WHERE id=$1", [id]);
  }
  return objects;
}

export async function runObjectRace({ kind, holdAt, loseReply, retention, sql, value, subject, jobs, env }) {
  const actor = await subject(), unrelated = await subject(), requestId = uuidv7();
  const addHold = () => sql("INSERT INTO privacy.legal_holds(id,subject_id,reason) VALUES($1,$2,'object race')",[uuidv7(),actor.id]);
  const calls = [];
  let firstKey, injected = false;
  const runtime = new Miniflare(convertV4MiniflareOptions({
    host:'127.0.0.1', modules:true, script, compatibilityDate:'2026-07-27', r2Buckets:[...names,'PRIVATE_RECOVERY'],
    outboundService: () => { throw new Error('external_fetch_forbidden'); },
    serviceBindings: { BARRIER: async request => {
      const event = await request.json();
      calls.push(event);
      if (event.phase === 'received') firstKey ??= event.key;
      if (event.key === firstKey && event.phase === holdAt && !injected) {
        if (event.phase !== 'submitted') assert.equal(event.exists, event.phase === 'received');
        await addHold();
        injected = true;
      }
      const drop = loseReply && event.key === firstKey && event.phase === 'applied' && !calls.some(e => e.dropped);
      if (drop) event.dropped = true;
      return new Response(null, {status:drop ? 503 : 204});
    } },
  }));
  try {
    const buckets = {}, sources = {}, bindings = {...env, AUTHENTICITY_BETA_STORAGE_ENABLED:'true'};
    for (const name of names) {
      const bucket = await runtime.getR2Bucket(name);
      buckets[name] = bucket;
      bindings[name] = bucket;
      sources[name] = {
        head: key => bucket.head(key), get: key => bucket.get(key), put: (...args) => bucket.put(...args),
        async delete(key) {
          assert.equal(typeof key, 'string', 'admit one external key per hold check');
          const response = await runtime.dispatchFetch('http://fixture.invalid/delete', {
            method:'POST', body:JSON.stringify({name,key,observeSubmission:holdAt === 'submitted'}),
          });
          if (!response.ok) throw new Error('disposable_ack_lost');
        },
      };
    }
    const vault = await runtime.getR2Bucket('PRIVATE_RECOVERY');
    const services = recoveryTestServices({approved:sources.MEDIA_APPROVED,quarantine:sources.MEDIA_QUARANTINE,exports:sources.PRIVATE_EXPORTS},vault);
    bindings.ERASURE_RECOVERY = services.jobs;
    const owned = await seedObjects(sql, services, actor, kind);
    const controls = await seedObjects(sql, services, unrelated, kind);
    await sql('INSERT INTO media.storage_ledger(user_id,bytes_uploaded) VALUES($1,50)', [actor.id]);
    if (retention) {
      await sql("INSERT INTO privacy.retention_rules(id,user_id,content_type,retention_period,policy_version) VALUES($1,$2,'media',interval '1 day','fixture')", [requestId,actor.id]);
      await sql("UPDATE media.objects SET created_at=now()-interval '2 days' WHERE owner_id=$1", [actor.id]);
    } else {
      await sql("INSERT INTO privacy.requests(id,subject_id,request_type) VALUES($1,$2,'delete')", [requestId,actor.id]);
    }
    if (holdAt === 'intake') await addHold();
    const counts = new Map(), instanceId = uuidv7();
    await sql(`CREATE TEMP TABLE IF NOT EXISTS fixture_workflow_steps(
      instance_id uuid NOT NULL, name text NOT NULL, result jsonb, PRIMARY KEY(instance_id,name))`);
    const step = {
      async do(name, ...args) {
        const recorded = await sql('SELECT result FROM fixture_workflow_steps WHERE instance_id=$1 AND name=$2', [instanceId,name]);
        if (recorded.rowCount) return recorded.rows[0].result;
        counts.set(name, (counts.get(name) ?? 0) + 1);
        const result = await args.at(-1)();
        await sql('INSERT INTO fixture_workflow_steps VALUES($1,$2,$3::jsonb)', [instanceId,name,JSON.stringify(result)]);
        return result;
      },
      async sleep() {},
    };
    const resume = retention
      ? () => new jobs.RetentionCleanupWorkflow({},bindings).run({instanceId,payload:{runId:requestId}},step)
      : () => new jobs.AccountDeleteWorkflow({},bindings).run({instanceId,payload:{subjectId:actor.id,requestId}},step);
    if (loseReply) await assert.rejects(resume(), /recovery_operation_unconfirmed|disposable_ack_lost/);
    if (retention) await assert.rejects(resume(), /privacy_deletion_on_hold/);
    const result = await resume();
    const held = Boolean(holdAt);
    if (retention) assert.equal(result.deletedMedia, 0);
    else {
      assert.equal(result.state, held ? 'blocked' : 'completed');
      assert.equal(await value('SELECT state FROM privacy.requests WHERE id=$1',[requestId]), result.state);
    }
    assert.equal(await value('SELECT count(*)::int FROM privacy.deletion_tombstones WHERE subject_id=$1',[actor.id]), held ? 0 : 1);
    assert.equal(await value('SELECT count(*)::int FROM media.storage_ledger WHERE user_id=$1',[actor.id]), held ? 1 : 0);
    const beforeRedaction = holdAt === 'intake' || kind === 'beta';
    assert.equal(await value('SELECT status FROM identity.users WHERE id=$1',[actor.id]),
      retention ? 'active' : beforeRedaction ? 'locked' : 'deleted');
    assert.equal(await value('SELECT body FROM content.posts WHERE id=$1',[actor.post]),
      beforeRedaction || retention ? 'Member post' : '[deleted]');
    assert.equal(await value('SELECT body FROM content.comments WHERE id=$1',[actor.comment]),
      beforeRedaction || retention ? 'Member comment' : '[deleted]');
    assert.equal(await value('SELECT status FROM identity.users WHERE id=$1',[unrelated.id]), 'active');
    const expectedCalls = holdAt === 'intake' ? 0 : held ? 1 : owned.length;
    assert.equal(calls.filter(e => e.phase === 'received').length, expectedCalls);
    assert.equal(calls.filter(e => e.phase === 'applied').length, expectedCalls);
    for (const {name,key} of [...owned,...controls]) {
      const deleted = (!held && owned.some(i=>i.key===key)) || key===firstKey;
      const object = await buckets[name].get(key);
      if (deleted) assert.equal(object, null);
      else assert.equal(await object.text(), 'synthetic ' + key);
    }
    if (kind === 'beta') {
      assert.equal(await value('SELECT count(*)::int FROM moderation.authenticity_beta WHERE owner_id=$1 AND purged_at IS NOT NULL',[actor.id]),0);
      const beforeSweep = calls.length;
      const pending = await purgeBetaMedia(bindings.DB_JOBS_FRESH, bindings.MEDIA_QUARANTINE, null, services.jobs);
      assert.ok(pending >= 2);
      assert.equal(calls.length, beforeSweep, 'scheduled beta sweep honors the same active hold');
    }
    if (held) {
      assert.equal(await value('SELECT count(*)::int FROM media.objects WHERE owner_id=$1 AND deleted_at IS NOT NULL',[actor.id]),0);
      assert.equal(await value('SELECT count(*)::int FROM media.deletion_events WHERE owner_id=$1 AND completed_at IS NOT NULL',[actor.id]),0);
      if (!retention) assert.equal(await value('SELECT count(*)::int FROM privacy.request_events WHERE request_id=$1 AND event_type=\'blocked_legal_hold\'',[requestId]),1);
    }
    const attempts = calls.length;
    assert.deepEqual(await resume(), result);
    assert.equal(calls.length, attempts);
    if (loseReply) assert.equal(counts.get(kind === 'beta' ? 'purge-private-beta' : 'purge-media-and-mark-locator'), 2);
    if (holdAt && holdAt !== 'intake') assert.equal(injected, true);
  } finally {
    await runtime.dispose();
  }
}
