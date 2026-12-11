-- Each row probes a single privilege. The caller first checks the independently
-- reviewed ACL and membership fingerprints on this same read-only connection.
WITH relations AS (
  SELECT c.*, n.nspname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname !~ '^pg_(temp|toast)'
    AND c.relkind IN ('r','p','v','m','f','S')
), asserted AS (
  SELECT 'database' AS kind, d.datname::text AS object, a.privilege_type AS privilege,
    has_database_privilege(current_user,d.oid,a.privilege_type) AS actual
  FROM pg_database d CROSS JOIN LATERAL aclexplode(d.datacl) a WHERE a.grantee=$1::text::regrole
  UNION ALL
  SELECT 'schema', n.nspname,a.privilege_type,has_schema_privilege(current_user,n.oid,a.privilege_type)
    FROM pg_namespace n CROSS JOIN LATERAL aclexplode(n.nspacl) a WHERE a.grantee=$1::text::regrole
  UNION ALL
  SELECT CASE WHEN r.relkind='S' THEN 'sequence' ELSE 'table' END,format('%I.%I',r.nspname,r.relname),
    a.privilege_type,CASE WHEN r.relkind='S' THEN has_sequence_privilege(current_user,r.oid,a.privilege_type)
      ELSE has_table_privilege(current_user,r.oid,a.privilege_type) END
    FROM relations r CROSS JOIN LATERAL aclexplode(r.relacl) a WHERE a.grantee=$1::text::regrole
  UNION ALL
  SELECT 'column',format('%I.%I.%I',r.nspname,r.relname,c.attname),a.privilege_type,
    has_column_privilege(current_user,r.oid,c.attnum,a.privilege_type)
    FROM relations r JOIN pg_attribute c ON c.attrelid=r.oid AND c.attnum>0 AND NOT c.attisdropped
    CROSS JOIN LATERAL aclexplode(c.attacl) a WHERE a.grantee=$1::text::regrole
  UNION ALL
  SELECT 'routine',p.oid::regprocedure::text,a.privilege_type,has_function_privilege(current_user,p.oid,a.privilege_type)
    FROM pg_proc p CROSS JOIN LATERAL aclexplode(p.proacl) a WHERE a.grantee=$1::text::regrole
), sensitive AS (
  SELECT format('%I.%I',r.nspname,r.relname) AS object, p.privilege, p.expected,
    CASE WHEN p.privilege IN ('INSERT','UPDATE') THEN has_any_column_privilege(current_user,r.oid,p.privilege)
      ELSE has_table_privilege(current_user,r.oid,p.privilege) END AS actual
  FROM (VALUES
    ('identity','admin_memberships','INSERT',false),('identity','admin_memberships','UPDATE',false),
    ('identity','admin_memberships','DELETE',$1='lythaus_privacy'),('system','audit_events','UPDATE',false),
    ('system','audit_events','DELETE',$1='lythaus_privacy'),('identity','users','DELETE',false),
    ('privacy','legal_holds','DELETE',false)) AS p(ns,rel,privilege,expected)
  JOIN relations r ON (r.nspname,r.relname)=(p.ns,p.rel)
)
SELECT 'reviewed grant' AS category, kind, object, privilege, true AS expected, actual FROM asserted
UNION ALL SELECT 'protected data','table',object,privilege,expected,actual FROM sensitive
UNION ALL SELECT 'protected data','routine','identity.bootstrap_first_administrator','EXECUTE',false,
  has_function_privilege(current_user,(SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='identity' AND p.proname='bootstrap_first_administrator'
      AND oidvectortypes(p.proargtypes)='uuid, bytea, uuid, text'),'EXECUTE')
UNION ALL SELECT 'credential boundary','column','identity.email_credentials.password_hash','SELECT',
  $1 IN ('lythaus_runtime','lythaus_jobs'),has_column_privilege(current_user,
    (SELECT oid FROM relations WHERE nspname='identity' AND relname='email_credentials'),'password_hash','SELECT')
UNION ALL SELECT 'hold boundary','table','privacy.legal_holds','SELECT',$1='lythaus_privacy',
  has_table_privilege(current_user,r.oid,'SELECT') FROM relations r WHERE r.nspname='privacy' AND r.relname='legal_holds'
UNION ALL SELECT 'deletion inventory','table',format('%I.%I',r.nspname,r.relname),p.privilege,
  CASE WHEN p.privilege='TRUNCATE' OR $1<>'lythaus_privacy' THEN false ELSE NULL END,
  has_schema_privilege(current_user,r.relnamespace,'USAGE') AND has_table_privilege(current_user,r.oid,p.privilege)
  FROM relations r CROSS JOIN (VALUES ('DELETE'),('TRUNCATE')) p(privilege) WHERE r.relkind<>'S'
ORDER BY category,kind,object,privilege;
