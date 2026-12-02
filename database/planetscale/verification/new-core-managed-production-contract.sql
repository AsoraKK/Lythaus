-- $1 is the exact provider login, $2 is its reviewed SQL class. Run against
-- the pinned primary in a read-only transaction with search_path=pg_catalog.
-- Return hashes and booleans only. ACLs include effective PUBLIC defaults.
WITH candidate AS (SELECT * FROM pg_roles WHERE rolname=$1),
class AS (SELECT * FROM pg_roles WHERE rolname=$2),
acl_objects(kind, name, acl) AS (
  SELECT 'database', datname::text, coalesce(datacl, acldefault('d',datdba)) FROM pg_database
  UNION ALL SELECT 'schema', nspname::text, coalesce(nspacl, acldefault('n',nspowner)) FROM pg_namespace
  UNION ALL SELECT 'relation', format('%I.%I',n.nspname,c.relname),
    coalesce(c.relacl, acldefault(CASE WHEN c.relkind='S' THEN 's' ELSE 'r' END::"char",c.relowner))
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE c.relkind IN ('r','v','m','f','p','S')
  UNION ALL SELECT 'column', format('%I.%I.%I',n.nspname,c.relname,a.attname), a.attacl
    FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE a.attnum>0 AND NOT a.attisdropped AND a.attacl IS NOT NULL
  UNION ALL SELECT 'routine', format('%I.%I(%s)',n.nspname,p.proname,pg_get_function_identity_arguments(p.oid))
    || CASE WHEN p.prosecdef THEN ' SECURITY DEFINER' ELSE ' SECURITY INVOKER' END,
    coalesce(p.proacl,acldefault('f',p.proowner)) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  UNION ALL SELECT 'type', format('%I.%I',n.nspname,t.typname), coalesce(t.typacl,acldefault('T',t.typowner))
    FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace
  UNION ALL SELECT 'language', lanname::text, coalesce(lanacl,acldefault('l',lanowner)) FROM pg_language
  UNION ALL SELECT 'tablespace', spcname::text, coalesce(spcacl,acldefault('t',spcowner)) FROM pg_tablespace
  UNION ALL SELECT 'foreign-server', srvname::text, coalesce(srvacl,acldefault('S',srvowner)) FROM pg_foreign_server
  UNION ALL SELECT 'foreign-wrapper', fdwname::text, coalesce(fdwacl,acldefault('F',fdwowner)) FROM pg_foreign_data_wrapper
  UNION ALL SELECT 'large-object', oid::text, coalesce(lomacl,acldefault('L',lomowner)) FROM pg_largeobject_metadata
  UNION ALL SELECT 'parameter', parname::text, paracl FROM pg_parameter_acl
  UNION ALL SELECT 'default', jsonb_build_array(pg_get_userbyid(d.defaclrole),n.nspname,d.defaclobjtype)::text,d.defaclacl
    FROM pg_default_acl d LEFT JOIN pg_namespace n ON n.oid=d.defaclnamespace
), effective_acl AS (
  SELECT jsonb_build_array(o.kind,o.name,pg_get_userbyid(a.grantor),
    CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END,
    a.privilege_type,a.is_grantable)::text AS item, a.is_grantable
  FROM acl_objects o CROSS JOIN LATERAL aclexplode(o.acl) a CROSS JOIN class CROSS JOIN candidate
  WHERE a.grantee IN (0,class.oid,candidate.oid)
), edges AS (
  SELECT jsonb_build_array(pg_get_userbyid(m.roleid),pg_get_userbyid(m.member),pg_get_userbyid(m.grantor),
    m.admin_option,m.inherit_option,m.set_option)::text AS item
  FROM pg_auth_members m CROSS JOIN candidate CROSS JOIN class
  WHERE m.roleid IN (candidate.oid,class.oid) OR m.member IN (candidate.oid,class.oid)
)
SELECT current_user=c.rolname AND session_user=current_user AND current_database()='postgres'
    AND NOT pg_is_in_recovery() AND current_setting('server_version_num')::int / 10000=17
    AND current_setting('transaction_read_only')='on'
    AND $3=ANY(regexp_split_to_array(current_setting('cluster_name'),'[^a-z0-9]+')) AS primary_session,
  (c.rolvaliduntil IS NULL OR c.rolvaliduntil='infinity'::timestamptz)
    AND NOT EXISTS (SELECT FROM pg_shdepend WHERE refclassid='pg_authid'::regclass AND refobjid=c.oid)
    AND NOT EXISTS (SELECT FROM pg_default_acl WHERE defaclrole IN (a.oid,c.oid))
    AND pg_has_role(c.oid,a.oid,'USAGE')
    AND NOT EXISTS (SELECT FROM pg_roles r WHERE r.oid<>c.oid
      AND (pg_has_role(c.oid,r.oid,'SET') OR (r.oid<>a.oid AND pg_has_role(c.oid,r.oid,'MEMBER'))))
    AND NOT EXISTS (SELECT FROM pg_auth_members WHERE roleid=c.oid
      AND NOT (member='postgres'::regrole AND admin_option AND NOT inherit_option AND NOT set_option))
    AS candidate_boundary,
  has_database_privilege(c.oid,current_database(),'CONNECT')
    AND EXISTS (SELECT FROM pg_auth_members WHERE roleid=a.oid AND member='postgres'::regrole
      AND admin_option AND NOT inherit_option AND NOT set_option)
    AND NOT EXISTS (SELECT FROM pg_auth_members m WHERE m.roleid=a.oid AND NOT (
      (m.member='postgres'::regrole AND m.admin_option AND NOT m.inherit_option AND NOT m.set_option)
      OR (m.member=c.oid AND m.grantor='postgres'::regrole AND m.inherit_option AND NOT m.set_option AND NOT m.admin_option)
      OR ($2='lythaus_admin' AND pg_get_userbyid(m.member)='pscale_api_1rggg2c6gwtc'
        AND m.grantor='postgres'::regrole AND m.inherit_option AND NOT m.set_option AND NOT m.admin_option)))
    AND NOT EXISTS (SELECT FROM pg_user_mappings WHERE umuser=0)
    AND NOT EXISTS (SELECT FROM pg_class rel JOIN pg_namespace n ON n.oid=rel.relnamespace
      CROSS JOIN unnest(ARRAY['TRUNCATE','TRIGGER','MAINTAIN']) priv
      WHERE (n.nspname,rel.relname) IN (('identity','users'),('identity','admin_memberships'),('system','audit_events'))
        AND has_table_privilege(c.oid,rel.oid,priv))
    AND ($2 NOT IN ('lythaus_admin','lythaus_production_admin') OR NOT has_any_column_privilege(c.oid,'identity.users','INSERT'))
    AND ($2<>'lythaus_runtime' OR NOT has_any_column_privilege(c.oid,(SELECT hold.oid FROM pg_class hold JOIN pg_namespace n
      ON n.oid=hold.relnamespace WHERE n.nspname='privacy' AND hold.relname='legal_holds'),'SELECT'))
    AND NOT EXISTS (SELECT FROM pg_database d WHERE has_database_privilege(c.oid,d.oid,'CREATE'))
    AND NOT EXISTS (SELECT FROM pg_namespace n WHERE has_schema_privilege(c.oid,n.oid,'CREATE'))
    AND NOT EXISTS (SELECT FROM effective_acl WHERE is_grantable)
    AND NOT EXISTS (SELECT FROM pg_shdepend d WHERE d.refclassid='pg_authid'::regclass AND d.refobjid=a.oid
      AND (d.deptype<>'a' OR d.dbid NOT IN (0,(SELECT oid FROM pg_database WHERE datname=current_database()))))
    AS class_boundary,
  (SELECT encode(sha256(convert_to(string_agg(item,E'\n' ORDER BY item COLLATE "C"),'UTF8')),'hex') FROM effective_acl) AS grant_sha256,
  (SELECT encode(sha256(convert_to(string_agg(item,E'\n' ORDER BY item COLLATE "C"),'UTF8')),'hex') FROM edges) AS graph_sha256
FROM candidate c CROSS JOIN class a;
