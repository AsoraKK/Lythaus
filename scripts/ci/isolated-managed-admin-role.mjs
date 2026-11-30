import { TARGET } from './lythaus-new-core-isolation-review.mjs';
import { APPLICATION_SCHEMAS } from './product-integrity-schema-contract.mjs';

const verifiedPins = new WeakSet();
function requireManaged(condition, code) {
  if (!condition) throw new Error(code);
}

export function managedAdminPin(record, approvedId) {
  const username = 'pscale_api_' + approvedId;
  requireManaged(typeof approvedId === 'string' && /^[a-z0-9]{12}$/.test(approvedId)
    && record?.id === approvedId && record.name === 'lythaus-isolated-admin'
    && record.base_username === username && record.username === username + '.' + TARGET.branch
    && record.database_name === 'postgres' && record.branch?.id === TARGET.branch && record.branch?.name === 'main'
    && record.ready === true && record.default === false && record.expired === false && record.with_replication === false
    && (record.ttl === null || record.ttl === 0) && record.expires_at === null && record.deleted_at === null
    && record.disabled_at === null && record.dropped_at === null && record.drop_failed === null
    && Array.isArray(record.inherited_roles) && record.inherited_roles.length === 0, 'managed_admin_provider_identity_unverified');
  const pin = Object.freeze({id:approvedId, username});
  verifiedPins.add(pin);
  return pin;
}

export function managedAdminUsername(pin) {
  requireManaged(verifiedPins.has(pin), 'managed_admin_provider_pin_required');
  return pin.username;
}

