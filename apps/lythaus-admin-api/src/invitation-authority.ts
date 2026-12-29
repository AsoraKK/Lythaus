import { query, type HyperdriveBinding } from '@lythaus/db';
import { decryptField } from '@lythaus/security';
import type { InvitationTransition } from '../../../packages/contracts/src/invitation-codes.ts';
import { parseWaitlistId, requireWaitlistEncryptionKey } from './waitlist-runtime-policy.ts';

interface Env {
  DB_ADMIN_FRESH: HyperdriveBinding;
  PII_ENCRYPTION_KEY_V1?: string;
}

const eligible = `status IN ('waiting','invited') AND NOT retention_hold AND purge_after > clock_timestamp()`;

async function readRecipient(env: Env, id: string) {
  const { rows } = await query<{ ciphertext: string; version: string }>(env.DB_ADMIN_FRESH,
    `SELECT convert_from(email_ciphertext,'utf8') AS ciphertext, encryption_key_version AS version
       FROM marketing.waitlist_signups WHERE id=$1 AND ${eligible}`, [parseWaitlistId(id)]);
  if (!rows[0]) return undefined;
  const email = await decryptField({ ciphertext: rows[0].ciphertext, encryptionKeyVersion: rows[0].version },
    requireWaitlistEncryptionKey(env.PII_ENCRYPTION_KEY_V1));
  return { email: email.trim().toLowerCase(), ciphertext: rows[0].ciphertext };
}

// Only the Admin database principal can read the waitlist. No browser or
// internal caller supplies the recipient of a new invitation.
export async function selectedRecipient(env: Env, id: string): Promise<string> {
  const recipient = await readRecipient(env, id);
  if (!recipient) throw new Error('waitlist_invite_not_eligible');
  return recipient.email;
}

// A private service binding returns a decision, never a waitlist address.
// Never regress a conversion or resurrect an unsubscribed/held contact.
export async function invitationTransition(env: Env, id: string, email: string, action: InvitationTransition): Promise<boolean> {
  if (!['check','sent','converted'].includes(action)) return false;
  const recipient = await readRecipient(env, id);
  if (!recipient || recipient.email !== email) return false;
  if (action === 'check') return true;
  const result = await query(env.DB_ADMIN_FRESH, `UPDATE marketing.waitlist_signups
    SET status=$3, invited_at=coalesce(invited_at,now()), updated_at=now(),
        converted_at=CASE WHEN $3='converted' THEN coalesce(converted_at,now()) ELSE converted_at END
    WHERE id=$1 AND email_ciphertext=convert_to($2,'utf8') AND ${eligible}`,
  [id, recipient.ciphertext, action === 'sent' ? 'invited' : 'converted']);
  return result.rowCount === 1;
}
