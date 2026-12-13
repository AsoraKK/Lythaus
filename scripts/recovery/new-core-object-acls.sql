WITH namespaces AS (
  SELECT * FROM pg_namespace WHERE nspname = ANY($1)
), relations AS (
  SELECT c.*, n.nspname FROM pg_class c JOIN namespaces n ON n.oid = c.relnamespace
  WHERE c.relkind IN ('r','p','v','m','f','S')
), objects(identity, owner_id, acl) AS (
  SELECT jsonb_build_array('schema', nspname), nspowner, coalesce(nspacl, acldefault('n', nspowner))
  FROM namespaces
  UNION ALL
  SELECT jsonb_build_array('relation', nspname, relname, relkind), relowner,
    coalesce(relacl, acldefault(CASE WHEN relkind = 'S' THEN 's' ELSE 'r' END::"char", relowner))
  FROM relations
  UNION ALL
  SELECT jsonb_build_array('column', r.nspname, r.relname, a.attname), r.relowner, a.attacl
  FROM relations r JOIN pg_attribute a ON a.attrelid = r.oid
  WHERE a.attnum > 0 AND NOT a.attisdropped
  UNION ALL
  SELECT jsonb_build_array('routine', n.nspname, p.proname, p.prokind, pg_get_function_identity_arguments(p.oid)),
    p.proowner, coalesce(p.proacl, acldefault('f', p.proowner))
  FROM pg_proc p JOIN namespaces n ON n.oid = p.pronamespace
  UNION ALL
  SELECT jsonb_build_array('type', n.nspname, t.typname), t.typowner, coalesce(t.typacl, acldefault('T', t.typowner))
  FROM pg_type t JOIN namespaces n ON n.oid = t.typnamespace
  WHERE t.typelem = 0 AND (t.typrelid = 0 OR EXISTS (SELECT FROM pg_class c WHERE c.oid=t.typrelid AND c.relkind='c'))
  UNION ALL
  SELECT jsonb_build_array('schema-default', n.nspname, pg_get_userbyid(d.defaclrole), d.defaclobjtype),
    d.defaclrole, d.defaclacl
  FROM pg_default_acl d JOIN namespaces n ON n.oid = d.defaclnamespace
), entries AS (
  SELECT jsonb_build_array(o.identity, pg_get_userbyid(o.owner_id),
    CASE WHEN a.privilege_type IS NOT NULL THEN jsonb_build_array(pg_get_userbyid(a.grantor),
      CASE WHEN a.grantee <> 0 THEN pg_get_userbyid(a.grantee) END, a.privilege_type, a.is_grantable) END)::text AS entry
  FROM objects o LEFT JOIN LATERAL aclexplode(o.acl) a ON true
)
SELECT encode(sha256(convert_to(string_agg(entry, E'\n' ORDER BY entry COLLATE "C"), 'UTF8')), 'hex') AS digest
FROM entries
