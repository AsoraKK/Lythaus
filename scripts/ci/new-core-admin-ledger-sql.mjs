import { createHash } from 'node:crypto';
import { APPROVED_MIGRATIONS } from './planetscale-migration-manifest.mjs';
import { destination, globalInventorySql, initialAdditions } from './new-core-initial-admin-overlay.mjs';

const owner = 'lythaus_migrations';
const group = 'lythaus_production_admin';
const login = 'pscale_api_llz7lfnin3rf';
const overlay = destination.initialAdminOverlayProposal;
const prior = initialAdditions({databaseGrantor:'postgres',schemaGrantor:owner,columnGrantor:owner});
const delta = ['version','checksum'].map(name => ['column','system.schema_migrations.'+name,owner,group,'SELECT',false]);
const ledger = APPROVED_MIGRATIONS.map(row => row.name+'='+row.appliedSha256).join('\n');
const ledgerHash = 'd04d2b84170df938d588241c5130cf2fb1d76b2ff5a5ff0399cdc065bbbeb651';
const inventory = globalInventorySql.replaceAll('\r\n','\n').split('), inventory AS (');
if (destination.database !== 'lythaus-new-core' || destination.databaseId !== '87dbkhprjh30'
  || destination.branchId !== 'xwkb9quljkzd' || overlay.databaseId !== destination.databaseId
  || overlay.branchId !== destination.branchId || overlay.group !== group || 'pscale_api_'+overlay.roleId !== login
  || overlay.profile !== 'initialAdminOnly' || inventory.length !== 2 || prior.length !== 42
  || createHash('sha256').update(JSON.stringify(prior)).digest('hex') !== '1cb4a5248ccf027ad0c5819ce837db236a91cb396917f5310c2634f0a1a798e7'
  || APPROVED_MIGRATIONS.length !== 22 || createHash('sha256').update(ledger).digest('hex') !== ledgerHash) {
  throw Error('admin_ledger_source_drift');
}

const literal = value => "'" + JSON.stringify(value).replaceAll("'", "''") + "'::jsonb";
export function adminLedgerScope(readOnly, requireLedger = false) {
  return `${inventory[0]}), expected AS (
  SELECT value AS item FROM jsonb_array_elements(${literal(requireLedger ? prior.concat(delta) : prior)})
), actual AS (
  SELECT jsonb_build_array(kind,name,grantor,grantee,privilege,grantable) AS item
  FROM entries WHERE grantee IN ('${group}','${login}')
), extra AS (
  SELECT item FROM actual EXCEPT ALL SELECT item FROM expected
), scope AS (
  SELECT g.oid AS grp, c.oid AS candidate, t.oid AS ledger
  FROM pg_roles o, pg_roles g, pg_roles c, pg_class t
  WHERE current_user=session_user AND current_user='${owner}' AND o.rolname=current_user
    AND current_database()='postgres' AND NOT pg_is_in_recovery()
    AND current_setting('server_version_num')::int/10000=17
    AND '${destination.branchId}'=ANY(regexp_split_to_array(current_setting('cluster_name'),'[^a-z0-9]+'))
    AND current_setting('transaction_read_only')='${readOnly ? 'on' : 'off'}'
    AND current_setting('transaction_isolation')='repeatable read'
    AND current_schemas(false)=ARRAY['pg_catalog']::name[] AND current_setting('row_security')='off'
    AND EXISTS (SELECT FROM pg_database WHERE datname=current_database() AND datdba='postgres'::regrole)
    AND o.rolcanlogin AND NOT o.rolinherit AND o.rolvaliduntil='infinity'::timestamptz
    AND g.rolname='${group}' AND NOT g.rolcanlogin AND NOT g.rolinherit
    AND c.rolname='${login}' AND c.rolcanlogin AND c.rolinherit
    AND (c.rolvaliduntil IS NULL OR c.rolvaliduntil='infinity'::timestamptz)
    AND NOT EXISTS (SELECT FROM pg_roles r WHERE r.oid IN (o.oid,g.oid,c.oid)
      AND (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls))
    AND NOT EXISTS (SELECT FROM pg_auth_members WHERE member IN (o.oid,g.oid) OR roleid=c.oid)
    AND (SELECT count(*) FROM pg_auth_members WHERE roleid=g.oid OR member=c.oid)=2
    AND EXISTS (SELECT FROM pg_auth_members WHERE roleid=g.oid AND member='postgres'::regrole
      AND admin_option AND NOT inherit_option AND NOT set_option)
    AND EXISTS (SELECT FROM pg_auth_members WHERE roleid=g.oid AND member=c.oid AND grantor='postgres'::regrole
      AND inherit_option AND NOT set_option AND NOT admin_option)
    AND pg_has_role(c.oid,g.oid,'USAGE')
    AND NOT EXISTS (SELECT FROM pg_roles r WHERE NOT r.rolsuper AND r.oid<>g.oid
      AND (pg_has_role(r.oid,g.oid,'SET') OR (r.oid<>c.oid AND pg_has_role(r.oid,g.oid,'USAGE'))))
    AND NOT EXISTS (SELECT FROM pg_db_role_setting WHERE setrole IN (c.oid,g.oid))
    AND NOT EXISTS (SELECT FROM pg_shdepend WHERE refclassid='pg_authid'::regclass
      AND refobjid IN (g.oid,c.oid) AND deptype='o')
    AND t.oid='system.schema_migrations'::regclass AND t.relkind='r' AND t.relowner=o.oid
    AND NOT t.relrowsecurity AND NOT t.relforcerowsecurity AND NOT t.relhassubclass
    AND (SELECT array_agg(attname::text ORDER BY attnum) FROM pg_attribute WHERE attrelid=t.oid
      AND attnum>0 AND NOT attisdropped)=ARRAY['version','checksum','applied_at']
    AND (SELECT count(*)=22 AND count(DISTINCT version)=22
      AND bool_and(version ~ '^[0-9]{4}_[a-z0-9_]+[.]sql$' AND checksum ~ '^[0-9a-f]{64}$')
      AND encode(sha256(convert_to(string_agg(version||'='||checksum,chr(10) ORDER BY version COLLATE "C"),'UTF8')),'hex')
        ='${ledgerHash}' FROM system.schema_migrations)
    AND NOT EXISTS (SELECT item FROM expected EXCEPT ALL SELECT item FROM actual)
    AND has_schema_privilege(g.oid,'system','USAGE') AND has_schema_privilege(c.oid,'system','USAGE')
    AND has_database_privilege(c.oid,current_database(),'CONNECT')
    AND has_schema_privilege(c.oid,'pg_catalog','USAGE')
    AND has_table_privilege(c.oid,'pg_roles','SELECT') AND has_table_privilege(c.oid,'pg_class','SELECT')
    AND has_table_privilege(c.oid,'pg_namespace','SELECT') AND has_function_privilege(c.oid,'to_regclass(text)','EXECUTE')
    AND NOT has_table_privilege(c.oid,t.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
    AND NOT has_any_column_privilege(c.oid,t.oid,'INSERT,UPDATE,REFERENCES,SELECT WITH GRANT OPTION')
    AND NOT has_column_privilege(c.oid,t.oid,'applied_at','SELECT')
    AND NOT EXISTS (SELECT FROM entries WHERE grantee='PUBLIC' AND
      ((kind='relation' AND name='system.schema_migrations') OR (kind='column' AND starts_with(name,'system.schema_migrations.'))))
)`;
}

