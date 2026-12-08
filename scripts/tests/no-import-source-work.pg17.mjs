import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import pg from 'pg';
import { transaction } from '@lythaus/db';
import { uuidv7 } from '@lythaus/security';
import { createTransactionalEmailDispatchMessage } from '../../packages/security/src/transactional-email-dispatch.ts';
import { loadJobsModule } from '../../apps/lythaus-jobs/tests/helpers/load-jobs-module.mjs';
import { commitResponseProxy, fixtureHost, localFixtureDns } from '../../packages/db/tests/transaction-socket-fixture.mjs';
import { loadApprovedMigrations } from '../ci/planetscale-migration-manifest.mjs';

const queue = 'lythaus-moderation-dev';
const emailQueue = 'lythaus-email-lifecycle-dev';

function appeal() {
  return {eventId: uuidv7(), eventType: 'moderation.appeal.created', payload: {appealId: uuidv7()}};
}

async function deliver(worker, env, name, body) {
  const outcome = [];
  const message = {id: uuidv7(), body, ack: () => outcome.push('ack'), retry: () => outcome.push('retry')};
  await worker.queue({queue: name, messages: [message]}, env);
  assert.equal(outcome.length, 1);
  return outcome[0];
}

function fixtureEnv(url, login, secret, workflowIds) {
  const bound = new URL(url);
  bound.username = login.user;
  bound.password = login.password;
  bound.hostname = fixtureHost;
  bound.searchParams.set('sslmode', 'disable');
  return {
    DB_JOBS_FRESH: {connectionString: bound.href},
    EMAIL_LIFECYCLE_WEBHOOK_SECRET: secret,
    APPEAL_LIFECYCLE: {async create({id}) {
      assert.ok(!workflowIds.has(id), 'one workflow per appeal on this plane');
      workflowIds.add(id);
    }},
  };
}

async function callback(worker, env, messageId) {
  const req = new Request('https://jobs.fixture.invalid/internal/email/lifecycle', {
    method: 'POST',
    headers: {authorization: 'Bearer ' + env.EMAIL_LIFECYCLE_WEBHOOK_SECRET},
    body: JSON.stringify({eventType: 'message.delivered', messageId}),
  });
  return (await worker.fetch(req, env)).status;
}

async function countClaim(db, event) {
  const result = await db.query("SELECT count(*)::int AS n FROM system.consumer_inbox WHERE consumer_name='lythaus-jobs' AND event_id=$1 AND state='completed'", [event.eventId]);
  return result.rows[0].n;
}

