-- All effective ACL entries in this database's catalogs, including shared objects
-- and PUBLIC defaults. Run only on the independently verified read-only primary.
WITH acl_objects(kind, name, acl) AS (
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
), entries AS (
  SELECT o.kind, o.name, pg_get_userbyid(a.grantor) AS grantor,
    CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END AS grantee,
    a.privilege_type AS privilege, a.is_grantable AS grantable
  FROM acl_objects o CROSS JOIN LATERAL aclexplode(o.acl) a
), inventory AS (
  SELECT *, jsonb_build_array(kind,name,grantor,grantee,privilege,grantable)::text AS item FROM entries
)
SELECT encode(sha256(convert_to(string_agg(item,E'\n' ORDER BY item COLLATE "C"),'UTF8')),'hex') AS full_sha256,
  encode(sha256(convert_to(string_agg(item,E'\n' ORDER BY item COLLATE "C")
    FILTER (WHERE grantee <> 'lythaus_production_admin'),'UTF8')),'hex') AS projected_sha256,
  coalesce(jsonb_agg(jsonb_build_array(kind,name,grantor,grantee,privilege,grantable) ORDER BY item COLLATE "C")
    FILTER (WHERE grantee='lythaus_production_admin'),'[]'::jsonb) AS additions,
  (SELECT encode(sha256(convert_to(string_agg(planned,E'\n' ORDER BY planned COLLATE "C"),'UTF8')),'hex')
   FROM (SELECT item AS planned FROM inventory UNION ALL SELECT value::text FROM jsonb_array_elements($1::jsonb)) future)
    AS forecast_sha256
FROM inventory;
