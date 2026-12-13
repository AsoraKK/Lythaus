WITH relations AS (
  SELECT c.*, n.nspname AS ns FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname=ANY($1::text[]) AND c.relkind IN ('r','p','v','m','S','f')
), types AS (
  SELECT t.*, n.nspname AS ns FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace
  WHERE n.nspname=ANY($1::text[])
), facts(item) AS (
  SELECT jsonb_build_array('relation',ns,relname,relkind,relpersistence,relrowsecurity,relforcerowsecurity,
    relreplident,pg_get_partkeydef(oid),pg_get_expr(relpartbound,oid),
    CASE WHEN relkind IN ('v','m') THEN pg_get_viewdef(oid,false) END)
  FROM relations
  UNION ALL
  SELECT jsonb_build_array('column',r.ns,r.relname,row_number() OVER (PARTITION BY r.oid ORDER BY a.attnum),
    a.attname,format_type(a.atttypid,a.atttypmod),a.attnotnull,a.attidentity,a.attgenerated,
    a.attcollation::regcollation::text,pg_get_expr(d.adbin,d.adrelid))
  FROM relations r JOIN pg_attribute a ON a.attrelid=r.oid AND a.attnum>0 AND NOT a.attisdropped
  LEFT JOIN pg_attrdef d ON d.adrelid=r.oid AND d.adnum=a.attnum
  UNION ALL
  SELECT jsonb_build_array('constraint',r.ns,r.relname,c.conname,c.convalidated,pg_get_constraintdef(c.oid,false))
  FROM relations r JOIN pg_constraint c ON c.conrelid=r.oid
  UNION ALL
  SELECT jsonb_build_array('index',r.ns,r.relname,pg_get_indexdef(i.indexrelid),i.indisvalid,
    i.indisready,i.indislive,i.indisreplident,i.indisclustered)
  FROM relations r JOIN pg_index i ON i.indrelid=r.oid
  UNION ALL
  SELECT jsonb_build_array('routine',n.nspname,p.proname,pg_get_function_identity_arguments(p.oid),pg_get_functiondef(p.oid))
  FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname=ANY($1::text[]) AND p.prokind IN ('f','p','w')
  UNION ALL
  SELECT jsonb_build_array('trigger',r.ns,r.relname,t.tgenabled,pg_get_triggerdef(t.oid,false))
  FROM relations r JOIN pg_trigger t ON t.tgrelid=r.oid AND NOT t.tgisinternal
  UNION ALL
  SELECT jsonb_build_array('internal-trigger-mode',r.ns,r.relname,c.conname,t.tgfoid::regprocedure::text,t.tgtype,t.tgenabled)
  FROM relations r JOIN pg_trigger t ON t.tgrelid=r.oid AND t.tgisinternal AND t.tgenabled<>'O'
  LEFT JOIN pg_constraint c ON c.oid=t.tgconstraint
  UNION ALL
  SELECT jsonb_build_array('policy',r.ns,r.relname,p.polname,p.polcmd,p.polpermissive,
    ARRAY(SELECT (CASE WHEN id=0 THEN 'PUBLIC' ELSE pg_get_userbyid(id)::text END) COLLATE "C"
          FROM unnest(p.polroles) id ORDER BY 1),
    pg_get_expr(p.polqual,p.polrelid),pg_get_expr(p.polwithcheck,p.polrelid))
  FROM relations r JOIN pg_policy p ON p.polrelid=r.oid
  UNION ALL
  SELECT jsonb_build_array('sequence',r.ns,r.relname,s.seqtypid::regtype::text,s.seqstart,s.seqincrement,
    s.seqmin,s.seqmax,s.seqcache,s.seqcycle)
  FROM relations r JOIN pg_sequence s ON s.seqrelid=r.oid
  UNION ALL
  SELECT jsonb_build_array('sequence-owner-column',r.ns,r.relname,d.deptype,d.refobjid::regclass::text,a.attname)
  FROM relations r JOIN pg_depend d ON d.classid='pg_class'::regclass AND d.objid=r.oid
    AND d.refclassid='pg_class'::regclass AND d.refobjsubid>0 AND d.deptype IN ('a','i')
  JOIN pg_attribute a ON a.attrelid=d.refobjid AND a.attnum=d.refobjsubid WHERE r.relkind='S'
  UNION ALL
  SELECT jsonb_build_array('parent',r.ns,r.relname,i.inhseqno,i.inhparent::regclass::text,i.inhdetachpending)
  FROM relations r JOIN pg_inherits i ON i.inhrelid=r.oid
  UNION ALL
  SELECT jsonb_build_array('enum',t.ns,t.typname,array_agg(e.enumlabel ORDER BY e.enumsortorder))
  FROM types t JOIN pg_enum e ON e.enumtypid=t.oid GROUP BY t.ns,t.typname
  UNION ALL
  SELECT jsonb_build_array('domain',t.ns,t.typname,format_type(t.typbasetype,t.typtypmod),t.typnotnull,
    t.typdefault,c.conname,c.convalidated,pg_get_constraintdef(c.oid,false))
  FROM types t LEFT JOIN pg_constraint c ON c.contypid=t.oid WHERE t.typtype='d'
)
SELECT encode(sha256(convert_to(string_agg(item::text,E'\n' ORDER BY item::text COLLATE "C"),'UTF8')),'hex') AS digest FROM facts
