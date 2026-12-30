// Only the invitation app writes these template versions. Reusing the old
// template IDs could deliver an earlier unsent code when the scheduler starts.
export const MEMBER_INVITE_TEMPLATE = 'member-waitlist-v1';
export const MEMBER_ACCOUNT_TEMPLATE = 'member-account-v1';

// These are static SQL fragments. No user input, clocks, credentials or
// environment strings are interpolated. A delivery reference by itself is
// never authority to claim a row from another release.
export const LEGACY_MAIL_SQL = "template_version NOT LIKE 'member-%'";
export const MEMBER_MAIL_SQL = `(
  acceptance_run_id IS NULL AND acceptance_context_ciphertext IS NULL
  AND acceptance_context_encryption_key_version IS NULL
  AND ((template_version = '${MEMBER_INVITE_TEMPLATE}' AND purpose = 'invite')
    OR (template_version = '${MEMBER_ACCOUNT_TEMPLATE}' AND purpose IN ('password_reset','password_changed')))
)`;

export function deliveryScope(member: boolean): string {
  return member ? MEMBER_MAIL_SQL : LEGACY_MAIL_SQL;
}
