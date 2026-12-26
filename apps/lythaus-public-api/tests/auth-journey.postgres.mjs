import assert from 'node:assert/strict';
import { after, mock, test } from 'node:test';
import { createHash, randomBytes } from 'node:crypto';
import pg from 'pg';
import { exportJWK, exportPKCS8, generateKeyPair } from 'jose';
import * as database from '@lythaus/db';
import * as telemetry from '@lythaus/observability';
import { encryptField, hashAuthToken, hashPassword, hmacLookup, uuidv7 } from '@lythaus/security';
import { parseRealEmailAcceptanceEvidence } from '../../../scripts/ci/real-email-acceptance-evidence.mjs';
import { observeProviderForRun } from '../../../scripts/ci/observe-auth-email-lifecycle.mjs';
import { expectedDelta } from '../../../scripts/ci/new-core-coordinator-view-projection.mjs';
import packet from '../../../database/planetscale/proposals/new-core-auth-acceptance-views.json' with { type: 'json' };

const connectionString = process.env.PLANETSCALE_PG17_TEST_DATABASE_URL;
const target = new URL(connectionString ?? 'file:///missing');
if (!['localhost', '127.0.0.1'].includes(target.hostname)
  || !(target.pathname.startsWith('/lythaus_auth_test') || (process.env.GITHUB_ACTIONS === 'true' && target.pathname === '/postgres'))) {
  throw new Error('Full auth journey tests require an explicitly local disposable PostgreSQL database');
}
const acceptanceLogin = 'fixture_acceptance_' + randomBytes(10).toString('hex');
const acceptancePassword = randomBytes(32).toString('hex');
async function withClient(work, role) {
  const url = new URL(connectionString);
  if (role === 'lythaus_auth_acceptance') {
    url.username = acceptanceLogin;
    url.password = acceptancePassword;
  }
  const client = new pg.Client({ connectionString: url.href, ssl: false, connectionTimeoutMillis: 5000 });
  await client.connect();
  try {
    await client.query("SET statement_timeout='5s'");
    if (role === 'lythaus_auth_acceptance') {
      const {rows:[state]} = await client.query(`SELECT session_user=current_user AND session_user=$1
        AND pg_has_role(current_user,$2,'USAGE') AND NOT pg_has_role(current_user,$2,'SET')
        AND NOT pg_has_role(current_user,'lythaus_admin','MEMBER') AS scoped`, [acceptanceLogin,role]);
      assert.equal(state.scoped,true);
    } else if (role) {
      assert.ok(['lythaus_runtime','lythaus_jobs'].includes(role));
      await client.query(`SET ROLE ${role}`);
    }
    return await work(client);
  }
  finally { await client.end(); }
}
const sql = (text, values) => withClient(client => client.query(text, values));
const inviteSchemaInstalled = Boolean((await sql("SELECT to_regclass('marketing.waitlist_invites') AS invite_table")).rows[0]?.invite_table);
const databaseErrors = [];
function safeDatabaseError(error) {
  const safeReason = typeof error.message === 'string' && /^(?:permission denied for (?:table|schema|sequence) [a-zA-Z0-9_.]+|permission denied for column "[a-zA-Z0-9_.]+" of relation "[a-zA-Z0-9_.]+"|must be owner of relation "[a-zA-Z0-9_.]+")$/.test(error.message)
    ? error.message : undefined;
  return { code: error.code,
    constraint: typeof error.constraint === 'string' && /^[a-zA-Z0-9_-]{1,120}$/.test(error.constraint) ? error.constraint : undefined,
    reason: safeReason };
}
mock.module('@lythaus/db', { namedExports: { ...database,
  query: (binding, text, values) => withClient(client => client.query(text, values), binding.role).catch(error=>{
    databaseErrors.push(safeDatabaseError(error));throw error;
  }),
  transaction: (binding, work) => withClient(async client => {
    await client.query('BEGIN');
    try { const result = await work(client); await client.query('COMMIT'); return result; }
    catch(error) { await client.query('ROLLBACK'); databaseErrors.push(safeDatabaseError(error)); throw error; }
  }, binding.role),
} });
const logs = [];
mock.module('@lythaus/observability', { namedExports: { ...telemetry, logEvent: event => logs.push(event) } });
const { default: worker } = await import('../src/index.ts');
const { handleEmailEnvelope } = await import('../src/email-envelope-entrypoint.ts');
mock.module('../../lythaus-auth-acceptance-coordinator/src/access-policy.ts', { namedExports: {
  accessSubject: async request => {
    if (request.headers.get('cf-access-jwt-assertion') !== 'local-synthetic-human') throw new Error('access_required');
    return 'local-synthetic-human';
  },
} });
const { default: coordinator } = await import('../../lythaus-auth-acceptance-coordinator/src/index.ts');
const { relayTransactionalEmailOutbox, applyTransactionalEmailLifecycle, dispatchTransactionalEmailQueueMessage, lockDeliverableEmail } = await import('../../lythaus-jobs/src/transactional-email-runtime.ts');
const { privateKey, publicKey } = await generateKeyPair('ES256', { extractable: true });
const keyId = 'local-auth-fixture';
const publicJwk = { ...await exportJWK(publicKey), kid: keyId, use: 'sig', alg: 'ES256' };
const env = {
  ENVIRONMENT: 'local', EXPECTED_HOSTNAMES: 'api.lythaus.test', WAITLIST_INVITES_REQUIRED: 'false',
  CORS_ALLOWED_ORIGINS: 'https://app.lythaus.test',
  WORKER_VERSION: { id: uuidv7(), tag: 'synthetic-local-test' },
  DB_APP_FRESH: {role:'lythaus_runtime'}, DB_JOBS_FRESH: {role:'lythaus_jobs'},
  AUTH_PASSWORD_PEPPER_V1: randomBytes(32).toString('base64'),
  PII_ENCRYPTION_KEY_V1: randomBytes(32).toString('base64'), PII_HMAC_KEY_V1: randomBytes(32).toString('base64'),
  TRANSACTIONAL_EMAIL_ENCRYPTION_KEY_V1: randomBytes(32).toString('base64'),
  JWT_KEY_ID: keyId, JWT_PRIVATE_KEY: await exportPKCS8(privateKey), JWT_PUBLIC_JWKS: JSON.stringify({ keys: [publicJwk] }),
  TURNSTILE_REQUIRED: 'true', TURNSTILE_SECRET_KEY: 'local-only-fixture', TURNSTILE_EXPECTED_HOSTNAMES: 'lythaus.co',
  EMAIL_PROVIDER_MODE: 'cloudflare', EMAIL_FROM: 'no-reply@mail.lythaus.test',
  EMAIL_VERIFICATION_BASE_URL: 'https://lythaus.co/verify-email?token=',
  EMAIL_PASSWORD_RESET_BASE_URL: 'https://lythaus.co/reset-password?token=',
};
const mailbox = [];
let fixtureIp = `2001:db8::${randomBytes(2).toString('hex')}`;
env.EMAIL = { send: async message => { const messageId = `synthetic-${uuidv7()}`; mailbox.push({ ...message, messageId }); return { messageId }; } };
const realFetch = globalThis.fetch;
let screeningUnavailable = false;
after(() => { globalThis.fetch = realFetch; });
globalThis.fetch = async (url, init) => {
  if (String(url).startsWith('https://api.pwnedpasswords.com/range/')) return screeningUnavailable
    ? Response.json({}, { status: 503 }) : new Response(`${'0'.repeat(35)}:0`);
  if (String(url) === 'https://challenges.cloudflare.com/turnstile/v0/siteverify') {
    const body = JSON.parse(init.body);
    return Response.json({ success: true, hostname: 'lythaus.co', action: body.response });
  }
  throw new Error('No external network is allowed in local auth fixtures');
};

async function request(path, body, { cookie, access, headers = {}, method } = {}) {
  return worker.fetch(new Request(`https://api.lythaus.test/api/auth/${path}`, {
    method: method ?? (body === undefined ? 'GET' : 'POST'),
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': fixtureIp,
      'x-correlation-id': uuidv7(), ...(cookie ? {cookie, origin:'https://app.lythaus.test','x-lythaus-auth-transport':'cookie-v1'} : {}),
      ...(access ? {authorization:`Bearer ${access}`} : {}), ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }), env);
}
function cookieOf(response) { return response.headers.get('set-cookie')?.split(';')[0]; }
function tokenOf(message) { const url = new URL(message.text.match(/https:\/\/\S+/)[0]); assert.equal(url.search,''); return new URLSearchParams(url.hash.slice(1)).get('token'); }
async function expectStatus(response, expected) {
  const body = await response.json();
  assert.equal(response.status, expected, `Expected HTTP ${expected}; received ${response.status} (${body.error ?? body.state ?? 'response'}); database codes ${JSON.stringify(databaseErrors)}`);
  assert.match(response.headers.get('cache-control'), /no-store/);
  return body;
}

test('public registration requires an invitation before creating a new identity', async () => {
  fixtureIp = '2001:db8::' + randomBytes(2).toString('hex');
  const email = 'synthetic-invite-required-' + uuidv7() + '@example.invalid';
  env.WAITLIST_INVITES_REQUIRED = 'true';
  try {
    const body = await expectStatus(await request('email', {
      mode: 'register', email, password: 'synthetic invite only passphrase', turnstileToken: 'account_signup',
    }), 400);
    assert.equal(body.error, 'invite_required');
    const lookup = hmacLookup(email, env.PII_HMAC_KEY_V1);
    assert.equal((await sql("SELECT count(*)::int AS count FROM identity.email_credentials WHERE email_lookup_hmac=decode($1,'base64')", [lookup])).rows[0].count, 0);
    assert.equal((await sql('SELECT count(*)::int AS count FROM system.transactional_email_outbox WHERE correlation_id=$1', [body.correlationId])).rows[0].count, 0);
  } finally {
    env.WAITLIST_INVITES_REQUIRED = 'false';
  }
});

