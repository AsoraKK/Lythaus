import type { EnvBindings } from '@lythaus/cloudflare-env';
import { MEMBER_INVITE_TEMPLATE, MEMBER_MAIL_SQL } from '../../../packages/db/src/member-mail.ts';
import { enqueueTransactionalEmailIntent, query, transaction, type DatabaseClient, type HyperdriveBinding } from '@lythaus/db';
import { encryptField, hashAuthToken, hashPassword, hmacLookup, randomToken, uuidv7 } from '@lythaus/security';
import { invitationId, type InvitationAuthority, type InvitationRequest } from '../../../packages/contracts/src/invitation-codes.ts';
import { claimRegistrationAddress, findRecoveryUser, lockRecoveryAccount, recoveryPlan, type RecoveryAccount } from './auth-recovery-policy.ts';
import { normalizeEmailAddress, requireAuthSecrets } from './auth-runtime-policy.ts';
import { publishCommittedEmailDispatch } from './auth-email-dispatch-queue.ts';

type Env = EnvBindings & { DB_APP_FRESH: HyperdriveBinding };
const pending = (account: RecoveryAccount | undefined, lookup: string) =>
  account?.status === 'relink_required' && !account.contact_verified && !account.credential_verified
  && account.credential_lookup === lookup && account.contact_lookup === lookup && recoveryPlan(account) === 'credential_setup';

// The outbox and the one-use challenge are written in one transaction. The
// correlation ID for this template is the waitlist UUID, never an address.
// The request correlation ID is retained separately on the audit event.
const stateProjection = `SELECT DISTINCT ON (o.correlation_id) o.correlation_id AS id, o.user_id,
  CASE WHEN t.consumed_at IS NOT NULL THEN 'converted'
       WHEN o.state IN ('bounced','complained','rejected') THEN o.state
       WHEN t.superseded_at IS NOT NULL OR t.expires_at <= clock_timestamp() THEN 'expired'
       WHEN o.state IN ('failed','cancelled') THEN 'delivery_attention'
       ELSE o.state END AS state
  FROM system.transactional_email_outbox o
  JOIN identity.email_verification_tokens t ON t.id=o.challenge_id AND t.user_id=o.user_id
 WHERE o.purpose='invite' AND o.template_version='${MEMBER_INVITE_TEMPLATE}' AND o.correlation_id=ANY($1::text[])
 ORDER BY o.correlation_id, o.created_at DESC, o.id DESC`;

export async function invitationStates(env: Env, ids: string[]): Promise<Record<string, string>> {
  if (!Array.isArray(ids) || ids.length > 100 || !ids.every(id => invitationId.test(id))) throw new Error('invalid_waitlist_id');
  if (!ids.length) return {};
  const result = await query<{ id: string; state: string }>(env.DB_APP_FRESH, stateProjection, [ids]);
  return Object.fromEntries(result.rows.map(row => [row.id, row.state]));
}

async function requireInvitationAdmin(client: DatabaseClient, actorId: string) {
  const admin = await client.query(`SELECT a.user_id FROM identity.admin_memberships a JOIN identity.users u ON u.id=a.user_id
    WHERE a.user_id=$1 AND a.active AND a.revoked_at IS NULL AND a.role='administrator'
      AND u.status IN ('active','locked') AND u.deleted_at IS NULL`, [actorId]);
  if (admin.rowCount !== 1) throw new Error('admin_role_required');
}

export async function addOwnerWaitlistContact(env: Env, input: Pick<InvitationRequest, 'actorId' | 'email' | 'correlationId'>) {
  const { actorId, correlationId } = input;
  if (!invitationId.test(actorId)) throw new Error('admin_role_required');
  const email = normalizeEmailAddress(input.email);
  if (/[\p{Cc},;<>]/u.test(email)) throw new Error('invalid_email');
  const { encryptionKey, hmacKey } = requireAuthSecrets(env);
  const lookup = hmacLookup(email, hmacKey);
  const id = uuidv7();
  const encrypted = await encryptField(email, encryptionKey, 'v1');
  return transaction(env.DB_APP_FRESH, async client => {
    await requireInvitationAdmin(client, actorId);
    if (!await claimRegistrationAddress(client, lookup)) throw new Error('user_email_exists');
    const created = await client.query(`INSERT INTO marketing.waitlist_signups
      (id, email_lookup_hmac, email_ciphertext, encryption_key_version, status, source, consent_version)
      VALUES($1,decode($2,'base64'),convert_to($3,'utf8'),'v1','waiting','owner','owner-invitation-v1')
      ON CONFLICT DO NOTHING`, [id, lookup, encrypted.ciphertext]);
    if (created.rowCount !== 1) throw new Error('waitlist_duplicate');
    await client.query(`INSERT INTO system.audit_events(id,action,reason_code,correlation_id,metadata)
      VALUES($1,'marketing.waitlist_created','OWNER_WAITLIST_ADD',$2,$3::jsonb)`,
    [uuidv7(), correlationId, JSON.stringify({ actorId, waitlistId: id, source: 'owner' })]);
    return { id };
  });
}