const catalogSql = `WITH app_schemas AS (SELECT oid FROM pg_namespace WHERE nspname=ANY($2::text[])),
  fingerprinted(classid,objid) AS (
    SELECT 'pg_namespace'::regclass,oid FROM app_schemas
    UNION ALL SELECT 'pg_class'::regclass,oid FROM pg_class WHERE relnamespace IN (SELECT oid FROM app_schemas)
    UNION ALL SELECT 'pg_proc'::regclass,oid FROM pg_proc WHERE pronamespace IN (SELECT oid FROM app_schemas)
    UNION ALL SELECT 'pg_default_acl'::regclass,oid FROM pg_default_acl WHERE defaclrole='lythaus_migrations'::regrole
  ) SELECT
  current_database()='postgres' AND NOT pg_is_in_recovery()
    AND current_setting('server_version_num')::int / 10000=17 AS primary_matches,
  current_user=session_user AND current_user=c.rolname AS session_matches,
  current_setting('transaction_read_only')='on' AS read_only,
  c.rolcanlogin AND NOT (c.rolsuper OR c.rolcreatedb OR c.rolcreaterole OR c.rolreplication OR c.rolbypassrls)
    AND (c.rolvaliduntil IS NULL OR c.rolvaliduntil='infinity'::timestamptz) AS restricted_candidate,
  NOT (a.rolsuper OR a.rolcreatedb OR a.rolcreaterole OR a.rolreplication OR a.rolbypassrls OR a.rolinherit)
    AND NOT EXISTS (SELECT FROM pg_auth_members WHERE member=a.oid)
    AND NOT EXISTS (SELECT FROM pg_shdepend WHERE refclassid='pg_authid'::regclass AND refobjid=a.oid AND deptype='o')
    AS restricted_reference,
  NOT EXISTS (SELECT FROM pg_shdepend d WHERE d.refclassid='pg_authid'::regclass AND d.refobjid=a.oid
    AND NOT (d.deptype='a' AND ((d.dbid=0 AND d.classid='pg_database'::regclass AND d.objid=db.oid)
      OR (d.dbid=db.oid AND (d.classid,d.objid) IN (SELECT classid,objid FROM fingerprinted)))))
    AND EXISTS (SELECT FROM aclexplode(db.datacl) acl WHERE acl.grantee=a.oid AND acl.privilege_type='CONNECT')
    AND NOT EXISTS (SELECT FROM aclexplode(db.datacl) acl WHERE acl.grantee=a.oid
      AND (acl.is_grantable OR acl.privilege_type<>'CONNECT')) AS reference_acl_scope,
  (SELECT count(*) FROM pg_auth_members WHERE member=c.oid)=1
    AND EXISTS (SELECT FROM pg_auth_members WHERE member=c.oid AND roleid=a.oid AND inherit_option
      AND NOT set_option AND NOT admin_option AND grantor='postgres'::regrole)
    AND pg_has_role(c.oid,a.oid,'USAGE')
    AND NOT EXISTS (SELECT FROM pg_roles p WHERE p.oid<>c.oid AND (pg_has_role(c.oid,p.oid,'SET')
      OR (p.oid<>a.oid AND pg_has_role(c.oid,p.oid,'MEMBER')))) AS exact_graph,
  NOT EXISTS (SELECT FROM pg_shdepend WHERE refclassid='pg_authid'::regclass AND refobjid=c.oid)
    AND NOT EXISTS (SELECT FROM pg_default_acl WHERE defaclrole=c.oid)
    AND NOT EXISTS (SELECT FROM pg_db_role_setting WHERE setrole IN (a.oid,c.oid))
    AND NOT EXISTS (SELECT FROM pg_user_mappings WHERE umuser IN (a.oid,c.oid)) AS no_extra_authority,
  has_database_privilege(c.oid,current_database(),'CONNECT')
    AND NOT has_database_privilege(c.oid,current_database(),'CREATE')
    AND NOT EXISTS (SELECT FROM pg_database d CROSS JOIN unnest(ARRAY['CONNECT','CREATE','TEMP']) AS priv
      WHERE has_database_privilege(c.oid,d.oid,priv) <> has_database_privilege(a.oid,d.oid,priv))
    AND NOT EXISTS (SELECT FROM pg_namespace n WHERE has_schema_privilege(c.oid,n.oid,'CREATE'))
    AS ddl_denied,
  NOT has_any_column_privilege(c.oid,'identity.users','INSERT')
    AND NOT has_any_column_privilege(c.oid,'identity.admin_memberships','INSERT')
    AND NOT has_any_column_privilege(c.oid,'identity.admin_memberships','UPDATE')
    AND NOT has_any_column_privilege(c.oid,'system.audit_events','UPDATE')
    AND NOT EXISTS (SELECT FROM unnest(ARRAY['identity.users','identity.admin_memberships','system.audit_events']) AS relation
      CROSS JOIN unnest(ARRAY['DELETE','TRUNCATE','TRIGGER','MAINTAIN']) AS priv
      WHERE has_table_privilege(c.oid,relation,priv)) AS direct_mutations_denied,
  has_schema_privilege(c.oid,'identity','USAGE')
    AND has_function_privilege(c.oid,'identity.bootstrap_first_administrator(uuid,bytea,uuid,text)','EXECUTE')
    AND NOT has_function_privilege(c.oid,'system.read_first_admin_bootstrap_state()','EXECUTE')
    AND NOT EXISTS (SELECT FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.oid IN (SELECT oid FROM app_schemas)
        AND p.oid<>'identity.bootstrap_first_administrator(uuid,bytea,uuid,text)'::regprocedure
        AND has_function_privilege(c.oid,p.oid,'EXECUTE')) AS bootstrap_only,
  has_schema_privilege(c.oid,'system','USAGE') AND has_schema_privilege(c.oid,'moderation','USAGE')
    AND NOT EXISTS (SELECT FROM unnest(ARRAY['identity.admin_memberships','moderation.cases','moderation.content_flags',
      'moderation.decisions','system.audit_events','system.rate_limit_windows']) AS relation
      WHERE NOT has_table_privilege(c.oid,relation,'SELECT'))
    AND has_table_privilege(c.oid,'system.rate_limit_windows','INSERT')
    AND has_table_privilege(c.oid,'system.rate_limit_windows','UPDATE') AS route_access
  FROM pg_roles c CROSS JOIN pg_roles a CROSS JOIN pg_database db
  WHERE c.rolname=$1 AND a.rolname='lythaus_admin' AND db.datname=current_database()`;

const requiredChecks = ['primary_matches','restricted_candidate','restricted_reference','reference_acl_scope','exact_graph',
  'no_extra_authority','ddl_denied','direct_mutations_denied','bootstrap_only','route_access'];

export async function qualifyManagedAdmin(client, pin, {session = false} = {}) {
  const username = managedAdminUsername(pin);
  let result;
  try { result = await client.query(catalogSql, [username, APPLICATION_SCHEMAS]); }
  catch { throw new Error('managed_admin_catalog_boundary_failed'); }
  const row = result.rows?.[0];
  requireManaged(result.rows?.length === 1 && requiredChecks.every(name => row[name] === true)
    && (!session || row.session_matches === true && row.read_only === true), 'managed_admin_catalog_boundary_failed');
  return {qualified:true};
}