test('disposable PostgreSQL plus the actual HTTP verification handler redeems an issued email-bound invite once', { skip: !inviteSchemaInstalled }, async () => {
  fixtureIp = `2001:db8::${randomBytes(2).toString('hex')}`;
  const email = `synthetic-alpha-invite-${uuidv7()}@example.invalid`;
  const password = 'synthetic alpha invite owner passphrase';
  const actorId = uuidv7();
  const waitlistId = uuidv7();
  const emailLookup = hmacLookup(email, env.PII_HMAC_KEY_V1);
  const encryptedEmail = await encryptField(email, env.PII_ENCRYPTION_KEY_V1, 'v1');
  await sql("INSERT INTO identity.users(id,status,display_name) VALUES($1,'active','Synthetic invite admin')", [actorId]);
  await sql('INSERT INTO identity.admin_memberships(user_id,access_subject_hmac,role,active) VALUES($1,decode($2,\'base64\'),\'administrator\',true)',
    [actorId, randomBytes(32).toString('base64')]);
  await sql(`INSERT INTO marketing.waitlist_signups
    (id,email_lookup_hmac,email_ciphertext,encryption_key_version,status,source,consent_version)
    VALUES($1,decode($2,'base64'),convert_to($3,'utf8'),'v1','waiting','synthetic-test','waitlist-v1')`,
    [waitlistId,emailLookup,encryptedEmail.ciphertext]);

  const oldSchemaFlag = env.WAITLIST_INVITE_SCHEMA_ENABLED;
  const oldInviteOnly = env.WAITLIST_INVITES_REQUIRED;
  const oldProvider = env.EMAIL;
  const mailboxStart = mailbox.length;
  env.WAITLIST_INVITE_SCHEMA_ENABLED = 'true';
  env.WAITLIST_INVITES_REQUIRED = 'true';
  try {
    const issued = await handleEmailEnvelope(new Request('https://api.lythaus.test/keeper-email', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ operation: 'invite', actorId, correlationId: uuidv7(), reasonCode: 'ALPHA_INVITE', email, waitlistId }),
    }), env);
    const issueBody = await issued.json();
    assert.equal(issued.status, 200, `${JSON.stringify(issueBody)}; database errors ${JSON.stringify(databaseErrors)}`);
    assert.equal(issueBody.result.deliveryState, 'queued');

    await relayTransactionalEmailOutbox(env);
    const inviteEmail = mailbox.slice(mailboxStart).find(message => message.to === email && message.subject === 'Your Lythaus invitation');
    assert.ok(inviteEmail, 'the local provider stub captured the invite email');
    const token = tokenOf(inviteEmail);
    const invited = (await sql(`SELECT id FROM identity.users WHERE id=(
      SELECT user_id FROM marketing.waitlist_invites WHERE waitlist_id=$1)`, [waitlistId])).rows[0];
    assert.ok(invited?.id);

    const wrongEmail = await request('email/verify', { token, email: 'other@example.invalid', password });
    assert.equal((await expectStatus(wrongEmail, 400)).error, 'verification_token_invalid');
    const missingEmail = await request('email/verify', { token, password });
    assert.equal((await expectStatus(missingEmail, 400)).error, 'verification_token_invalid');
    env.WAITLIST_INVITE_SCHEMA_ENABLED = 'false';
    const missingAfterRollback = await request('email/verify', { token, password });
    assert.equal((await expectStatus(missingAfterRollback, 400)).error, 'verification_token_invalid');
    env.WAITLIST_INVITE_SCHEMA_ENABLED = 'true';
    const originalTokenHash = hashAuthToken(token, 'verification');
    assert.equal((await sql(`SELECT consumed_at FROM identity.email_verification_tokens WHERE token_hash=decode($1,'base64')`,
      [originalTokenHash])).rows[0].consumed_at, null);

    await sql(`UPDATE identity.email_verification_tokens
      SET expires_at=now()-interval '1 second' WHERE token_hash=decode($1,'base64')`, [originalTokenHash]);
    const expired = await request('email/verify', { token, email, password });
    assert.equal((await expectStatus(expired, 400)).error, 'verification_token_invalid');
    assert.deepEqual((await sql(`SELECT consumed_at, superseded_at
      FROM identity.email_verification_tokens WHERE token_hash=decode($1,'base64')`, [originalTokenHash])).rows[0],
      { consumed_at: null, superseded_at: null }, 'An expired invite cannot be consumed by verification');

    const reissued = await handleEmailEnvelope(new Request('https://api.lythaus.test/keeper-email', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ operation: 'invite', actorId, correlationId: uuidv7(), reasonCode: 'ALPHA_INVITE', email, waitlistId }),
    }), env);
    const reissueBody = await reissued.json();
    assert.equal(reissued.status, 200, `${JSON.stringify(reissueBody)}; database errors ${JSON.stringify(databaseErrors)}`);
    assert.equal(reissueBody.result.deliveryState, 'queued');
    await relayTransactionalEmailOutbox(env);
    const replacementEmail = mailbox.slice(mailboxStart).find(message =>
      message.to === email && message.subject === 'Your Lythaus invitation' && message.messageId !== inviteEmail.messageId);
    assert.ok(replacementEmail, 'The expired invitation was reissued through the local email provider stub');
    const replacementToken = tokenOf(replacementEmail);
    assert.notEqual(replacementToken, token);
    assert.equal((await sql(`SELECT superseded_at IS NOT NULL AS superseded
      FROM identity.email_verification_tokens WHERE token_hash=decode($1,'base64')`, [originalTokenHash])).rows[0].superseded, true);

    const concurrentResponses = await Promise.all([
      request('email/verify', { token: replacementToken, email, password }),
      request('email/verify', { token: replacementToken, email, password }),
    ]);
    const concurrentOutcomes = await Promise.all(concurrentResponses.map(async response => ({
      status: response.status,
      body: await response.json(),
      cacheControl: response.headers.get('cache-control'),
    })));
    assert.deepEqual(concurrentOutcomes.map(outcome => outcome.status).sort(), [200, 400], JSON.stringify(concurrentOutcomes));
    assert.ok(concurrentOutcomes.every(outcome => /no-store/.test(outcome.cacheControl ?? '')));
    assert.deepEqual(concurrentOutcomes.find(outcome => outcome.status === 200)?.body, { state: 'verified' });
    assert.equal(concurrentOutcomes.find(outcome => outcome.status === 400)?.body.error, 'verification_token_invalid');
    const account = (await sql(`SELECT u.status,c.verified_at IS NOT NULL AS email_verified,
      i.redeemed_at IS NOT NULL AS invite_redeemed,w.status AS waitlist_status
      FROM identity.users u JOIN identity.email_credentials c ON c.user_id=u.id
      JOIN marketing.waitlist_invites i ON i.user_id=u.id
      JOIN marketing.waitlist_signups w ON w.id=i.waitlist_id WHERE u.id=$1`, [invited.id])).rows[0];
    assert.deepEqual(account, { status: 'active', email_verified: true, invite_redeemed: true, waitlist_status: 'converted' });
    assert.equal((await expectStatus(await request('email/verify', { token: replacementToken, email, password }), 400)).error, 'verification_token_invalid');

    env.WAITLIST_INVITE_SCHEMA_ENABLED = 'false';
    const genericToken = `synthetic-generic-verification-${uuidv7()}`;
    const genericTokenHash = hashAuthToken(genericToken, 'verification');
    await sql(`INSERT INTO identity.email_verification_tokens(id,user_id,token_hash,expires_at)
      VALUES($1,$2,decode($3,'base64'),now()+interval '30 minutes')`, [uuidv7(), invited.id, genericTokenHash]);
    assert.equal((await expectStatus(await request('email/verify', { token: genericToken, email, password }), 400)).error,
      'verification_token_invalid', 'an invite-linked user cannot bypass a redeemed invite with a generic verification token');
    assert.equal((await sql(`SELECT consumed_at FROM identity.email_verification_tokens WHERE token_hash=decode($1,'base64')`,
      [genericTokenHash])).rows[0].consumed_at, null);

    const heldEmail = `synthetic-alpha-held-${uuidv7()}@example.invalid`;
    const heldEmailLookup = hmacLookup(heldEmail, env.PII_HMAC_KEY_V1);
    const heldEmailCiphertext = await encryptField(heldEmail, env.PII_ENCRYPTION_KEY_V1, 'v1');
    const heldWaitlistId = uuidv7();
    await sql(`INSERT INTO marketing.waitlist_signups
      (id,email_lookup_hmac,email_ciphertext,encryption_key_version,status,source,consent_version)
      VALUES($1,decode($2,'base64'),convert_to($3,'utf8'),'v1','waiting','synthetic-test','waitlist-v1')`,
      [heldWaitlistId, heldEmailLookup, heldEmailCiphertext.ciphertext]);
    env.WAITLIST_INVITE_SCHEMA_ENABLED = 'true';
    const heldIssue = await handleEmailEnvelope(new Request('https://api.lythaus.test/keeper-email', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ operation: 'invite', actorId, correlationId: uuidv7(), reasonCode: 'ALPHA_INVITE', email: heldEmail, waitlistId: heldWaitlistId }),
    }), env);
    assert.equal(heldIssue.status, 200, `Held invite fixture could not be issued; database errors ${JSON.stringify(databaseErrors)}`);
    await relayTransactionalEmailOutbox(env);
    const heldInviteEmail = mailbox.slice(mailboxStart).find(message =>
      message.to === heldEmail && message.subject === 'Your Lythaus invitation');
    assert.ok(heldInviteEmail, 'the local provider stub captured the held-invite email');
    let heldToken = tokenOf(heldInviteEmail);
    let heldInvite = (await sql('SELECT user_id, outbox_id FROM marketing.waitlist_invites WHERE waitlist_id=$1', [heldWaitlistId])).rows[0];
    const heldUserId = heldInvite?.user_id;
    assert.ok(heldUserId);
    assert.ok(heldInvite?.outbox_id);

    env.WAITLIST_INVITE_SCHEMA_ENABLED = 'false';
    const beforeResend = (await sql(`SELECT
      (SELECT count(*)::int FROM identity.email_verification_tokens WHERE user_id=$1) AS tokens,
      (SELECT count(*)::int FROM system.transactional_email_outbox WHERE user_id=$1 AND purpose='verification') AS verification_outbox`, [heldUserId])).rows[0];
    assert.deepEqual(await expectStatus(await request('email', {
      mode: 'resend_verification', email: heldEmail, turnstileToken: 'verification_resend',
    }), 202), { state: 'verification_required' });
    const afterResend = (await sql(`SELECT
      (SELECT count(*)::int FROM identity.email_verification_tokens WHERE user_id=$1) AS tokens,
      (SELECT count(*)::int FROM system.transactional_email_outbox WHERE user_id=$1 AND purpose='verification') AS verification_outbox`, [heldUserId])).rows[0];
    assert.deepEqual(afterResend, beforeResend, 'a disabled flag cannot mint a generic verification challenge for an invited account');

    const privateResend = await handleEmailEnvelope(new Request('https://api.lythaus.test/keeper-email', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ operation: 'resend', actorId, correlationId: uuidv7(), reasonCode: 'ALPHA_INVITE', userId: heldUserId }),
    }), env);
    assert.equal(privateResend.status, 409);
    assert.deepEqual(await privateResend.json(), { error: 'waitlist_invite_not_eligible', workerVersion: env.WORKER_VERSION.id });

    const legacyGenericToken = `synthetic-legacy-generic-verification-${uuidv7()}`;
    const legacyGenericChallengeId = uuidv7();
    const legacyGenericOutboxId = uuidv7();
    await sql(`INSERT INTO identity.email_verification_tokens(id,user_id,token_hash,expires_at)
      VALUES($1,$2,decode($3,'base64'),now()+interval '30 minutes')`,
      [legacyGenericChallengeId, heldUserId, hashAuthToken(legacyGenericToken, 'verification')]);
    await sql(`INSERT INTO system.transactional_email_outbox
      (id,user_id,contact_email_user_id,purpose,challenge_id,template_version,state,
       delivery_envelope_ciphertext,delivery_envelope_encryption_key_version,correlation_id)
      VALUES($1,$2,$2,'verification',$3,'v1','processing','synthetic-envelope','v1',$4)`,
      [legacyGenericOutboxId, heldUserId, legacyGenericChallengeId, uuidv7()]);
    await sql(`UPDATE identity.email_verification_tokens SET superseded_at=now()
      WHERE id=(SELECT challenge_id FROM marketing.waitlist_invites WHERE waitlist_id=$1)`, [heldWaitlistId]);
    const beforeLegacyDelivery = mailbox.length;
    const legacyGenericAllowed = await withClient(async client => {
      await client.query('BEGIN');
      try {
        const allowed = await lockDeliverableEmail(client, legacyGenericOutboxId, heldUserId, false, 'verification');
        await client.query('COMMIT');
        return allowed;
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
    }, 'lythaus_jobs');
    assert.equal(legacyGenericAllowed, false, 'the Jobs relay cancels a legacy generic verification for an invite-linked account');
    assert.equal(mailbox.length, beforeLegacyDelivery, 'a stale generic verification never reaches the local provider stub');
    assert.deepEqual((await sql(`SELECT state,delivery_envelope_ciphertext FROM system.transactional_email_outbox WHERE id=$1`,
      [legacyGenericOutboxId])).rows[0], { state: 'cancelled', delivery_envelope_ciphertext: null });
    assert.equal((await sql(`SELECT consumed_at FROM identity.email_verification_tokens WHERE id=$1`,
      [legacyGenericChallengeId])).rows[0].consumed_at, null);

    env.WAITLIST_INVITE_SCHEMA_ENABLED = 'true';
    const recoveredIssue = await handleEmailEnvelope(new Request('https://api.lythaus.test/keeper-email', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ operation: 'invite', actorId, correlationId: uuidv7(), reasonCode: 'ALPHA_INVITE', email: heldEmail, waitlistId: heldWaitlistId }),
    }), env);
    assert.equal(recoveredIssue.status, 200, `A superseded but unconsumed invitation remains admin-reissuable; database errors ${JSON.stringify(databaseErrors)}`);
    await relayTransactionalEmailOutbox(env);
    const recoveredInviteEmail = mailbox.slice(beforeLegacyDelivery).find(message =>
      message.to === heldEmail && message.subject === 'Your Lythaus invitation');
    assert.ok(recoveredInviteEmail, 'the admin reissue delivers a fresh email-bound invitation');
    const recoveredToken = tokenOf(recoveredInviteEmail);
    assert.notEqual(recoveredToken, heldToken);
    heldToken = recoveredToken;
    heldInvite = (await sql('SELECT user_id, outbox_id FROM marketing.waitlist_invites WHERE waitlist_id=$1', [heldWaitlistId])).rows[0];
    assert.equal(heldInvite.user_id, heldUserId);

    await sql('UPDATE marketing.waitlist_signups SET retention_hold=true WHERE id=$1', [heldWaitlistId]);
    await sql("UPDATE system.transactional_email_outbox SET state='processing' WHERE id=$1", [heldInvite.outbox_id]);
    const deliveryAllowed = await withClient(async client => {
      await client.query('BEGIN');
      try {
        const allowed = await lockDeliverableEmail(client, heldInvite.outbox_id, heldUserId, false, 'invite');
        await client.query('COMMIT');
        return allowed;
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
    }, 'lythaus_jobs');
    assert.equal(deliveryAllowed, false, 'the Jobs relay still cancels a revoked invite when its flag is off');
    assert.equal((await expectStatus(await request('email/verify', { token: heldToken, email: heldEmail, password }), 400)).error,
      'verification_token_invalid', 'a retention-held and revoked invitation stays blocked when the schema flag is off');
    const heldState = (await sql(`SELECT i.revoked_at IS NOT NULL AS revoked, t.consumed_at,
      u.status AS user_status, w.retention_hold
      FROM marketing.waitlist_invites i
      JOIN identity.email_verification_tokens t ON t.id=i.challenge_id
      JOIN identity.users u ON u.id=i.user_id
      JOIN marketing.waitlist_signups w ON w.id=i.waitlist_id
      WHERE i.user_id=$1`, [heldUserId])).rows[0];
    assert.deepEqual(heldState, { revoked: true, consumed_at: null, user_status: 'relink_required', retention_hold: true });
  } finally {
    env.WAITLIST_INVITE_SCHEMA_ENABLED = oldSchemaFlag;
    env.WAITLIST_INVITES_REQUIRED = oldInviteOnly;
    env.EMAIL = oldProvider;
  }
});

