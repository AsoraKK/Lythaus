import { pathToFileURL } from 'node:url';
import { TARGET } from './lythaus-new-core-isolation-review.mjs';
import { ledgerOperation } from './new-core-ledger-operation.mjs';
import { checkSql,transactionSql } from './new-core-admin-ledger-sql.mjs';

const admin='pscale_api_llz7lfnin3rf';
const operation=ledgerOperation({
  workflow:'.github/workflows/new-core-admin-ledger.yml', login:admin, grantee:'lythaus_production_admin',
  checkSql, transactionSql, recipient, label:'Admin',
});
export const {review,target,grant,packet}=operation;
function ensure(value) { if (!value) throw Error('ledger_refused'); }

export async function recipient(client,after,expected) {
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const result=await client.query(`SELECT current_user=session_user AND current_user=$1
    AND current_database()='postgres' AND NOT pg_is_in_recovery()
    AND $2=ANY(regexp_split_to_array(current_setting('cluster_name'),'[^a-z0-9]+'))
    AND current_setting('transaction_read_only')='on' AND pg_has_role(current_user,'lythaus_production_admin','USAGE')
    AND NOT pg_has_role(current_user,'lythaus_production_admin','SET')
    AND NOT has_table_privilege(current_user,'system.schema_migrations','SELECT')
    AND NOT has_any_column_privilege(current_user,'system.schema_migrations','INSERT, UPDATE')
    AND NOT has_table_privilege(current_user,'system.schema_migrations','DELETE, TRUNCATE')
    AND NOT EXISTS (SELECT FROM pg_attribute WHERE attrelid='system.schema_migrations'::regclass
      AND attnum>0 AND NOT attisdropped AND (has_column_privilege(current_user,attrelid,attnum,'SELECT')
        IS DISTINCT FROM ($3::boolean AND attname IN ('version','checksum'))
        OR has_column_privilege(current_user,attrelid,attnum,'SELECT WITH GRANT OPTION'))) AS ok`,[admin,TARGET.branch,after]);
  ensure(result.rows[0]?.ok===true);
  if (after) {
    const rows=(await client.query('SELECT version,checksum FROM system.schema_migrations ORDER BY version')).rows;
    ensure(rows.length===22 && rows.length===expected.length && rows.every((r,i)=>
      r.version===expected[i].version && r.checksum===expected[i].checksum));
  } else {
    let denied=false;
    try { await client.query('SELECT version,checksum FROM system.schema_migrations LIMIT 0'); }
    catch (error) { denied=error.code==='42501'; }
    ensure(denied);
  }
  await client.query('ROLLBACK');
  return after?'ADMIN_LEDGER_VERIFIED':'ADMIN_LEDGER_DENIAL_VERIFIED';
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) await operation.main();
