import { adminLedgerScope } from './new-core-admin-ledger-sql.mjs';
import { auditAppends, waitlistReads, waitlistUpdates } from './new-core-release-catalog.mjs';

const group = 'lythaus_production_admin';
const owner = 'lythaus_migrations';
const list = 'marketing.waitlist_signups';
const audit = 'system.audit_events';
const rights = [[list,'SELECT',waitlistReads],[list,'UPDATE',waitlistUpdates],[audit,'INSERT',auditAppends]];
const delta = [['schema','marketing',owner,group,'USAGE',false],
  ...rights.flatMap(([table,op,names])=>names.map(name=>['column',table+'.'+name,owner,group,op,false]))];
export { delta as waitlistDelta };
if (delta.length!==24 || new Set(delta.map(row=>JSON.stringify(row))).size!==24) throw Error('admin_waitlist_scope');
const statements = ['GRANT USAGE ON SCHEMA marketing TO '+group+';',
  ...rights.map(([table,op,names])=>'GRANT '+op+' ('+names.join(', ')+') ON '+table+' TO '+group+';')];

function stateSql(readOnly) {
  return `${adminLedgerScope(readOnly,true)}, verified AS (
  SELECT candidate FROM scope
  WHERE has_column_privilege(candidate,ledger,'version','SELECT')
    AND has_column_privilege(candidate,ledger,'checksum','SELECT')
    AND (SELECT count(*)=2 FROM pg_namespace WHERE nspname IN ('marketing','system')
      AND nspowner=current_user::regrole)
    AND (SELECT count(*)=2 FROM pg_class WHERE oid IN ('${list}'::regclass,'${audit}'::regclass)
      AND relkind='r' AND relowner=current_user::regrole AND NOT relrowsecurity
      AND NOT relforcerowsecurity AND NOT relhassubclass AND NOT relhasrules)
    AND NOT EXISTS (SELECT FROM pg_trigger WHERE tgrelid IN ('${list}'::regclass,'${audit}'::regclass)
      AND NOT tgisinternal)
    AND NOT EXISTS (SELECT FROM entries WHERE grantee='PUBLIC' AND
      ((kind='schema' AND name='marketing') OR (kind='relation' AND name IN ('${list}','${audit}'))
        OR (kind='column' AND (starts_with(name,'${list}.') OR starts_with(name,'${audit}.')))))
    AND NOT has_schema_privilege(candidate,'marketing','CREATE,USAGE WITH GRANT OPTION')
    AND NOT has_table_privilege(candidate,'${list}','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
    AND NOT has_any_column_privilege(candidate,'${list}','INSERT,REFERENCES,SELECT WITH GRANT OPTION,UPDATE WITH GRANT OPTION')
    AND NOT has_table_privilege(candidate,'${audit}','INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
    AND NOT has_any_column_privilege(candidate,'${audit}','UPDATE,REFERENCES,INSERT WITH GRANT OPTION')
)
SELECT coalesce((SELECT CASE
  WHEN NOT EXISTS (SELECT FROM extra)
    AND NOT has_schema_privilege(candidate,'marketing','USAGE')
    AND NOT has_any_column_privilege(candidate,'${list}','SELECT,UPDATE')
    AND NOT has_any_column_privilege(candidate,'${audit}','INSERT') THEN 'READY'
  WHEN (SELECT count(*)=24 AND jsonb_agg(item) @> '${JSON.stringify(delta)}'::jsonb FROM extra)
    AND has_schema_privilege(candidate,'marketing','USAGE')
    AND ${rights.map(([table,op,names])=>`(SELECT bool_and(has_column_privilege(candidate,'${table}',c,'${op}') IS TRUE)
      FROM unnest(ARRAY['${names.join("','")}']) c)`).join('\n    AND ')} THEN 'VERIFIED'
  END FROM verified),'STOP_DRIFT') AS state`;
}

export const checkSql = stateSql(true);
export const transactionSql = `BEGIN ISOLATION LEVEL REPEATABLE READ READ WRITE;
SET LOCAL search_path=pg_catalog;
SET LOCAL row_security=off;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='15s';
SET LOCAL idle_in_transaction_session_timeout='20s';
DO $admin_waitlist$
DECLARE observed text;
BEGIN
  IF NOT pg_try_advisory_xact_lock(hashtext('lythaus-schema-migrations')) THEN
    RAISE EXCEPTION 'schema_operation_active';
  END IF;
  LOCK TABLE system.schema_migrations, marketing.waitlist_signups, system.audit_events IN SHARE ROW EXCLUSIVE MODE;
  FOR phase IN 0..1 LOOP
    SELECT state INTO STRICT observed FROM (
${stateSql(false)}
    ) snapshot;
    IF phase=0 THEN
      IF observed IS DISTINCT FROM 'READY' THEN RAISE EXCEPTION 'admin_waitlist_precondition'; END IF;
      ${statements.join('\n      ')}
    ELSIF observed IS DISTINCT FROM 'VERIFIED' THEN
      RAISE EXCEPTION 'admin_waitlist_postcondition';
    END IF;
  END LOOP;
END
$admin_waitlist$;
COMMIT;`;