test('real PostgreSQL + real API handler: signup, mailbox-owned setup, cookie session, reset and revocation', async t => {
  fixtureIp = `2001:db8::${randomBytes(2).toString('hex')}`;
  const email = `synthetic-${uuidv7()}@example.invalid`;
  const preregisteredPassword = 'synthetic attacker passphrase';
  const password = 'synthetic mailbox owner passphrase';
  const newPassword = 'synthetic changed owner passphrase';
  screeningUnavailable = true;
  try {
    const unavailable = await request('email', { mode:'register', email, password, turnstileToken:'account_signup' });
    assert.equal((await expectStatus(unavailable,503)).error,'password_screening_unavailable');
  } finally { screeningUnavailable = false; }
  await expectStatus(await request('email',{mode:'register',email,password:preregisteredPassword,turnstileToken:'account_signup'}),202);
  const lookup = hmacLookup(email,env.PII_HMAC_KEY_V1);
  const record = (await sql("SELECT u.id,c.verified_at FROM identity.users u JOIN identity.email_credentials c ON c.user_id=u.id WHERE c.email_lookup_hmac=decode($1,'base64')",[lookup])).rows[0];
  assert.equal(record.verified_at,null);
  assert.equal((await expectStatus(await request('email',{mode:'login',email,password:preregisteredPassword}),400)).error,'email_verification_required');
  await sql("UPDATE identity.email_verification_tokens SET created_at=now()-interval '31 seconds' WHERE user_id=$1",[record.id]);
  const recoveryKey=uuidv7(), suppliedReference=uuidv7();
  const setupResponse=await request('password/reset/request',{email,turnstileToken:'password_reset_request'},
    {headers:{'idempotency-key':recoveryKey,'x-correlation-id':suppliedReference}});
  const setup=await expectStatus(setupResponse,202);
  assert.equal(setup.state,'reset_if_eligible');
  assert.notEqual(setup.correlationId,suppliedReference,'Anonymous callers cannot choose the support reference');
  assert.equal(setupResponse.headers.get('x-correlation-id'),setup.correlationId);
  const retryResponse=await request('password/reset/request',{email,turnstileToken:'unused-new-challenge'},
    {headers:{'idempotency-key':recoveryKey}});
  assert.deepEqual(await expectStatus(retryResponse,202),setup);
  assert.equal(retryResponse.headers.get('x-correlation-id'),setup.correlationId);
  const setupMessage=(await sql(`SELECT purpose,state,
    EXISTS(SELECT 1 FROM identity.email_verification_tokens t WHERE t.id=o.challenge_id AND t.user_id=$2 AND t.consumed_at IS NULL AND t.superseded_at IS NULL) AS usable_challenge
    FROM system.transactional_email_outbox o WHERE correlation_id=$1`,[setup.correlationId,record.id])).rows;
  assert.deepEqual(setupMessage,[{purpose:'verification',state:'queued',usable_challenge:true}]);
  assert.equal((await sql('SELECT count(*)::int n FROM identity.password_reset_tokens WHERE user_id=$1',[record.id])).rows[0].n,0);
  await relayTransactionalEmailOutbox(env);
  const initial = mailbox.find(message => message.to === email && message.subject.includes('Verify'));
  assert.ok(initial,'Local provider capture received verification');
  const token = tokenOf(initial);
  const providerRow = (await sql('SELECT state,delivery_envelope_ciphertext FROM system.transactional_email_outbox WHERE provider_message_id=$1',[initial.messageId])).rows[0];
  assert.deepEqual(providerRow,{state:'provider_accepted',delivery_envelope_ciphertext:null});
  await withClient(client => applyTransactionalEmailLifecycle(client,{eventType:'message.delivered',messageId:initial.messageId}));
  await expectStatus(await request(`email/verify?token=${token}`,undefined),404);
  await expectStatus(await request('email/verify',{token,email,password:'too short'}),400);
  await expectStatus(await request('email/verify',{token,email:'wrong@example.invalid',password}),400);
  assert.equal((await sql("SELECT consumed_at FROM identity.email_verification_tokens WHERE token_hash=decode($1,'base64')",[hashAuthToken(token,'verification')])).rows[0].consumed_at,null);
  await expectStatus(await request('email/verify',{token,email,password}),200);
  await expectStatus(await request('email/verify',{token,email,password}),400);
  await expectStatus(await request('email',{mode:'login',email,password:preregisteredPassword}),401);
  const login = await request('email',{mode:'login',email,password},{headers:{origin:'https://app.lythaus.test','x-lythaus-auth-transport':'cookie-v1'}});
  const session = await expectStatus(login,200);
  assert.equal(session.refreshToken,undefined);
  assert.match(login.headers.get('set-cookie'),/HttpOnly; Secure; SameSite=Strict/);
  const info = await expectStatus(await request('userinfo',undefined,{access:session.accessToken}),200);
  assert.equal(info.id,record.id);
  const refresh = await request('refresh',{}, {cookie:cookieOf(login)});
  const refreshed = await expectStatus(refresh,200);
  await expectStatus(await request('password/reset/request',{email,turnstileToken:'password_reset_request'}),202);
  await relayTransactionalEmailOutbox(env);
  const resetMessage = mailbox.find(message=>message.to===email&&message.subject.includes('Reset'));
  assert.ok(resetMessage,'Local provider capture received reset');
  assert.notEqual(resetMessage.messageId,initial.messageId);
  const resetToken = tokenOf(resetMessage);
  await expectStatus(await request('password/reset/complete',{token:resetToken,password:newPassword}),200);
  await expectStatus(await request('password/reset/complete',{token:resetToken,password:newPassword}),400);
  await expectStatus(await request('email',{mode:'login',email,password}),401);
  await expectStatus(await request('refresh',{}, {cookie:cookieOf(refresh)}),401);
  await expectStatus(await request('userinfo',undefined,{access:refreshed.accessToken}),401);
  const relogin=await request('email',{mode:'login',email,password:newPassword},{headers:{origin:'https://app.lythaus.test','x-lythaus-auth-transport':'cookie-v1'}});
  await expectStatus(relogin,200);
  const browserHeaders={origin:'https://app.lythaus.test','x-lythaus-auth-transport':'cookie-v1'};
  const stateBeforeEmptyLogout=(await sql(`SELECT token_version,
    (SELECT count(*)::int FROM identity.auth_sessions WHERE user_id=$1 AND revoked_at IS NULL) AS sessions
    FROM identity.users WHERE id=$1`,[record.id])).rows[0];
  const emptyLogout=await request('logout',{}, {headers:browserHeaders});
  assert.deepEqual(await expectStatus(emptyLogout,200),{loggedOut:true,sessionRevocation:'no_browser_session'});
  assert.match(emptyLogout.headers.get('set-cookie'),/Max-Age=0/);
  assert.deepEqual((await sql(`SELECT token_version,
    (SELECT count(*)::int FROM identity.auth_sessions WHERE user_id=$1 AND revoked_at IS NULL) AS sessions
    FROM identity.users WHERE id=$1`,[record.id])).rows[0],stateBeforeEmptyLogout);
  await expectStatus(await request('logout',{}, {headers:{...browserHeaders,origin:'https://untrusted.lythaus.test'}}),403);
  await expectStatus(await request('logout',{}, {headers:{'x-lythaus-auth-transport':'cookie-v1'}}),403);
  await expectStatus(await request('logout',{}),401);
  for(const cookie of ['__Host-lythaus_refresh=short',`${cookieOf(relogin)}; ${cookieOf(relogin)}`]) {
    await expectStatus(await request('logout',{}, {headers:{...browserHeaders,cookie}}),401);
  }
  await expectStatus(await request('logout',{}, {cookie:cookieOf(relogin)}),200);
  assert.deepEqual(await expectStatus(await request('logout',{}, {headers:browserHeaders}),200),{loggedOut:true,sessionRevocation:'no_browser_session'});
  await expectStatus(await request('refresh',{}, {cookie:cookieOf(relogin)}),401);
  await relayTransactionalEmailOutbox(env);
  const notice=mailbox.find(message=>message.to===email&&message.subject==='Your Lythaus password changed');
  assert.ok(notice);
  assert.ok(!notice.text.includes(newPassword));
  const serializedLogs=JSON.stringify(logs);
  for(const secret of [email,token,resetToken,password,newPassword,session.accessToken]) assert.ok(!serializedLogs.includes(secret),'Operational logs must exclude identity and credentials');
});

