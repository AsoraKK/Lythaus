-- Qualify a newly delivered provider login, before any application grants.
WITH candidate AS (SELECT * FROM pg_roles WHERE rolname=$1),
app AS (SELECT oid FROM pg_namespace WHERE nspname=ANY($3::text[]))
SELECT current_user=c.rolname AND session_user=current_user AND current_database()='postgres'
    AND current_setting('server_version_num')::integer / 10000=17 AND NOT pg_is_in_recovery()
    AND current_setting('transaction_read_only')='on' AND current_setting('transaction_isolation')='repeatable read'
    AND $2=ANY(regexp_split_to_array(current_setting('cluster_name'),'[^a-z0-9]+')) AS primary_session,
  c.rolcanlogin AND NOT (c.rolsuper OR c.rolbypassrls OR c.rolcreatedb OR c.rolcreaterole OR c.rolreplication)
    AND (c.rolvaliduntil IS NULL OR c.rolvaliduntil='infinity'::timestamptz)
    AND NOT EXISTS (SELECT FROM pg_roles other WHERE other.oid<>c.oid AND pg_has_role(c.oid,other.oid,'MEMBER'))
    AND NOT EXISTS (SELECT FROM pg_auth_members WHERE roleid=c.oid AND NOT
      (member='postgres'::regrole AND admin_option AND NOT inherit_option AND NOT set_option))
    AND NOT EXISTS (SELECT FROM pg_shdepend WHERE refclassid='pg_authid'::regclass AND refobjid=c.oid)
    AND NOT EXISTS (SELECT FROM pg_default_acl WHERE defaclrole=c.oid)
    AND NOT EXISTS (SELECT FROM pg_db_role_setting WHERE setrole=c.oid)
    AND NOT EXISTS (SELECT FROM pg_user_mappings WHERE umuser IN (0,c.oid)) AS clean_login,
  NOT EXISTS (SELECT FROM pg_database db WHERE has_database_privilege(c.oid,db.oid,'CREATE'))
    AND NOT EXISTS (SELECT FROM pg_namespace n WHERE has_schema_privilege(c.oid,n.oid,'CREATE'))
    AND NOT EXISTS (SELECT FROM pg_class rel JOIN app ON app.oid=rel.relnamespace
      WHERE rel.relkind IN ('r','p','v','m','f') AND
        (has_any_column_privilege(c.oid,rel.oid,'SELECT,INSERT,UPDATE,REFERENCES')
        OR has_table_privilege(c.oid,rel.oid,'DELETE,TRUNCATE,TRIGGER,MAINTAIN')))
    AND NOT EXISTS (SELECT FROM pg_class seq JOIN app ON app.oid=seq.relnamespace
      WHERE CASE WHEN seq.relkind='S' THEN has_sequence_privilege(c.oid,seq.oid,'USAGE,SELECT,UPDATE') ELSE false END)
    AND NOT EXISTS (SELECT FROM pg_proc f JOIN app ON app.oid=f.pronamespace
      WHERE has_function_privilege(c.oid,f.oid,'EXECUTE')) AS no_application_authority
FROM candidate c;
