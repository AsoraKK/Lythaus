import { pathToFileURL } from 'node:url';
import { ledgerOperation } from './new-core-ledger-operation.mjs';
import { recipient as verifyLedger } from './new-core-admin-ledger.mjs';
import { verifyAdminWaitlist } from './new-core-release-catalog.mjs';
import { checkSql,transactionSql } from './new-core-admin-waitlist-sql.mjs';

const admin='pscale_api_llz7lfnin3rf';
const operation=ledgerOperation({
  workflow:'.github/workflows/new-core-admin-waitlist.yml', login:admin, grantee:'lythaus_production_admin',
  approvalScope:'waitlist GRANT packet (marketing USAGE, 10 SELECT, 5 UPDATE, 8 audit INSERT)',
  checkSql, transactionSql, recipient, label:'Admin waitlist',
});
export const {review,target,grant,packet}=operation;

export async function recipient(client,after,expected) {
  await verifyLedger(client,true,expected);
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  try {
    if (!after) {
      const {rows}=await client.query(`SELECT NOT has_schema_privilege(current_user,'marketing','USAGE')
        AND NOT has_any_column_privilege(current_user,'system.audit_events','INSERT,UPDATE')
        AND NOT has_table_privilege(current_user,'system.audit_events','DELETE,TRUNCATE') AS denied`);
      if (rows.length!==1 || !rows[0].denied) throw Error('identity_or_acl');
      let denied=false;
      try { await client.query('SELECT email_ciphertext FROM marketing.waitlist_signups LIMIT 0'); }
      catch (error) { if(error.code!=='42501') throw error; denied=true; }
      if (!denied) throw Error('expected_denial');
      return 'ADMIN_WAITLIST_DENIAL_VERIFIED';
    }
    await verifyAdminWaitlist(client,admin);
    await client.query(`SELECT id,email_ciphertext,encryption_key_version,status,source,created_at,retention_hold
      FROM marketing.waitlist_signups ORDER BY created_at DESC,id DESC LIMIT 0`);
    await client.query(`EXPLAIN UPDATE marketing.waitlist_signups SET status='converted', updated_at=now(),
      invited_at=COALESCE(invited_at,now()), converted_at=COALESCE(converted_at,now()),
      purge_after=LEAST(purge_after, now()+interval '30 days') WHERE id IS NULL`);
    await client.query(`EXPLAIN INSERT INTO system.audit_events
      (id,actor_id,action,target_type,target_id,reason_code,correlation_id,metadata)
      SELECT NULL::uuid,NULL::uuid,NULL,NULL,NULL::uuid,NULL,NULL,'{}'::jsonb WHERE false`);
    return 'ADMIN_WAITLIST_VERIFIED';
  } finally { await client.query('ROLLBACK'); }
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) await operation.main();