test('post-commit queue hints dispatch a fresh proof without cron and recover a failed publish from durable intent', async t => {
  fixtureIp=`2001:db8::${randomBytes(2).toString('hex')}`;
  const email=`synthetic-${uuidv7()}@example.invalid`,password='synthetic immediate dispatch passphrase';
  const hints=[];
  const provider=env.EMAIL;
  t.after(()=>{env.EMAIL=provider;delete env.TRANSACTIONAL_EMAIL_DISPATCH_ENABLED;delete env.TRANSACTIONAL_EMAIL_DISPATCH_QUEUE;});
  env.TRANSACTIONAL_EMAIL_DISPATCH_ENABLED='true';
  env.TRANSACTIONAL_EMAIL_DISPATCH_QUEUE={send:async hint=>{
    assert.equal((await sql('SELECT state FROM system.transactional_email_outbox WHERE id=$1',[hint.outboxId])).rows[0]?.state,'queued','A hint is emitted only after its identity and intent commit');
    hints.push(hint);
  }};
  const input={mode:'register',email,password,turnstileToken:'account_signup'},key=uuidv7();
  await expectStatus(await request('email',input,{headers:{'idempotency-key':key}}),202);
  await expectStatus(await request('email',input,{headers:{'idempotency-key':key}}),202);
  assert.equal(hints.length,1,'An intake replay creates neither a second intent nor hint');
  env.EMAIL={send:async()=>{throw {code:'E_INTERNAL_SERVER_ERROR'};}};
  const deferred=await dispatchTransactionalEmailQueueMessage(env,hints[0]);
  assert.ok(deferred.retryAfterSeconds>0 && deferred.retryAfterSeconds<=40);
  env.EMAIL=provider;
  assert.ok((await dispatchTransactionalEmailQueueMessage(env,hints[0])).retryAfterSeconds>0);
  assert.equal(mailbox.filter(message=>message.to===email).length,0,'A queue retry cannot bypass the stored backoff');
  await sql("UPDATE system.transactional_email_outbox SET next_attempt_at=now()-interval '1 second' WHERE id=$1",[hints[0].outboxId]);
  assert.deepEqual(await dispatchTransactionalEmailQueueMessage(env,hints[0]),{retryAfterSeconds:null});
  assert.deepEqual(await dispatchTransactionalEmailQueueMessage(env,hints[0]),{retryAfterSeconds:null});
  assert.equal(mailbox.filter(message=>message.to===email).length,1);
  const id=(await sql('SELECT user_id FROM system.transactional_email_outbox WHERE id=$1',[hints[0].outboxId])).rows[0].user_id;
  await sql("UPDATE identity.email_verification_tokens SET created_at=created_at-interval '25 hours',expires_at=expires_at-interval '25 hours' WHERE user_id=$1",[id]);
  env.TRANSACTIONAL_EMAIL_DISPATCH_QUEUE={send:async()=>{throw new Error('synthetic queue outage');}};
  await expectStatus(await request('email',{mode:'resend_verification',email,turnstileToken:'verification_resend'}),202);
  assert.equal((await sql("SELECT count(*)::int n FROM system.transactional_email_outbox WHERE user_id=$1 AND state='queued'",[id])).rows[0].n,1,'A failed publish preserves a committed fresh intent');
  await relayTransactionalEmailOutbox(env);
  assert.equal(mailbox.filter(message=>message.to===email).length,2);
});

