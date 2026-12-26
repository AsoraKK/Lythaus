import type { Client } from 'pg';

export function companyApplication(body: Record<string, unknown>) {
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  const domain = typeof body?.domain === 'string' ? body.domain.trim().toLowerCase() : '';
  if (
    !/^[\p{L}\p{N}&' .,-]{2,100}$/u.test(name) ||
    domain.length > 180 ||
    !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/u.test(domain)
  )
    return null;
  return { name, domain };
}

export async function companyStatus(db: Client, viewer: string, rules?: string) {
  const account = (
    await db.query('SELECT name,domain,status FROM social.companies WHERE representative=$1 FOR SHARE', [viewer])
  ).rows[0];
  if (!account || account.status !== 'verified' || !rules) return { account: account ?? null, canPromote: false };
  const snapshot = (
    await db.query(
      `SELECT level FROM trust.monthly_reward_snapshots s
    WHERE subject_user_id=$1 AND effective_month=date_trunc('month',now() AT TIME ZONE 'UTC')::date
    AND mode='confirmed' AND rules_version=$2 AND COALESCE((to_jsonb(s)->>'preparation_only')::boolean,false)=false
    ORDER BY revision DESC LIMIT 1`,
      [viewer, rules],
    )
  ).rows[0];
  return { account, canPromote: snapshot?.level === 5 };
}

export async function verifyCompany(
  db: Client,
  representative: string,
  reviewer: string,
  status: string,
  domain: string,
) {
  if (reviewer === representative || !['verified', 'declined', 'suspended'].includes(status)) return false;
  const before = status === 'suspended' ? 'verified' : 'pending';
  const result = await db.query(
    `UPDATE social.companies SET status=$3,reviewed_by=$2,reviewed_at=now()
    WHERE representative=$1 AND representative<>$2 AND status=$4 AND domain=$5`,
    [representative, reviewer, status, before, domain],
  );
  return result.rowCount === 1;
}