test('two destination-isolated databases exercise late queue delivery, callback ownership and lost acknowledgements', async t => {
  const from = new URL(process.env.PLANETSCALE_PG17_TEST_DATABASE_URL);
  assert.equal(from.hostname, '127.0.0.1');
  assert.equal(from.pathname, '/lythaus_auth_test_erasure');
  const source = new pg.Client({connectionString: from.href});
  await source.connect();
  t.after(() => source.end());
  const marker = await source.query("SELECT current_setting('cluster_name') AS marker, current_setting('server_version_num')::int/10000 AS major");
  assert.deepEqual(marker.rows, [{marker:'disposable-erasure',major:17}]);

  const name = 'fixture_crossover_' + randomBytes(8).toString('hex');
  const to = new URL(from);
  to.pathname = '/' + name;
  await source.query('CREATE DATABASE ' + name + ' TEMPLATE template0');
  const destination = new pg.Client({connectionString: to.href});
  try {
    await destination.connect();
    for (const migration of loadApprovedMigrations({committedOnly: true}).migrations) {
      await destination.query(migration.contents.toString('utf8'));
    }
    const grants = readFileSync(new URL('../../database/planetscale/grants/roles.sql', import.meta.url), 'utf8');
    await destination.query(grants.replaceAll('ON DATABASE postgres', 'ON DATABASE ' + name));
    const worker = (await loadJobsModule()).default;
    const logins = JSON.parse(process.env.ERASURE_FIXTURE_LOGINS);
    const login = logins.lythaus_jobs;
    const secret = randomBytes(32).toString('hex');
    const sourceWorkflows = new Set();
    const newWorkflows = new Set();
    const oldEnv = fixtureEnv(from, login, secret, sourceWorkflows);
    const newEnv = fixtureEnv(to, login, secret, newWorkflows);
    const restoreDns = localFixtureDns();
    try {
      const oldEvent = appeal();
      const providerMessageId = 'fixture-' + uuidv7();
      const mailId = uuidv7();
      await source.query(`INSERT INTO system.transactional_email_outbox
        (id,purpose,template_version,correlation_id,state,provider,provider_message_id,accepted_at)
        VALUES($1::uuid,'verification','v1','fixture-source','provider_accepted','cloudflare-email',$2,now())`, [mailId,providerMessageId]);

      // The harness keeps consumer delivery on its source while public admission is closed.
      assert.equal(await deliver(worker, oldEnv, queue, oldEvent), 'ack');
      assert.equal(await deliver(worker, oldEnv, queue, oldEvent), 'ack');
      assert.equal(sourceWorkflows.size, 1);
      assert.equal(await countClaim(source, oldEvent), 1);
      assert.equal(await countClaim(destination, oldEvent), 0);
      assert.equal(await callback(worker, oldEnv, providerMessageId), 200);
      const lifecycle = {type:'cf.email.sending.message.delivered',payload:{messageId:providerMessageId}};
      assert.equal(await deliver(worker, oldEnv, emailQueue, lifecycle), 'ack');
      const mailReceipt = () => source.query('SELECT state,delivered_at FROM system.transactional_email_outbox WHERE id=$1', [mailId]);
      const before = (await mailReceipt()).rows;
      assert.equal(before[0].state, 'delivered');
      assert.ok(before[0].delivered_at);
      assert.equal(await callback(worker, oldEnv, providerMessageId), 200);
      assert.deepEqual((await mailReceipt()).rows, before);
      assert.equal((await destination.query('SELECT count(*)::int AS n FROM system.transactional_email_outbox')).rows[0].n, 0);

      // No provider effect or reply is repeated after an uncertain destination acknowledgement.
      const newEvent = appeal();
      await destination.query(`INSERT INTO system.outbox_events(id,event_type,aggregate_type,aggregate_id,payload)
        VALUES($1,$2,'appeal',$3,$4::jsonb)`, [newEvent.eventId,newEvent.eventType,newEvent.payload.appealId,JSON.stringify(newEvent.payload)]);
      const relayed = [];
      const cutover = {...newEnv, CLEAN_CUTOVER_QUEUE_ADMISSION:'destination-outbox',
        DB_PRIVACY_FRESH:fixtureEnv(to,logins.lythaus_privacy,secret,newWorkflows).DB_JOBS_FRESH,
        MODERATION_QUEUE:{async send(message) { relayed.push(message); }},
        TRANSACTIONAL_EMAIL_DISPATCH_ENABLED:'true', TRANSACTIONAL_EMAIL_ENCRYPTION_KEY_V1:randomBytes(32).toString('base64')};
      await worker.scheduled({},cutover);
      assert.equal(relayed.length,1);
      assert.equal(relayed[0].eventId,newEvent.eventId);
      assert.equal(await deliver(worker, cutover, queue, oldEvent), 'retry');
      assert.equal(await countClaim(destination, oldEvent), 0);
      assert.equal(await deliver(worker, cutover, queue, {...relayed[0],payload:oldEvent.payload}), 'retry');
      assert.equal(await countClaim(destination, newEvent), 0);
      await deliver(worker, cutover, queue, relayed[0]);
      assert.equal(await countClaim(destination, newEvent), 1);
      assert.equal(await countClaim(source, newEvent), 0);
      assert.equal(newWorkflows.size, 1);
      assert.equal(await deliver(worker, cutover, queue, relayed[0]), 'ack');
      assert.equal(newWorkflows.size, 1);

      const unrelated = uuidv7();
      await destination.query(`INSERT INTO system.transactional_email_outbox(id,purpose,template_version,correlation_id,state,updated_at)
        VALUES($1,'verification','v1','fixture-other','processing',now()-interval '6 minutes')`, [unrelated]);
      const signedSourceHint = await createTransactionalEmailDispatchMessage(mailId,cutover.TRANSACTIONAL_EMAIL_ENCRYPTION_KEY_V1);
      assert.equal(await deliver(worker,cutover,emailQueue,signedSourceHint),'retry');
      assert.equal((await destination.query('SELECT state FROM system.transactional_email_outbox WHERE id=$1',[unrelated])).rows[0].state,'processing');
      const knownMail = uuidv7();
      await destination.query(`INSERT INTO system.transactional_email_outbox(id,purpose,template_version,correlation_id,state,provider,provider_message_id)
        VALUES($1,'verification','v1','fixture-destination','provider_accepted','cloudflare-email',$2)`,[knownMail,'fixture-'+knownMail]);
      const knownHint = await createTransactionalEmailDispatchMessage(knownMail,cutover.TRANSACTIONAL_EMAIL_ENCRYPTION_KEY_V1);
      assert.equal(await deliver(worker,cutover,emailQueue,knownHint),'ack');
      assert.equal(await callback(worker,cutover,'fixture-'+knownMail),200);
      assert.equal((await destination.query('SELECT state FROM system.transactional_email_outbox WHERE id=$1',[unrelated])).rows[0].state,'processing');
      assert.equal(await callback(worker, cutover, providerMessageId), 409);
      assert.equal(await deliver(worker, cutover, emailQueue, lifecycle), 'retry');

      for (const mode of ['drop_before_commit','drop_committed_response']) {
        const event = appeal();
        const proxy = await commitResponseProxy(to,mode);
        try {
          const address = new URL(cutover.DB_JOBS_FRESH.connectionString);
          address.port = String(proxy.port);
          await assert.rejects(transaction({connectionString:address.href},client =>
            client.query(`INSERT INTO system.consumer_inbox(consumer_name,event_id,event_type,payload,state)
              VALUES('lythaus-jobs',$1,$2,'{}','completed')`,[event.eventId,event.eventType])),
            error => error.name === 'DatabaseCommitUncertainError' && error.outcome === 'unknown');
          assert.equal(proxy.responseDropped,true);
          assert.equal(await countClaim(destination,event),mode === 'drop_committed_response' ? 1 : 0);
          assert.equal(await countClaim(source,event),0);
        } finally { await proxy.close(); }
      }

      // Negative control. Shared physical delivery has no database-of-origin check.
      assert.equal(await callback(worker, newEnv, providerMessageId), 409);
      assert.equal(await deliver(worker, newEnv, emailQueue, lifecycle), 'retry');
      assert.equal(await deliver(worker, newEnv, queue, oldEvent), 'ack');
      assert.equal(await countClaim(destination, oldEvent), 1);
      assert.equal(newWorkflows.size, 2);
      assert.equal(sourceWorkflows.size, 1);
    } finally {
      restoreDns();
    }
  } finally {
    try { await destination.end(); }
    finally { await source.query('DROP DATABASE ' + name); }
  }
});

