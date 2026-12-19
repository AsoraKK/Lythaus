import { pathToFileURL } from 'node:url';
import { TARGET } from './lythaus-new-core-isolation-review.mjs';
import { ledgerOperation } from './new-core-ledger-operation.mjs';
import { checkSql,transactionSql,schemas,verifierScope } from './new-core-verifier-ledger-sql.mjs';
import { createHash } from 'node:crypto';
import { newCoreReleaseSchemaContract,runtimeSchemaFingerprint } from './product-integrity-schema-contract.mjs';

const verifier='lythaus_verifier';
const operation=ledgerOperation({
  workflow:'.github/workflows/new-core-verifier-ledger.yml', login:verifier, grantee:'lythaus_verifier',
  checkSql, transactionSql, recipient, label:'Verifier',
});
export const {review,target,grant,packet}=operation;

async function verifyInventory(client,expected) {
  const spec=newCoreReleaseSchemaContract({committedOnly:true});
  const result=await client.query(`SELECT CASE WHEN c.relkind='v' THEN 'VIEW' ELSE 'BASE TABLE' END AS table_type,
      n.nspname AS table_schema,c.relname AS table_name
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname=ANY(${schemas}) AND c.relkind IN ('r','p','v')`);
  if(spec.relationCount!==109 || result.rows.length!==spec.relationCount
    || runtimeSchemaFingerprint(result.rows,expected)!==spec.fingerprint) throw Error('inventory');
  const views=await client.query(`SELECT relname,pg_get_userbyid(relowner) AS owner,
      reloptions,pg_get_viewdef(oid,false) AS definition FROM pg_class
    WHERE relnamespace='system'::regnamespace AND relkind='v' AND starts_with(relname::text,'acceptance_')
    ORDER BY relname COLLATE "C"`);
  if(views.rows.length!==6 || createHash('sha256').update(JSON.stringify(views.rows)).digest('hex')
    !==spec.coordinatorViewsSha256) throw Error('views');
}

export async function recipient(client,after,expected) {
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  try {
    const result=await client.query(`SELECT EXISTS (
      SELECT FROM pg_roles c,pg_class t WHERE current_user=session_user AND current_user=$1
        AND c.rolname=current_user AND current_database()='postgres' AND NOT pg_is_in_recovery()
        AND $2=ANY(regexp_split_to_array(current_setting('cluster_name'),'[^a-z0-9]+'))
        AND current_setting('server_version_num')::int/10000=17 AND current_setting('transaction_read_only')='on'
        AND current_schemas(false)=ARRAY['pg_catalog']::name[] AND current_setting('row_security')='off'
        AND ${verifierScope}
        AND has_column_privilege(c.oid,t.oid,'version','SELECT')=$3::boolean
        AND has_column_privilege(c.oid,t.oid,'checksum','SELECT')=$3::boolean
      ) AS ok`,[verifier,TARGET.branch,after]);
    if(result.rows.length!==1 || result.rows[0].ok!==true) throw Error('identity_or_acl');
    await verifyInventory(client,expected);
    if(after) {
      const rows=(await client.query('SELECT version,checksum FROM system.schema_migrations ORDER BY version')).rows;
      if(rows.length!==22 || rows.length!==expected.length || !rows.every((r,i)=>
        r.version===expected[i].version && r.checksum===expected[i].checksum)) throw Error('ledger_mismatch');
      return 'VERIFIER_LEDGER_VERIFIED migrations=22 relations=109 views=6';
    }
    try { await client.query('SELECT version,checksum FROM system.schema_migrations LIMIT 0'); }
    catch(error) {
      if(error.code==='42501') return 'VERIFIER_LEDGER_DENIAL_VERIFIED';
      throw error;
    }
    throw Error('expected_denial');
  } finally {
    await client.query('ROLLBACK');
  }
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) await operation.main();