function stateSql(readOnly) {
  return `${adminLedgerScope(readOnly)}
SELECT coalesce((SELECT CASE
  WHEN NOT EXISTS (SELECT FROM extra) AND NOT has_any_column_privilege(candidate,ledger,'SELECT') THEN 'READY'
  WHEN (SELECT count(*)=2 AND jsonb_agg(item) @> ${literal(delta)} FROM extra)
    AND has_column_privilege(candidate,ledger,'version','SELECT')
    AND has_column_privilege(candidate,ledger,'checksum','SELECT') THEN 'VERIFIED'
  END FROM scope),'STOP_DRIFT') AS state`;
}

export const checkSql = stateSql(true);
export const transactionSql = `BEGIN ISOLATION LEVEL REPEATABLE READ READ WRITE;
SET LOCAL search_path=pg_catalog;
SET LOCAL row_security=off;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='15s';
SET LOCAL idle_in_transaction_session_timeout='20s';
DO $admin_ledger$
DECLARE observed text;
BEGIN
  IF NOT pg_try_advisory_xact_lock(hashtext('lythaus-schema-migrations')) THEN
    RAISE EXCEPTION 'schema_operation_active';
  END IF;
  LOCK TABLE system.schema_migrations IN SHARE ROW EXCLUSIVE MODE;
  FOR phase IN 0..1 LOOP
    SELECT state INTO STRICT observed FROM (
${stateSql(false)}
    ) snapshot;
    IF phase=0 THEN
      IF observed='VERIFIED' THEN RETURN; END IF;
      IF observed IS DISTINCT FROM 'READY' THEN RAISE EXCEPTION 'admin_ledger_precondition'; END IF;
      GRANT SELECT (version, checksum) ON system.schema_migrations TO lythaus_production_admin;
    ELSIF observed IS DISTINCT FROM 'VERIFIED' THEN
      RAISE EXCEPTION 'admin_ledger_postcondition';
    END IF;
  END LOOP;
END
$admin_ledger$;
COMMIT;`;
