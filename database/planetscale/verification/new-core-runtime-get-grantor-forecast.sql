WITH roles AS (
  SELECT 'lythaus_runtime'::regrole::oid AS permission_group,
         'pscale_api_ewk14m4mlqyx'::regrole::oid AS login
), wanted(ns,rel,cols) AS (VALUES
  ('editorial','publications',ARRAY['id','title','post_id','published_at']),
  ('trust','reward_redemptions',ARRAY['id','user_id','reward_id','reward_level','reward_title','redeemed_at','status'])
), target_columns AS (
  SELECT c.oid AS relation,c.relowner,n.oid AS namespace,a.attnum
  FROM wanted w CROSS JOIN LATERAL unnest(w.cols) u(col)
  JOIN pg_namespace n ON n.nspname=w.ns
  JOIN pg_class c ON c.relnamespace=n.oid AND c.relname=w.rel AND c.relkind='r'
  JOIN pg_attribute a ON a.attrelid=c.oid AND a.attname=u.col AND a.attnum>0 AND NOT a.attisdropped
), editorial AS (
  SELECT oid FROM pg_namespace WHERE nspname='editorial'
)
SELECT
  (SELECT count(*)::int FROM target_columns) AS installed,
  (SELECT count(*)::int FROM target_columns WHERE relowner=current_user::regrole
    AND has_column_privilege(current_user,relation,attnum,'SELECT WITH GRANT OPTION')) AS grantable,
  (SELECT count(*)::int FROM target_columns WHERE has_column_privilege(roles.login,relation,attnum,'SELECT')
    OR has_column_privilege(roles.permission_group,relation,attnum,'SELECT')) AS already_granted,
  has_schema_privilege(current_user,editorial.oid,'USAGE WITH GRANT OPTION') AS can_grant_usage,
  has_schema_privilege(roles.login,'trust','USAGE') AS trust_usage,
  (has_schema_privilege(roles.login,editorial.oid,'USAGE,CREATE')
    OR has_schema_privilege(roles.permission_group,editorial.oid,'USAGE,CREATE')) AS editorial_access,
  EXISTS (SELECT FROM pg_auth_members WHERE member=roles.login AND roleid=roles.permission_group
    AND inherit_option AND NOT set_option AND NOT admin_option) AS scoped_membership,
  (SELECT count(*)::int FROM pg_roles r WHERE r.rolcanlogin AND NOT r.rolsuper
    AND (pg_has_role(r.oid,roles.permission_group,'USAGE') OR pg_has_role(r.oid,roles.permission_group,'SET'))) AS receiving_logins,
  (SELECT count(*)::int FROM pg_class c WHERE c.relnamespace=editorial.oid
    AND CASE WHEN c.relkind IN ('r','p','v','m','f') THEN has_any_column_privilege(roles.login,c.oid,'SELECT,INSERT,UPDATE,REFERENCES')
      OR has_table_privilege(roles.login,c.oid,'DELETE,TRUNCATE,TRIGGER,MAINTAIN') ELSE false END) AS accessible_tables,
  (SELECT count(*)::int FROM pg_proc p WHERE p.pronamespace=editorial.oid
    AND has_function_privilege(roles.login,p.oid,'EXECUTE')) AS callable_routines,
  (SELECT count(*)::int FROM pg_class c WHERE c.relnamespace=editorial.oid
    AND CASE WHEN c.relkind='S' THEN has_sequence_privilege(roles.login,c.oid,'USAGE,SELECT,UPDATE') ELSE false END) AS accessible_sequences,
  (SELECT count(*)::int FROM pg_type t WHERE t.typnamespace=editorial.oid AND t.typrelid=0 AND t.typelem=0
    AND has_type_privilege(roles.login,t.oid,'USAGE')) AS standalone_types
FROM roles CROSS JOIN editorial;
