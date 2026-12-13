import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { randomBytes, randomUUID } from 'node:crypto';
import { registerHooks } from 'node:module';
import pg from 'pg';
import { uuidv7 } from '@lythaus/security';
import { monthlyReputationShadowEnabled, MONTHLY_REPUTATION_REQUEST_EVENT, MONTHLY_REPUTATION_PAUSED } from '../../packages/db/src/monthly-reputation.ts';
import { fixtureHost, localFixtureDns } from '../../packages/db/tests/transaction-socket-fixture.mjs';

const target = new URL(process.env.PLANETSCALE_PG17_TEST_DATABASE_URL);
assert.equal(target.hostname, '127.0.0.1');
assert.equal(target.protocol, 'postgresql:');
assert.equal(target.username, 'postgres');
assert.ok(target.pathname === '/lythaus_auth_test_erasure' || (target.pathname === '/postgres' && process.env.GITHUB_ACTIONS === 'true'));
const suffix = randomUUID().replaceAll('-', '');
const database = 'lythaus_monthly_jobs_' + suffix;
const identities = Object.fromEntries(['lythaus_jobs','lythaus_privacy'].map(group =>
  [group, {user: group + '_fixture_' + suffix, password: randomBytes(32).toString('hex')}]));
const provisioner = new pg.Client({connectionString:target.href});
const isolated = new URL(target);
isolated.pathname = '/' + database;
let createdDatabase = false;
let createdLogins = false;
const config = JSON.parse(readFileSync(new URL('../../apps/lythaus-jobs/wrangler.jsonc', import.meta.url), 'utf8'));
const control = new pg.Client({connectionString: isolated.href});
const sent = [];
const calls = [];
const previousLog = console.log;
let worker, service;
const restoreDns = localFixtureDns();

function binding(group) {
  const url = new URL(isolated);
  url.hostname = fixtureHost;
  url.username = identities[group].user;
  url.password = identities[group].password;
  url.searchParams.set('sslmode', 'disable');
  return {connectionString: url.href};
}

const queueName = config.queues.producers.find(item => item.binding === 'AUDIT_QUEUE').queue;
const env = {...config.vars,
  DB_JOBS_FRESH: binding('lythaus_jobs'),
  DB_PRIVACY_FRESH: binding('lythaus_privacy'),
  MEDIA_QUARANTINE: {async delete() { throw new Error('unexpected_fixture_storage_access'); }},
  AUDIT_QUEUE: {async send(event) { sent.push(event.eventId); }},
};
const state = async id => (await control.query(
  "SELECT last_error_code, payload, dispatched_at IS NOT NULL AS dispatched, (SELECT count(*)::int FROM system.consumer_inbox WHERE event_id=e.id) AS claims FROM system.outbox_events e WHERE id=$1", [id])).rows[0];

async function seed(eventType, paused = false) {
  const id = uuidv7(), aggregateId = uuidv7();
  await control.query("INSERT INTO system.outbox_events(id,event_type,aggregate_type,aggregate_id,payload,last_error_code,dispatched_at) VALUES ($1,$2,$3,$4,$5,$6,CASE WHEN $7 THEN now() END)",
    [id,eventType,eventType === MONTHLY_REPUTATION_REQUEST_EVENT ? 'monthly_reputation_source' : 'fixture',aggregateId,{sourceId:aggregateId},paused ? MONTHLY_REPUTATION_PAUSED : null,eventType === MONTHLY_REPUTATION_REQUEST_EVENT]);
  return id;
}
async function deliver(id) {
  let acks=0, retries=0;
  const canonical = await state(id);
  await worker.queue({queue:queueName, messages:[{id,body:{eventId:id,eventType:MONTHLY_REPUTATION_REQUEST_EVENT,payload:canonical.payload},
    ack() { acks++; }, retry() { retries++; }}]}, env);
  return {acks, retries};
}
function failures(id) {
  return calls.filter(call => call.event === 'monthly_reputation_reconciliation_failed' && call.eventId === id);
}

before(async () => {
  await provisioner.connect();
  assert.match((await provisioner.query('SHOW server_version_num')).rows[0].server_version_num, /^17/);
  const template = target.pathname.slice(1);
  await provisioner.query('CREATE DATABASE ' + database + ' TEMPLATE ' + template);
  createdDatabase = true;
  await control.connect();
  await control.query('BEGIN');
  try {
    for (const [group, login] of Object.entries(identities)) {
      await control.query("CREATE ROLE " + login.user + " LOGIN NOINHERIT PASSWORD '" + login.password + "'");
      await control.query('GRANT ' + group + ' TO ' + login.user + ' WITH INHERIT TRUE, SET FALSE, ADMIN FALSE');
    }
    await control.query('COMMIT');
    createdLogins = true;
  } catch (error) {
    await control.query('ROLLBACK');
    throw error;
  }
  assert.ok(config.queues.consumers.some(item => item.queue === queueName));
  assert.deepEqual(config.triggers.crons, ['*/15 * * * *']);
  const hook = registerHooks({ resolve(specifier, context, nextResolve) {
    return specifier === 'cloudflare:workers' ? {url:'data:text/javascript,export class WorkflowEntrypoint {}',shortCircuit:true} : nextResolve(specifier,context);
  }});
  try { worker = (await import('../../apps/lythaus-jobs/src/index.ts')).default; }
  finally { hook.deregister(); }
  service = new pg.Client({connectionString: env.DB_JOBS_FRESH.connectionString});
  await service.connect();
  const identity = (await service.query('SELECT current_user AS actual, session_user AS session')).rows[0];
  assert.deepEqual(identity, {actual:identities.lythaus_jobs.user, session:identities.lythaus_jobs.user});
  console.log = value => { calls.push(JSON.parse(value)); };
});

