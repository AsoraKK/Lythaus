import { createHash } from 'node:crypto';
import { APPROVED_MIGRATIONS } from './planetscale-migration-manifest.mjs';
import { APPLICATION_SCHEMAS } from './product-integrity-schema-contract.mjs';

const owner = 'lythaus_migrations';
const login = 'lythaus_verifier';
const ledger = APPROVED_MIGRATIONS.map(row => row.name+'='+row.appliedSha256).join('\n');
const ledgerHash = 'd04d2b84170df938d588241c5130cf2fb1d76b2ff5a5ff0399cdc065bbbeb651';
if (APPROVED_MIGRATIONS.length !== 22 || createHash('sha256').update(ledger).digest('hex') !== ledgerHash) {
  throw Error('verifier_ledger_source_drift');
}

export const schemas = "ARRAY['" + APPLICATION_SCHEMAS.join("','") + "']::name[]";
export const verifierScope = `c.rolname='${login}' AND c.rolcanlogin
    AND NOT (c.rolsuper OR c.rolcreatedb OR c.rolcreaterole OR c.rolreplication OR c.rolbypassrls)
    AND NOT EXISTS (SELECT FROM pg_auth_members WHERE member=c.oid)
    AND (SELECT count(*) FROM pg_auth_members WHERE roleid=c.oid)=1
    AND EXISTS (SELECT FROM pg_auth_members WHERE roleid=c.oid AND member='postgres'::regrole
      AND admin_option AND NOT inherit_option AND NOT set_option)
    AND NOT EXISTS (SELECT FROM pg_roles r WHERE NOT r.rolsuper AND r.oid<>c.oid
      AND (pg_has_role(r.oid,c.oid,'SET') OR pg_has_role(r.oid,c.oid,'USAGE')))
    AND has_database_privilege(c.oid,current_database(),'CONNECT')
    AND has_schema_privilege(c.oid,'system','USAGE')
    AND NOT EXISTS (SELECT FROM pg_namespace n WHERE n.nspname=ANY(${schemas})
      AND (has_schema_privilege(c.oid,n.oid,'CREATE') OR
        has_schema_privilege(c.oid,n.oid,'USAGE') IS DISTINCT FROM (n.nspname IN ('identity','social','system'))))
    AND NOT EXISTS (SELECT FROM pg_class r JOIN pg_namespace n ON n.oid=r.relnamespace
      WHERE n.nspname=ANY(${schemas}) AND r.relkind IN ('r','p','v','m','f')
      AND (has_table_privilege(c.oid,r.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
        OR has_any_column_privilege(c.oid,r.oid,'INSERT,UPDATE,REFERENCES,SELECT WITH GRANT OPTION')
        OR (r.oid<>t.oid AND has_any_column_privilege(c.oid,r.oid,'SELECT'))))
    AND t.oid='system.schema_migrations'::regclass AND t.relkind='r' AND t.relowner='${owner}'::regrole
    AND NOT t.relrowsecurity AND NOT t.relforcerowsecurity AND NOT t.relhassubclass
    AND (SELECT array_agg(attname::text ORDER BY attnum) FROM pg_attribute WHERE attrelid=t.oid
      AND attnum>0 AND NOT attisdropped)=ARRAY['version','checksum','applied_at']
    AND NOT has_column_privilege(c.oid,t.oid,'applied_at','SELECT')
    AND NOT EXISTS (SELECT FROM aclexplode(t.relacl) a WHERE a.grantee IN (0,c.oid))
    AND NOT EXISTS (SELECT FROM pg_attribute a, LATERAL aclexplode(a.attacl) acl WHERE a.attrelid=t.oid
      AND (acl.grantee=0 OR (acl.grantee=c.oid AND (acl.grantor<>t.relowner OR acl.is_grantable
        OR acl.privilege_type<>'SELECT' OR a.attname NOT IN ('version','checksum')))))`;

function stateSql(readOnly) {
  return `WITH scope AS (
  SELECT c.oid AS candidate,t.oid AS ledger
  FROM pg_roles o, pg_roles c, pg_class t
  WHERE current_user=session_user AND current_user='${owner}' AND o.rolname=current_user
    AND current_database()='postgres' AND NOT pg_is_in_recovery()
    AND current_setting('server_version_num')::int/10000=17
    AND 'xwkb9quljkzd'=ANY(regexp_split_to_array(current_setting('cluster_name'),'[^a-z0-9]+'))
    AND current_setting('transaction_read_only')='${readOnly ? 'on' : 'off'}'
    AND current_setting('transaction_isolation')='repeatable read'
    AND current_schemas(false)=ARRAY['pg_catalog']::name[] AND current_setting('row_security')='off'
    AND EXISTS (SELECT FROM pg_database WHERE datname=current_database() AND datdba='postgres'::regrole)
    AND o.rolcanlogin AND NOT o.rolinherit AND o.rolvaliduntil='infinity'::timestamptz
    AND NOT (o.rolsuper OR o.rolcreatedb OR o.rolcreaterole OR o.rolreplication OR o.rolbypassrls)
    AND NOT EXISTS (SELECT FROM pg_auth_members WHERE member=o.oid)
    AND ${verifierScope}
    AND (SELECT count(*)=22 AND count(DISTINCT version)=22
      AND bool_and(version ~ '^[0-9]{4}_[a-z0-9_]+[.]sql$' AND checksum ~ '^[0-9a-f]{64}$')
      AND encode(sha256(convert_to(string_agg(version||'='||checksum,chr(10) ORDER BY version COLLATE "C"),'UTF8')),'hex')
        ='${ledgerHash}' FROM system.schema_migrations)
)
SELECT coalesce((SELECT CASE
  WHEN NOT has_any_column_privilege(candidate,ledger,'SELECT') THEN 'READY'
  WHEN has_column_privilege(candidate,ledger,'version','SELECT')
    AND has_column_privilege(candidate,ledger,'checksum','SELECT')
    AND (SELECT count(*) FROM pg_attribute a, LATERAL aclexplode(a.attacl) acl
      WHERE a.attrelid=ledger AND acl.grantee=candidate)=2 THEN 'VERIFIED'
  END FROM scope),'STOP_DRIFT') AS state`;
}

export const checkSql = stateSql(true);
export const transactionSql = `BEGIN ISOLATION LEVEL REPEATABLE READ READ WRITE;
SET LOCAL search_path=pg_catalog;
SET LOCAL row_security=off;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='15s';
SET LOCAL idle_in_transaction_session_timeout='20s';
DO $verifier_ledger$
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
      IF observed IS DISTINCT FROM 'READY' THEN RAISE EXCEPTION 'verifier_ledger_precondition'; END IF;
      GRANT SELECT (version, checksum) ON system.schema_migrations TO lythaus_verifier;
    ELSIF observed IS DISTINCT FROM 'VERIFIED' THEN
      RAISE EXCEPTION 'verifier_ledger_postcondition';
    END IF;
  END LOOP;
END
$verifier_ledger$;
COMMIT;`;