test('next-day resend and duplicate signup retain identity and create fresh verification proofs', async () => {
  fixtureIp=`2001:db8::${randomBytes(2).toString('hex')}`;
  const email=`synthetic-${uuidv7()}@example.invalid`,password='synthetic pending next day passphrase';
  const signup={mode:'register',email,password,turnstileToken:'account_signup'},key=uuidv7();
  await expectStatus(await request('email',signup,{headers:{'idempotency-key':key}}),202);
  const id=(await sql("SELECT user_id FROM identity.email_credentials WHERE email_lookup_hmac=decode($1,'base64')",[hmacLookup(email,env.PII_HMAC_KEY_V1)])).rows[0].user_id;
  await relayTransactionalEmailOutbox(env);
  const original=mailbox.find(message=>message.to===email);
  assert.ok(original);
  const advancePendingClock=async()=>{
    await sql("UPDATE identity.email_verification_tokens SET created_at=created_at-interval '25 hours',expires_at=expires_at-interval '25 hours' WHERE user_id=$1",[id]);
  };
  await advancePendingClock();
  await sql("UPDATE system.idempotency_keys SET created_at=created_at-interval '25 hours' WHERE key=$1",[key]);
  await expectStatus(await request('email',signup,{headers:{'idempotency-key':key}}),409);
  await expectStatus(await request('email',signup,{headers:{'idempotency-key':uuidv7()}}),202);
  assert.equal((await sql('SELECT count(*)::int n FROM system.transactional_email_outbox WHERE user_id=$1',[id])).rows[0].n,2);
  const resend={mode:'resend_verification',email,turnstileToken:'verification_resend'},resendKey=uuidv7();
  await expectStatus(await request('email',resend,{headers:{'idempotency-key':resendKey}}),202);
  await expectStatus(await request('email',resend,{headers:{'idempotency-key':resendKey}}),202);
  assert.equal((await sql('SELECT count(*)::int n FROM system.transactional_email_outbox WHERE user_id=$1',[id])).rows[0].n,2,'Cooldown and a replay must not issue additional proofs');
  await advancePendingClock();
  await expectStatus(await request('email',resend,{headers:{'idempotency-key':uuidv7()}}),202);
  const outbox=(await sql('SELECT state FROM system.transactional_email_outbox WHERE user_id=$1 ORDER BY created_at',[id])).rows;
  assert.deepEqual(outbox.map(row=>row.state),['provider_accepted','cancelled','queued']);
  await relayTransactionalEmailOutbox(env);
  await relayTransactionalEmailOutbox(env);
  const delivered=mailbox.filter(message=>message.to===email);
  assert.equal(delivered.length,2,'Only a fresh valid intent is sent, once');
  assert.notEqual(tokenOf(delivered[1]),tokenOf(original));
  // A cached pre-invite verification page submits only its emailed token and a password.
  await expectStatus(await request('email/verify',{token:tokenOf(original),password}),400);
  await expectStatus(await request('email/verify',{token:tokenOf(delivered[1]),password}),200);
  await expectStatus(await request('email/verify',{token:tokenOf(delivered[1]),password}),400);
  await expectStatus(await request('email',resend),202);
  await expectStatus(await request('email',signup),202);
  assert.equal((await sql('SELECT count(*)::int n FROM system.transactional_email_outbox WHERE user_id=$1',[id])).rows[0].n,3,'A verified account receives a neutral response without another verification email');
  assert.equal((await sql("SELECT count(*)::int n FROM identity.email_credentials WHERE email_lookup_hmac=decode($1,'base64')",[hmacLookup(email,env.PII_HMAC_KEY_V1)])).rows[0].n,1);
});

test('pending accounts can resend after old queued, processing or failed mail without a permanent dedupe key', async () => {
  for(const state of ['queued','processing','failed']) {
    fixtureIp=`2001:db8::${randomBytes(2).toString('hex')}`;
    const email=`synthetic-${uuidv7()}@example.invalid`,password='synthetic pending stale outbox passphrase';
    await expectStatus(await request('email',{mode:'register',email,password,turnstileToken:'account_signup'}),202);
    const id=(await sql("SELECT user_id FROM identity.email_credentials WHERE email_lookup_hmac=decode($1,'base64')",[hmacLookup(email,env.PII_HMAC_KEY_V1)])).rows[0].user_id;
    await sql("UPDATE identity.email_verification_tokens SET created_at=created_at-interval '25 hours',expires_at=expires_at-interval '25 hours' WHERE user_id=$1",[id]);
    await sql(`UPDATE system.transactional_email_outbox SET state=$2,updated_at=now()-interval '25 hours',
      terminal_at=CASE WHEN $2='failed' THEN now() ELSE NULL END,
      delivery_envelope_ciphertext=CASE WHEN $2='failed' THEN NULL ELSE delivery_envelope_ciphertext END,
      delivery_envelope_encryption_key_version=CASE WHEN $2='failed' THEN NULL ELSE delivery_envelope_encryption_key_version END WHERE user_id=$1`,[id,state]);
    await expectStatus(await request('email',{mode:'resend_verification',email,turnstileToken:'verification_resend'}),202);
    assert.deepEqual((await sql('SELECT state FROM system.transactional_email_outbox WHERE user_id=$1 ORDER BY created_at',[id])).rows.map(row=>row.state),['cancelled','queued']);
    await relayTransactionalEmailOutbox(env);
    await relayTransactionalEmailOutbox(env);
    assert.equal(mailbox.filter(message=>message.to===email).length,1);
  }
});

test('explicit provider failure retries the same intent when due and recovers without a duplicate send', async t => {
  fixtureIp=`2001:db8::${randomBytes(2).toString('hex')}`;
  const email=`synthetic-${uuidv7()}@example.invalid`,password='synthetic provider retry passphrase';
  const provider=env.EMAIL;
  t.after(()=>{env.EMAIL=provider;});
  await expectStatus(await request('email',{mode:'register',email,password,turnstileToken:'account_signup'}),202);
  const id=(await sql("SELECT user_id FROM identity.email_credentials WHERE email_lookup_hmac=decode($1,'base64')",[hmacLookup(email,env.PII_HMAC_KEY_V1)])).rows[0].user_id;
  env.EMAIL={send:async message=>{if(message.to===email)throw {code:'E_INTERNAL_SERVER_ERROR'};return provider.send(message);}};
  await relayTransactionalEmailOutbox(env);
  const failed=(await sql('SELECT id,state,attempt_count,next_attempt_at>now() AS waiting FROM system.transactional_email_outbox WHERE user_id=$1',[id])).rows[0];
  assert.equal(failed.state,'queued');assert.equal(failed.attempt_count,1);assert.equal(failed.waiting,true);
  env.EMAIL=provider;
  await relayTransactionalEmailOutbox(env);
  assert.equal(mailbox.filter(message=>message.to===email).length,0,'Not-yet-due retries cannot send early');
  await sql("UPDATE system.transactional_email_outbox SET next_attempt_at=now()-interval '1 second' WHERE id=$1",[failed.id]);
  await relayTransactionalEmailOutbox(env);
  await relayTransactionalEmailOutbox(env);
  assert.equal(mailbox.filter(message=>message.to===email).length,1);
  assert.deepEqual((await sql('SELECT id,state,attempt_count FROM system.transactional_email_outbox WHERE user_id=$1',[id])).rows,[{id:failed.id,state:'provider_accepted',attempt_count:2}]);
});

test('real handler idempotency, concurrent registration and resend preserve identity and one current challenge', async () => {
  fixtureIp=`2001:db8::${randomBytes(2).toString('hex')}`;
  const email=`synthetic-${uuidv7()}@example.invalid`,password='synthetic pending passphrase';
  const input={mode:'register',email,password,turnstileToken:'account_signup'};
  const key=uuidv7();
  await expectStatus(await request('email',input,{headers:{'idempotency-key':key}}),202);
  await expectStatus(await request('email',{...input,turnstileToken:'fresh-challenge-not-revalidated'},{headers:{'idempotency-key':key}}),202);
  await expectStatus(await request('email',{...input,password:'different synthetic passphrase'},{headers:{'idempotency-key':key}}),409);
  for(const response of await Promise.all([request('email',input),request('email',input)]))await expectStatus(response,202);
  const lookup=hmacLookup(email,env.PII_HMAC_KEY_V1);
  const rows=(await sql("SELECT user_id,password_hash FROM identity.email_credentials WHERE email_lookup_hmac=decode($1,'base64')",[lookup])).rows;
  assert.equal(rows.length,1);
  const id=rows[0].user_id;
  assert.equal((await sql('SELECT count(*)::int AS n FROM system.transactional_email_outbox WHERE contact_email_user_id=$1',[id])).rows[0].n,1);
  await relayTransactionalEmailOutbox(env);
  const first=mailbox.find(message=>message.to===email);
  assert.ok(first);
  await sql("UPDATE identity.email_verification_tokens SET created_at=now()-interval '31 seconds' WHERE user_id=$1",[id]);
  await expectStatus(await request('email',{mode:'resend_verification',email,turnstileToken:'verification_resend'}),202);
  await relayTransactionalEmailOutbox(env);
  const second=mailbox.filter(message=>message.to===email).at(-1);
  assert.notEqual(second.messageId,first.messageId);
  await expectStatus(await request('email/verify',{token:tokenOf(first),email,password}),400);
  await expectStatus(await request('email/verify',{token:tokenOf(second),email,password}),200);
  await expectStatus(await request('email/verify',{token:tokenOf(second),email,password}),400);
  const login=await expectStatus(await request('email',{mode:'login',email,password}),200);
  assert.equal((await expectStatus(await request('userinfo',undefined,{access:login.accessToken}),200)).id,id);
  const persisted=(await sql('SELECT response FROM system.idempotency_keys WHERE key=$1',[key])).rows[0].response;
  assert.deepEqual(Object.keys(persisted).sort(),['requestHash','state']);
  assert.equal(persisted.state,'completed');
  await expectStatus(await request('logout',{refreshToken:login.refreshToken},{access:'expired-or-unusable-access'}),200);
  await expectStatus(await request('refresh',{refreshToken:login.refreshToken}),401);
  await expectStatus(await request('userinfo',undefined,{access:login.accessToken}),401);
});

test('a verification link issued before the invite rollout accepts the original token and password form once', async () => {
  fixtureIp = `2001:db8::${randomBytes(2).toString('hex')}`;
  const userId = uuidv7();
  const email = `synthetic-predeployment-${uuidv7()}@example.invalid`;
  const password = 'synthetic previously issued link passphrase';
  const token = randomBytes(32).toString('base64url');
  const encrypted = await encryptField(email, env.PII_ENCRYPTION_KEY_V1, 'v1');
  await sql("INSERT INTO identity.users(id,status) VALUES($1,'relink_required')", [userId]);
  await sql(`INSERT INTO identity.contact_emails(user_id,email_ciphertext,email_lookup_hmac,encryption_key_version,source_provider,verified_at)
    VALUES ($1,convert_to($2,'utf8'),decode($3,'base64'),'v1','email',now())`,
  [userId, encrypted.ciphertext, hmacLookup(email, env.PII_HMAC_KEY_V1)]);
  await sql(`INSERT INTO identity.email_verification_tokens(id,user_id,token_hash,expires_at)
    VALUES ($1,$2,decode($3,'base64'),now()+interval '30 minutes')`, [uuidv7(), userId, hashAuthToken(token, 'verification')]);

  await expectStatus(await request('email/verify', { token, password }), 200);
  await expectStatus(await request('email/verify', { token, password }), 400);
  assert.equal((await sql('SELECT user_id FROM identity.email_credentials WHERE user_id=$1', [userId])).rows[0].user_id, userId);
});