after(async () => {
  console.log = previousLog;
  restoreDns();
  await service?.end();
  await control.end();
  try {
    if (createdDatabase) await provisioner.query('DROP DATABASE ' + database);
    if (createdLogins) for (const login of Object.values(identities)) await provisioner.query('DROP ROLE ' + login.user);
  } finally {
    await provisioner.end();
  }
});

test('release Jobs uses the exact flag permissions and safely handles delivery and replay', async () => {
  const columns = (await service.query("SELECT column_name, has_column_privilege(current_user,'system.feature_flags',column_name,'SELECT') AS allowed FROM unnest(ARRAY['flag_key','enabled','policy_version']) AS needed(column_name)")).rows;
  assert.deepEqual(columns.map(row => row.allowed), [false,false,false]);
  assert.equal((await service.query("SELECT to_regclass('trust.monthly_reputation_sources') AS marker")).rows[0].marker, null);
  const clean = await seed(MONTHLY_REPUTATION_REQUEST_EVENT);
  assert.equal(await monthlyReputationShadowEnabled(service), false);
  assert.deepEqual(await deliver(clean), {acks:1,retries:0});
  const parked = await state(clean);
  assert.equal(parked.claims,0); assert.equal(parked.last_error_code, MONTHLY_REPUTATION_PAUSED);
  assert.deepEqual(await deliver(clean), {acks:1,retries:0});
  assert.deepEqual(await state(clean), parked);
  await worker.scheduled({},env);
  assert.deepEqual(await state(clean), parked);
  assert.deepEqual(failures(clean), []);
  assert.equal(sent.includes(clean), false);

  const ddl = readFileSync(new URL('../../database/planetscale/proposals/monthly_reputation_shadow.sql', import.meta.url),'utf8');
  const grantLines = ddl.split(/\r?\n/).filter(line => line.startsWith('GRANT '));
  assert.equal(grantLines.length, 3);
  await control.query(ddl.split(/\r?\n/).filter(line => !grantLines.includes(line)).join('\n'));
  assert.ok((await service.query("SELECT to_regclass('trust.monthly_reputation_sources') IS NOT NULL AS source, to_regclass('trust.monthly_reputation_assessments') IS NOT NULL AS assessment")).rows.every(row=>row.source && row.assessment));
  await assert.rejects(monthlyReputationShadowEnabled(service), {code:'42501'});
  const incoming = await seed(MONTHLY_REPUTATION_REQUEST_EVENT);
  const untouched = await state(incoming);
  assert.deepEqual(await deliver(incoming), {acks:0,retries:1});
  assert.deepEqual(await deliver(incoming), {acks:0,retries:1});
  assert.deepEqual(await state(incoming), untouched);
  assert.ok(calls.some(call=>call.messageId===incoming && /permission denied/.test(call.error)));
  const independent = await seed('fixture.independent');
  await assert.rejects(worker.scheduled({},env), {code:'42501'});
  assert.equal(failures(clean).length, 1);
  assert.deepEqual(await state(clean), parked);
  assert.deepEqual(await state(incoming), untouched);
  assert.equal((await state(independent)).dispatched, true);
  assert.deepEqual(sent, [independent]);
  assert.equal((await control.query('SELECT count(*)::int AS total FROM trust.monthly_reputation_assessments')).rows[0].total, 0);
  await control.query('GRANT SELECT(flag_key,enabled,policy_version) ON system.feature_flags TO lythaus_jobs');
  try {
    await control.query("INSERT INTO system.feature_flags(flag_key,enabled,policy_version) VALUES ('trust.monthly_reputation_shadow',false,'disposable-disabled') ON CONFLICT (flag_key) DO UPDATE SET enabled=false");
    assert.deepEqual(await deliver(incoming), {acks:1,retries:0});
    await worker.scheduled({},env);
    const recovered = await state(incoming);
    assert.deepEqual(recovered, {...untouched, last_error_code:MONTHLY_REPUTATION_PAUSED});
    assert.deepEqual(await state(clean), parked);
    assert.deepEqual(sent, [independent]);
  } finally {
    await control.query('REVOKE SELECT(flag_key,enabled,policy_version) ON system.feature_flags FROM lythaus_jobs');
  }
});