export async function issueInvitation(env: Env, input: InvitationRequest) {
  const { waitlistId: id, actorId, reasonCode, idempotencyKey } = input;
  if (!invitationId.test(id) || !invitationId.test(actorId) || !/^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/.test(idempotencyKey)
    || !/^[A-Z0-9_]{3,64}$/.test(reasonCode)) throw new Error('invalid_request');
  const secrets = requireAuthSecrets(env);
  const mailKey = env.TRANSACTIONAL_EMAIL_ENCRYPTION_KEY_V1;
  if (!mailKey || env.TRANSACTIONAL_EMAIL_DISPATCH_ENABLED !== 'true') throw new Error('auth_email_dispatch_unavailable');
  const email = normalizeEmailAddress(input.email);
  const lookup = hmacLookup(email, secrets.hmacKey);
  const outboxId = await transaction(env.DB_APP_FRESH, async client => {
    await requireInvitationAdmin(client, actorId);
    const claimed = await client.query(`INSERT INTO system.idempotency_keys(scope,key,actor_id,response)
      VALUES($1,$2,$3,'{"deliveryState":"queued"}'::jsonb) ON CONFLICT DO NOTHING`,
    [`admin.waitlist.invite:${id}:${actorId}`, idempotencyKey, actorId]);
    if (!claimed.rowCount) return undefined;
    const first = await claimRegistrationAddress(client, lookup);
    const userId = first ? uuidv7() : await findRecoveryUser(client, lookup);
    if (!userId) throw new Error('user_email_exists');
    if (first) {
      const encrypted = await encryptField(email, secrets.encryptionKey, 'v1');
      const unusable = hashPassword(randomToken(32), secrets.pepper, {
        pepperVersion: 'v1', fallbackToScrypt: env.PASSWORD_HASH_ALLOW_SCRYPT_FALLBACK === 'true',
      });
      await client.query("INSERT INTO identity.users(id,status) VALUES($1,'relink_required')", [userId]);
      await client.query(`INSERT INTO identity.contact_emails(user_id,email_ciphertext,email_lookup_hmac,encryption_key_version,source_provider)
        VALUES($1,convert_to($2,'utf8'),decode($3,'base64'),'v1','email')`, [userId, encrypted.ciphertext, lookup]);
      await client.query(`INSERT INTO identity.email_credentials(user_id,email_ciphertext,email_lookup_hmac,encryption_key_version,hmac_key_version,password_hash)
        VALUES($1,convert_to($2,'utf8'),decode($3,'base64'),'v1','v1',$4::jsonb)`,
      [userId, encrypted.ciphertext, lookup, JSON.stringify(unusable)]);
    } else {
      const account = await lockRecoveryAccount(client, userId);
      if (!pending(account, lookup)) throw new Error('user_email_exists');
      const previous = (await client.query<{ user_id: string; state: string }>(stateProjection, [[id]])).rows[0];
      if (previous?.user_id !== userId || !['expired','delivery_attention','rejected','bounced'].includes(previous.state)) {
        throw new Error('waitlist_invite_not_eligible');
      }
      await client.query(`UPDATE identity.email_verification_tokens SET superseded_at=now()
        WHERE user_id=$1 AND consumed_at IS NULL AND superseded_at IS NULL`, [userId]);
      await client.query(`UPDATE system.transactional_email_outbox SET state='cancelled',terminal_at=now(),updated_at=now(),
        delivery_envelope_ciphertext=NULL,delivery_envelope_encryption_key_version=NULL
        WHERE user_id=$1 AND purpose='invite' AND state IN ('queued','processing','failed') AND ${MEMBER_MAIL_SQL}`, [userId]);
    }
    const token = randomToken(32);
    const challengeId = uuidv7();
    const deliveryId = uuidv7();
    const envelope = await encryptField(JSON.stringify({ to: email, token }), mailKey, 'v1');
    await client.query(`INSERT INTO identity.email_verification_tokens(id,user_id,token_hash,expires_at)
      VALUES($1,$2,decode($3,'base64'),clock_timestamp()+interval '7 days')`, [challengeId,userId,hashAuthToken(token,'verification')]);
    await enqueueTransactionalEmailIntent(client, {
      id: deliveryId, userId, contactEmailUserId: userId, purpose: 'invite', templateVersion: MEMBER_INVITE_TEMPLATE,
      challengeId, deliveryEnvelopeCiphertext: envelope.ciphertext,
      deliveryEnvelopeEncryptionKeyVersion: 'v1', correlationId: id,
    });
    await client.query(`INSERT INTO identity.account_events(id,user_id,actor_id,event_type,metadata)
      VALUES($1,$2,$3,'account_invited',$4::jsonb)`,
    [uuidv7(),userId,actorId,JSON.stringify({ deliveryState: 'queued', waitlistInviteReissued: !first })]);
    await client.query(`INSERT INTO system.audit_events(id,action,reason_code,correlation_id,metadata)
      VALUES($1,$2,$3,$4,$5::jsonb)`, [uuidv7(), first ? 'marketing.waitlist_invite_queued' : 'marketing.waitlist_invite_reissued',
      reasonCode,input.correlationId,JSON.stringify({ actorId, waitlistId: id, targetId: userId, outboxId: deliveryId })]);
    return deliveryId;
  });
  if (outboxId) await publishCommittedEmailDispatch(env, outboxId);
  return { id, deliveryState: 'queued', verificationState: 'pending_verification' as const };
}

export async function requireDeliveredInvitation(client: DatabaseClient, authority: InvitationAuthority,
  account: RecoveryAccount, challengeId: string, lookup: string, email: string): Promise<string> {
  if (!pending(account, lookup)) throw new Error('verification_token_invalid');
  const delivery = await client.query<{ id: string }>(`SELECT correlation_id AS id FROM system.transactional_email_outbox
    WHERE challenge_id=$1 AND user_id=$2 AND contact_email_user_id=$2 AND purpose='invite'
      AND ${MEMBER_MAIL_SQL} AND state IN ('provider_accepted','delivered') AND accepted_at IS NOT NULL`,
  [challengeId, account.id]);
  const id = delivery.rows[0]?.id;
  if (delivery.rowCount !== 1 || !id || !invitationId.test(id) || await authority.transition(id, email, 'check') !== true) {
    throw new Error('verification_token_invalid');
  }
  return id;
}