test('legacy mailbox setup preserves the original user and restricted/unknown intake remains neutral', async () => {
  fixtureIp=`2001:db8::${randomBytes(2).toString('hex')}`;
  const email=`synthetic-${uuidv7()}@example.invalid`,id=uuidv7();
  const encrypted=await encryptField(email,env.PII_ENCRYPTION_KEY_V1,'v1');
  await sql("INSERT INTO identity.users(id,status) VALUES($1,'relink_required')",[id]);
  await sql(`INSERT INTO identity.contact_emails(user_id,email_ciphertext,email_lookup_hmac,encryption_key_version,source_provider,verified_at)
    VALUES($1,convert_to($2,'utf8'),decode($3,'base64'),'v1','email',now())`,[id,encrypted.ciphertext,hmacLookup(email,env.PII_HMAC_KEY_V1)]);
  const neutral=await expectStatus(await request('password/reset/request',{email:`unknown-${uuidv7()}@example.invalid`,turnstileToken:'password_reset_request'}),202);
  assert.equal((await expectStatus(await request('password/reset/request',{email,turnstileToken:'password_reset_request'}),202)).state,neutral.state);
  assert.equal((await sql('SELECT count(*)::int AS n FROM identity.email_credentials WHERE user_id=$1',[id])).rows[0].n,0);
  await relayTransactionalEmailOutbox(env);
  const mail=mailbox.find(message=>message.to===email);
  assert.ok(mail.subject.includes('Verify'));
  const password='synthetic recovered passphrase';
  await expectStatus(await request('email/verify',{token:tokenOf(mail),password}),200);
  const login=await expectStatus(await request('email',{mode:'login',email,password}),200);
  assert.equal((await expectStatus(await request('userinfo',undefined,{access:login.accessToken}),200)).id,id);
  for(const olderPassword of ['olderpass12!','olderpass123!','olderpass1234!']) {
    await sql('UPDATE identity.email_credentials SET password_hash=$2::jsonb WHERE user_id=$1',[id,JSON.stringify(hashPassword(olderPassword,env.AUTH_PASSWORD_PEPPER_V1))]);
    await expectStatus(await request('email',{mode:'login',email,password:olderPassword}),200);
  }
  await sql("UPDATE identity.users SET status='suspended' WHERE id=$1",[id]);
  await expectStatus(await request('email',{mode:'login',email,password:'olderpass1234!'}),401);
  const before=mailbox.length;
  assert.equal((await expectStatus(await request('password/reset/request',{email,turnstileToken:'password_reset_request'}),202)).state,neutral.state);
  await relayTransactionalEmailOutbox(env);
  assert.equal(mailbox.length,before);
  assert.equal((await sql('SELECT status FROM identity.users WHERE id=$1',[id])).rows[0].status,'suspended');
});

test('corrupt account delivery data remains neutral and persists a failed intake without partial issuance',async()=>{
  fixtureIp=`2001:db8::${randomBytes(2).toString('hex')}`;
  const email=`synthetic-${uuidv7()}@example.invalid`,id=uuidv7();
  await sql("INSERT INTO identity.users(id,status) VALUES($1,'relink_required')",[id]);
  await sql(`INSERT INTO identity.contact_emails(user_id,email_ciphertext,email_lookup_hmac,encryption_key_version,source_provider,verified_at)
    VALUES($1,convert_to('invalid-encrypted-fixture','utf8'),decode($2,'base64'),'v1','email',now())`,[id,hmacLookup(email,env.PII_HMAC_KEY_V1)]);
  const correlation=uuidv7();
  const failed=await expectStatus(await request('password/reset/request',{email,turnstileToken:'password_reset_request'},{headers:{'x-correlation-id':correlation}}),202);
  assert.equal(failed.state,(await expectStatus(await request('password/reset/request',{email:`unknown-${uuidv7()}@example.invalid`,turnstileToken:'password_reset_request'}),202)).state);
  assert.notEqual(failed.correlationId,correlation);
  assert.equal((await sql("SELECT reason_code FROM system.audit_events WHERE correlation_id=$1 AND action='auth.recovery.intake'",[failed.correlationId])).rows[0].reason_code,'failed');
  assert.equal((await sql('SELECT count(*)::int n FROM identity.email_verification_tokens WHERE user_id=$1',[id])).rows[0].n,0);
  assert.equal((await sql('SELECT count(*)::int n FROM system.transactional_email_outbox WHERE contact_email_user_id=$1',[id])).rows[0].n,0);
});

test('real handler diagnoses each support blocker while keeping public intake neutral and issuing nothing',async t=>{
  for(const [condition,reason] of [
    ['protected','protected_administrative_identity'],
    ['revoked_admin','protected_administrative_identity'],
    ['missing_contact','missing_contact_data'],
    ['unsupported_key','unsupported_contact_key_version'],
    ['credential_conflict','credential_contact_mismatch'],
    ['untrusted_legacy','missing_trusted_legacy_linkage'],
    ['decrypted_mismatch','decrypted_address_lookup_mismatch'],
    ['restricted',undefined],
    ['conflicting_owners',undefined],
  ]) await t.test(condition,async()=>{
    fixtureIp=`2001:db8::${randomBytes(2).toString('hex')}`;
    const email=`synthetic-${uuidv7()}@example.invalid`,id=uuidv7();
    const status=condition==='restricted'?'suspended':'relink_required';
    await sql('INSERT INTO identity.users(id,status) VALUES($1,$2)',[id,status]);
    const encrypted=await encryptField(condition==='decrypted_mismatch'?`different-${uuidv7()}@example.invalid`:email,env.PII_ENCRYPTION_KEY_V1,'v1');
    const lookup=hmacLookup(email,env.PII_HMAC_KEY_V1);
    if(condition!=='missing_contact') await sql(`INSERT INTO identity.contact_emails(user_id,email_ciphertext,email_lookup_hmac,encryption_key_version,source_provider,verified_at)
      VALUES($1,convert_to($2,'utf8'),decode($3,'base64'),$4,'email',$5)`,
      [id,encrypted.ciphertext,lookup,condition==='unsupported_key'?'v2':'v1',condition==='untrusted_legacy'?null:new Date()]);
    if(['missing_contact','credential_conflict','conflicting_owners'].includes(condition)) {
      const credentialOwner=condition==='conflicting_owners'?uuidv7():id;
      if(credentialOwner!==id) await sql("INSERT INTO identity.users(id,status) VALUES($1,'active')",[credentialOwner]);
      await sql(`INSERT INTO identity.email_credentials(user_id,email_ciphertext,email_lookup_hmac,encryption_key_version,hmac_key_version,password_hash)
        VALUES($1,convert_to($2,'utf8'),decode($3,'base64'),'v1','v1','{}'::jsonb)`,
        [credentialOwner,encrypted.ciphertext,condition==='credential_conflict'?hmacLookup(`other-${uuidv7()}@example.invalid`,env.PII_HMAC_KEY_V1):lookup]);
    }
    if(['protected','revoked_admin'].includes(condition)) await sql(`INSERT INTO identity.admin_memberships(user_id,access_subject_hmac,role,active,revoked_at)
      VALUES($1,decode($2,'base64'),'administrator',$3,$4)`,[id,randomBytes(32).toString('base64'),condition==='protected',condition==='revoked_admin'?new Date():null]);
    const before=(await sql(`SELECT u.status,u.token_version,c.password_hash,c.verified_at,e.verified_at AS contact_verified_at
      FROM identity.users u LEFT JOIN identity.email_credentials c ON c.user_id=u.id LEFT JOIN identity.contact_emails e ON e.user_id=u.id WHERE u.id=$1`,[id])).rows[0];
    const response=await request('password/reset/request',{email,turnstileToken:'password_reset_request'});
    const body=await expectStatus(response,202);
    assert.deepEqual(Object.keys(body).sort(),['correlationId','state']);
    assert.equal(body.state,'reset_if_eligible');
    assert.equal(response.headers.get('x-correlation-id'),body.correlationId);
    assert.equal((await sql("SELECT reason_code FROM system.audit_events WHERE correlation_id=$1 AND action='auth.recovery.intake'",[body.correlationId])).rows[0].reason_code,reason?`support_required:${reason}`:'suppressed');
    const issued=(await sql(`SELECT
      (SELECT count(*)::int FROM identity.email_verification_tokens WHERE user_id=$1) AS verification,
      (SELECT count(*)::int FROM identity.password_reset_tokens WHERE user_id=$1) AS reset,
      (SELECT count(*)::int FROM system.transactional_email_outbox WHERE correlation_id=$2) AS messages`,[id,body.correlationId])).rows[0];
    assert.deepEqual(issued,{verification:0,reset:0,messages:0});
    assert.deepEqual((await sql(`SELECT u.status,u.token_version,c.password_hash,c.verified_at,e.verified_at AS contact_verified_at
      FROM identity.users u LEFT JOIN identity.email_credentials c ON c.user_id=u.id LEFT JOIN identity.contact_emails e ON e.user_id=u.id WHERE u.id=$1`,[id])).rows[0],before);
    if(['protected','revoked_admin'].includes(condition)) assert.equal((await sql('SELECT count(*)::int n FROM identity.admin_memberships WHERE user_id=$1',[id])).rows[0].n,1);
  });
});

test('real coordinator + restricted PostgreSQL roles: offline synthetic contract round-trip cannot certify live acceptance', async t => {
  assert.ok(['','?sslmode=disable'].includes(target.search));
  assert.match(target.pathname,/^\/(?:postgres|lythaus_auth_test[a-zA-Z0-9_]*)$/);
  expectedDelta(packet,'lythaus_auth_acceptance');
  await sql(`BEGIN;
    CREATE ROLE lythaus_auth_acceptance NOLOGIN NOINHERIT;
    CREATE ROLE ${acceptanceLogin} LOGIN NOINHERIT PASSWORD '${acceptancePassword}';
    GRANT CONNECT ON DATABASE ${target.pathname.slice(1)} TO ${acceptanceLogin};
    GRANT lythaus_auth_acceptance TO ${acceptanceLogin} WITH INHERIT TRUE, SET FALSE, ADMIN FALSE;
    ${packet.statements.join('\n')}
    COMMIT;`);
  t.after(async () => {
    await sql(`BEGIN;
      DROP VIEW system.acceptance_audit, system.acceptance_accounts, system.acceptance_mail_discrepancies,
        system.acceptance_resets, system.acceptance_verifications, system.acceptance_mail_observations;
      DROP OWNED BY ${acceptanceLogin}, lythaus_auth_acceptance RESTRICT;
      DROP ROLE ${acceptanceLogin}, lythaus_auth_acceptance;
      COMMIT;`);
  });
  await withClient(async client => {
    for (const statement of [
      'SELECT provider_message_id FROM system.transactional_email_outbox LIMIT 0',
      'SELECT token_hash FROM identity.email_verification_tokens LIMIT 0',
      'SELECT token_hash FROM identity.password_reset_tokens LIMIT 0',
      'SELECT * FROM identity.admin_memberships LIMIT 0',
      'SELECT * FROM system.audit_events LIMIT 0',
      'SET ROLE lythaus_auth_acceptance',
    ]) await assert.rejects(client.query(statement), {code:'42501'});
  },'lythaus_auth_acceptance');
  const previousFetch=globalThis.fetch;
  const releaseSha='e'.repeat(40),version=uuidv7();
  const publicEnv={...env,WORKER_VERSION:{id:version,tag:releaseSha},DATABASE_READINESS_TOKEN:randomBytes(32).toString('hex')};
  const coordinatorEnv={WORKER_VERSION:{id:uuidv7(),tag:releaseSha},DB_ADMIN_FRESH:{role:'lythaus_auth_acceptance'},
    AUTH_ACCEPTANCE_STATE_ENCRYPTION_KEY_V1:randomBytes(32).toString('base64'),DATABASE_READINESS_TOKEN:publicEnv.DATABASE_READINESS_TOKEN,
    AUTH_ACCEPTANCE_EMAIL_BASE:`fixture-${uuidv7()}@example.invalid`,AUTH_ACCEPTANCE_PUBLIC_API_URL:'https://api.lythaus.test',
    AUTH_ACCEPTANCE_SECONDARY_EMAIL_BASE:`fixture-${uuidv7()}@second.invalid`,
    AUTH_ACCEPTANCE_ROUTE_BASE_URL:'https://admin.lythaus.co'};
  const providerEnv={CLOUDFLARE_ACCOUNT_ID:'e5b7ae46e04698f507b7e4b3d4ef1af0',CLOUDFLARE_API_TOKEN:'synthetic-local-only'};
  publicEnv.AUTH_ACCEPTANCE_EMAIL_LINK_BASE_URL='https://admin.lythaus.co/api/admin/production-auth-acceptance/email';
  let events=['message.delivered','message.deferred','message.bounced','message.failed','message.rejected','message.complained'];
  const base='https://admin.lythaus.co/api/admin/production-auth-acceptance';
  globalThis.fetch=async(url,init)=>{
    if(String(url).startsWith('https://cloudflare-dns.com/dns-query'))return Response.json({Status:0,Answer:[{type:15,data:`10 ${String(url).includes('second.invalid')?'fixture.mail.protection.outlook.com':'smtp.google.com'}.`}]});
    if(String(url).startsWith('https://api.lythaus.test/')) {
      assert.equal(new Headers(init.headers).get('Cloudflare-Workers-Version-Overrides'),`lythaus-public-api-development="${version}"`);
      const headers=new Headers(init.headers);headers.set('cf-connecting-ip',fixtureIp);
      return worker.fetch(new Request(url,{...init,headers}),publicEnv);
    }
    if(String(url).includes('/accounts/'+providerEnv.CLOUDFLARE_ACCOUNT_ID+'/queues'))return Response.json({success:true,result:[{queue_name:'lythaus-email-lifecycle-dev',queue_id:'synthetic-queue'}]});
    if(String(url).includes('/accounts/'+providerEnv.CLOUDFLARE_ACCOUNT_ID+'/event_subscriptions'))return Response.json({success:true,result:[{destination:{queue_id:'synthetic-queue'},source:{type:'email.sending',domain:'mail.lythaus.co'},enabled:true,events}]});
    return previousFetch(url,init);
  };
  const call=(path,body,{service=false,method}={})=>coordinator.fetch(new Request(`${base}${path}`,{
    method:method??(body===undefined?'GET':'POST'),headers:{'content-type':'application/json',...(service?{'x-lythaus-readiness-token':publicEnv.DATABASE_READINESS_TOKEN}:{'cf-access-jwt-assertion':'local-synthetic-human'})},
    ...(body===undefined?{}:{body:JSON.stringify(body)})}),coordinatorEnv);
  const checked=async(response,status)=>{const body=await response.json();assert.equal(response.status,status,`${body.error?.code??'coordinator response'}; database codes ${JSON.stringify(databaseErrors)}`);return body;};
  try {
    const anonymousObservation=await worker.fetch(new Request('https://api.lythaus.test/internal/production-auth-acceptance/challenge-observation',{
      method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({purpose:'verification',token:'a'.repeat(64)}),
    }),publicEnv);
    await expectStatus(anonymousObservation,401);
    const staged=new Date(Date.now()-1000).toISOString();
    const workers={
      public:'lythaus-public-api-development',admin:'lythaus-admin-api-new-core-test',
      jobs:'lythaus-jobs-development',coordinator:'lythaus-auth-acceptance-coordinator-development',
    };
    const candidateDependencies=Object.fromEntries(Object.entries(workers).map(([component,workerName])=>[component,{
      workerName,
      versionId:component==='public'?version:component==='coordinator'?coordinatorEnv.WORKER_VERSION.id:uuidv7(),
      sourceSha:releaseSha,status:'NEW_CANDIDATE',provenance:'BUILT_FROM_RELEASE_SHA',
    }]));
    const rollbackSnapshot={schemaVersion:'lythaus-acceptance-rollback-v1',workers:Object.fromEntries(Object.keys(candidateDependencies).map(component=>[component,{versions:[{versionId:uuidv7(),percentage:100}]}])),
      routes:{adminApi:{id:'local-route',pattern:'admin-api.lythaus.co/*',script:workers.admin},coordinator:null}};
    const input={releaseSha,candidateWorker:'lythaus-public-api-development',candidateVersion:version,candidateUploadedAt:staged,candidateStagedAt:staged,candidateDependencies,rollbackSnapshot};
    const invalidChanges=[
      value=>{value.releaseSha='invalid';},value=>{value.candidateWorker='unrelated';},value=>{value.candidateVersion='invalid';},
      value=>{value.candidateUploadedAt='invalid';},value=>{value.candidateStagedAt='invalid';},
      value=>{value.candidateStagedAt=new Date(Date.now()+60000).toISOString();},value=>{value.candidateUploadedAt=new Date().toISOString();},
      value=>{value.candidateDependencies=null;},value=>{value.candidateDependencies={};},value=>{value.candidateDependencies.public=null;},
      value=>{value.candidateDependencies.public.workerName='unrelated';},value=>{value.candidateDependencies.public.versionId='invalid';},
      value=>{value.candidateDependencies.admin.workerName='lythaus-admin-api-development';},
      value=>{value.candidateDependencies.public.sourceSha='invalid';},value=>{value.candidateDependencies.public.status='invalid';},
      value=>{value.candidateDependencies.public.provenance='invalid';},value=>{value.candidateDependencies.public.provenance='REUSED_KNOWN_GOOD_PRODUCTION_VERSION';},
      value=>{value.candidateDependencies.public.status='REUSED_PRODUCTION';},value=>{value.candidateDependencies.public.sourceSha='a'.repeat(40);},
      value=>{value.candidateDependencies.admin.sourceSha='a'.repeat(40);},value=>{value.candidateDependencies.public.versionId=uuidv7();},
      value=>{value.candidateDependencies.coordinator.versionId=uuidv7();},value=>{delete value.rollbackSnapshot;},
      value=>{value.rollbackSnapshot=null;},value=>{value.rollbackSnapshot.extra=true;},value=>{value.rollbackSnapshot.schemaVersion='invalid';},
      value=>{value.rollbackSnapshot.workers=null;},value=>{value.rollbackSnapshot.workers={};},value=>{value.rollbackSnapshot.workers.public=null;},
      value=>{value.rollbackSnapshot.workers.public.versions=[];},value=>{value.rollbackSnapshot.workers.public.versions=[null];},
      value=>{value.rollbackSnapshot.workers.public.versions[0].extra=true;},value=>{value.rollbackSnapshot.workers.public.versions[0].versionId='invalid';},
      value=>{value.rollbackSnapshot.workers.public.versions.push({...value.rollbackSnapshot.workers.public.versions[0]});},
      ...[0,-1,101,'100',99].map(percentage=>value=>{value.rollbackSnapshot.workers.public.versions[0].percentage=percentage;}),
      value=>{value.rollbackSnapshot.routes=null;},value=>{value.rollbackSnapshot.routes={};},value=>{value.rollbackSnapshot.routes.adminApi=[];},
      value=>{value.rollbackSnapshot.routes.adminApi.extra=true;},value=>{value.rollbackSnapshot.routes.adminApi.id='';},
      value=>{value.rollbackSnapshot.routes.adminApi.pattern='';},value=>{value.rollbackSnapshot.routes.adminApi.script='invalid script';},
    ];
    for(const change of invalidChanges){const invalid=structuredClone(input);change(invalid);const response=await call('/runs',invalid,{service:true});assert.ok(response.status>=400);assert.ok((await response.json()).error.code);}
    for(const payload of ['null','[]','{','x'.repeat(20001)]) {
      const response=await coordinator.fetch(new Request(`${base}/runs`,{method:'POST',headers:{'content-type':'application/json','x-lythaus-readiness-token':publicEnv.DATABASE_READINESS_TOKEN},body:payload}),coordinatorEnv);
      await checked(response,400);
    }
    await checked(await coordinator.fetch(new Request(`${base}/runs`,{method:'POST',headers:{'x-lythaus-readiness-token':publicEnv.DATABASE_READINESS_TOKEN},body:'{}'}),coordinatorEnv),400);
    await checked(await coordinator.fetch(new Request(`${base}/runs`,{method:'POST',headers:{'content-type':'application/json'},body:'{}'}),coordinatorEnv),401);
    assert.equal((await coordinator.fetch(new Request(`${base}/email`),coordinatorEnv)).status,200);
    await checked(await call('/not-found'),404);
    await checked(await call('/turnstile',undefined,{service:true}),400);
    coordinatorEnv.AUTH_ACCEPTANCE_TURNSTILE_SITE_KEY='synthetic-local-site-key';
    await checked(await call('/turnstile',undefined,{service:true}),200);
    const run=await checked(await call('/runs',input,{service:true}),201);
    const prefix=`/runs/${run.acceptanceRunId}`;
    await checked(await call(prefix,undefined,{service:true}),200);
    await checked(await call(`/runs/${uuidv7()}`,undefined,{service:true}),404);
    const observerUrl=`${base}/observer?releaseSha=${releaseSha}&candidateWorker=lythaus-public-api-development&candidateVersion=${version}`;
    const observerRequest=()=>new Request(observerUrl,{headers:{'x-lythaus-readiness-token':publicEnv.DATABASE_READINESS_TOKEN,'x-lythaus-acceptance-run-id':run.acceptanceRunId}});
    assert.equal((await checked(await coordinator.fetch(observerRequest(),coordinatorEnv),428)).status,'HUMAN_ACCEPTANCE_REQUIRED');
    const mismatch=new Request(observerUrl.replace(releaseSha,'a'.repeat(40)),observerRequest());
    await checked(await coordinator.fetch(mismatch,coordinatorEnv),400);
    const password='synthetic keeper first passphrase',changed='synthetic keeper changed passphrase';
    await checked(await call(`${prefix}/session-proof`,{oldPassword:password,newPassword:changed}),400);
    for(const path of ['register','resend','reset'])await checked(await call(`${prefix}/${path}`,{password}),400);
    const originalVersion=publicEnv.WORKER_VERSION;
    publicEnv.WORKER_VERSION={...originalVersion,id:uuidv7()};
    await checked(await call(`${prefix}/register`,{password,turnstileToken:'account_signup'}),502);
    publicEnv.WORKER_VERSION=originalVersion;
    await checked(await call(`${prefix}/register`,{password,turnstileToken:'account_signup'},{service:true}),401);
    await checked(await call(`${prefix}/register`,{password,turnstileToken:'account_signup'}),202);
    const deliver=async(purpose)=>{
      const start=mailbox.length;
      await relayTransactionalEmailOutbox(publicEnv);
      const message=mailbox.slice(start).find(item=>item.to.includes(run.acceptanceRunId.replace(/-/g,''))&&(purpose==='password_reset'?item.subject.includes('Reset'):item.subject.includes('Verify')));
      assert.ok(message,'Synthetic local provider captured the coordinator message');
      const url=new URL(message.text.match(/https:\/\/\S+/)[0]);
      assert.equal(url.hostname,'admin.lythaus.co');assert.equal(url.search,'');
      const parameters=new URLSearchParams(url.hash.slice(1));
      assert.match(parameters.get('context'),/^[a-f0-9]{64}$/);
      assert.ok(!message.text.includes(version));assert.ok(!message.text.includes(releaseSha));
      await withClient(client=>applyTransactionalEmailLifecycle(client,{eventType:'message.delivered',messageId:message.messageId}), 'lythaus_jobs');
      return parameters;
    };
    const complete=async(parameters,newPassword)=>{
      const form=new FormData();for(const [key,value]of parameters)form.set(key,value);
      form.set('password',newPassword);form.set('passwordConfirmation',newPassword);
      const response=await coordinator.fetch(new Request(`${base}/email/complete`,{method:'POST',headers:{origin:'https://admin.lythaus.co','cf-access-jwt-assertion':'local-synthetic-human'},body:form}),coordinatorEnv);
      if(response.status!==200)assert.fail(`Completion failed: ${response.status} ${(await response.json()).error?.code}`);
    };
    const completeExpired=async(parameters)=>{
      const form=new FormData();for(const [key,value]of parameters)form.set(key,value);
      const response=await coordinator.fetch(new Request(`${base}/email/complete`,{method:'POST',headers:{origin:'https://admin.lythaus.co','cf-access-jwt-assertion':'local-synthetic-human'},body:form}),coordinatorEnv);
      if(response.status!==200)assert.fail(`Expired-link completion failed: ${response.status} ${(await response.json()).error?.code}`);
      assert.match(await response.text(),/Expired verification link rejected/u);
    };
    const first=await deliver('verification');await complete(first,password);
    await checked(await call(`${prefix}/initial-session`,{password}),200);
    const expiredFixture=await checked(await call(`${prefix}/resend`,{turnstileToken:'verification_resend'}),202);
    assert.equal(expiredFixture.state,'expired_verification_fixture_ready');
    const expiredLink=await deliver('verification');await completeExpired(expiredLink);
    const fixture=(await sql('SELECT resend_fixture_user_id FROM system.production_auth_acceptance_runs WHERE id=$1',[run.acceptanceRunId])).rows[0].resend_fixture_user_id;
    assert.equal((await sql('SELECT count(*)::integer n FROM identity.email_credentials WHERE user_id=$1',[fixture])).rows[0].n,0);
    assert.equal((await checked(await call(`${prefix}/resend`,{turnstileToken:'verification_resend'}),202)).state,'resend_verification_email_requested');
    const beforeCooldown=(await sql("SELECT count(*)::integer n FROM system.transactional_email_outbox WHERE acceptance_run_id=$1 AND purpose='verification'",[run.acceptanceRunId])).rows[0].n;
    const cooldown=await checked(await call(`${prefix}/resend`,{turnstileToken:'verification_resend'}),202);
    assert.equal(cooldown.state,'resend_fixture_cooldown');assert.ok(cooldown.retryAfterSeconds>0);
    const afterCooldown=(await sql("SELECT count(*)::integer n FROM system.transactional_email_outbox WHERE acceptance_run_id=$1 AND purpose='verification'",[run.acceptanceRunId])).rows[0].n;
    assert.equal(afterCooldown,beforeCooldown,'Immediate cooldown request creates no email intent');
    await deliver('verification');
    await new Promise(resolve=>setTimeout(resolve,(cooldown.retryAfterSeconds+1)*1000));
    assert.equal((await checked(await call(`${prefix}/resend`,{turnstileToken:'verification_resend'}),202)).state,'resend_verification_email_requested');
    await complete(await deliver('verification'),password);
    assert.equal((await sql('SELECT u.status,c.verified_at FROM identity.users u JOIN identity.email_credentials c ON c.user_id=u.id WHERE u.id=$1',[fixture])).rows[0].status,'active');
    await checked(await call(`${prefix}/reset`,{turnstileToken:'password_reset_request'}),202);
    await complete(await deliver('password_reset'),changed);
    await checked(await call(`${prefix}/session-proof`,{oldPassword:password,secondaryPassword:password,newPassword:changed}),200);
    const pending=await checked(await coordinator.fetch(observerRequest(),coordinatorEnv),200);
    assert.equal(pending.status,'PROVIDER_CHECK_REQUIRED');
    assert.equal(pending.lifecycleSubscription,undefined);
    const expectedCandidate={workerName:'lythaus-public-api-development',workerVersionId:version,sourceReleaseSha:releaseSha,uploadedAt:staged,stagedAt:staged,candidateDependencies};
    const offlineEvidence=await observeProviderForRun(pending,releaseSha,run.acceptanceRunId,providerEnv,expectedCandidate);
    assert.equal(offlineEvidence.status,'PASSED');
    assert.equal(offlineEvidence.source,'runtime_observation');
    const parsedOfflineEvidence=parseRealEmailAcceptanceEvidence(offlineEvidence,releaseSha,expectedCandidate);
    assert.equal(parsedOfflineEvidence.status,'PASSED');
    // This parser round-trip uses synthetic mailbox/provider evidence. It checks
    // schema compatibility only and is never written to a live acceptance artifact.
    events=events.filter(event=>event!=='message.complained');
    const syntheticEvidence=await checked(await coordinator.fetch(observerRequest(),coordinatorEnv),200);
    await assert.rejects(observeProviderForRun(syntheticEvidence,releaseSha,run.acceptanceRunId,providerEnv,expectedCandidate),
      {message:'cloudflare_lifecycle_subscription_drift'});
    await checked(await call(prefix),200);
    const serialized=JSON.stringify({offlineEvidence,syntheticEvidence});
    for(const secret of [password,changed,first.get('context'),first.get('token'),expiredLink.get('context'),expiredLink.get('token'),coordinatorEnv.AUTH_ACCEPTANCE_EMAIL_BASE])assert.ok(!serialized.includes(secret));
    const rateLimitSubjectHash=createHash('sha256').update(`auth:/api/auth/email:${fixtureIp}`).digest('hex');
    const emailWindows=(await sql("SELECT request_count FROM system.rate_limit_windows WHERE scope='auth:/api/auth/email' AND subject_hash=$1",[rateLimitSubjectHash])).rows;
    assert.ok(emailWindows.length>0,'Candidate email calls must hit their isolated test address');
    assert.ok(emailWindows.every(row=>Number(row.request_count)<=10),'Acceptance flow must fit the configured ten requests per minute');
    await sql("UPDATE system.production_auth_acceptance_runs SET created_at=now()-interval '2 hours',expires_at=now()-interval '1 hour' WHERE id=$1",[run.acceptanceRunId]);
    await checked(await coordinator.fetch(observerRequest(),coordinatorEnv),410);
    await checked(await call(`${prefix}/initial-session`,{password:changed}),410);
    await sql("UPDATE system.production_auth_acceptance_runs SET status='in_progress' WHERE id=$1",[run.acceptanceRunId]);
    assert.equal((await checked(await call(prefix),200)).status,'expired');
  } finally {globalThis.fetch=previousFetch;}
});
