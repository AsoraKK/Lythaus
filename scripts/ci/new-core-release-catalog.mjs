import { readFileSync } from 'node:fs';
import { expectedDelta } from './new-core-coordinator-view-projection.mjs';
import { capacityLogins } from './new-core-physical-capacity-budget.mjs';
import { relationOid } from './planetscale-migration-reconciliation.mjs';

export const relationsSql = `SELECT CASE c.relkind WHEN 'v' THEN 'VIEW' WHEN 'f' THEN 'FOREIGN'
    WHEN 'm' THEN 'MATERIALIZED VIEW' ELSE 'BASE TABLE' END AS table_type,
    n.nspname AS table_schema,c.relname AS table_name
  FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname=ANY($1::text[]) AND c.relkind IN ('r','p','v','m','f')
  ORDER BY table_type,table_schema,table_name`;

export const columnsSql = `SELECT n.nspname AS table_schema,c.relname AS table_name,
    a.attnum::integer AS ordinal_position,a.attname AS column_name,t.typname AS udt_name,
    CASE WHEN a.attnotnull OR t.typnotnull THEN 'NO' ELSE 'YES' END AS is_nullable,
    COALESCE(pg_catalog.pg_get_expr(d.adbin,d.adrelid),'') AS column_default
  FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
  JOIN pg_catalog.pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped
  JOIN pg_catalog.pg_type t ON t.oid=a.atttypid
  LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid=c.oid AND d.adnum=a.attnum
  WHERE n.nspname=ANY($1::text[]) AND c.relkind IN ('r','p','v','m','f')`;

export const waitlistReads = ['id','email_ciphertext','encryption_key_version','status','source','created_at',
  'retention_hold','invited_at','converted_at','purge_after'];
export const waitlistUpdates = ['status','updated_at','invited_at','converted_at','purge_after'];
export const auditAppends = ['id','actor_id','action','target_type','target_id','reason_code','correlation_id','metadata'];

export async function verifyAdminWaitlist(client,login) {
  const {rows} = await client.query(`WITH scope AS (
    SELECT oid AS human, ${relationOid('marketing.waitlist_signups')} AS list,
      ${relationOid('system.audit_events')} AS audit FROM pg_catalog.pg_roles WHERE rolname=$1
  )
  SELECT has_schema_privilege(human,'marketing','USAGE') AS waitlist_usage,
    (SELECT bool_and(has_column_privilege(human,list,c,'SELECT') IS TRUE) FROM unnest($2::text[]) c) AS list_read,
    (SELECT bool_and(has_column_privilege(human,list,c,'UPDATE') IS TRUE) FROM unnest($3::text[]) c) AS status_transition,
    (SELECT bool_and(has_column_privilege(human,audit,c,'INSERT') IS TRUE) FROM unnest($4::text[]) c) AS audit_append,
    NOT has_table_privilege(human,list,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
      AND NOT has_any_column_privilege(human,list,'INSERT,REFERENCES,SELECT WITH GRANT OPTION,UPDATE WITH GRANT OPTION')
      AND NOT has_table_privilege(human,audit,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
      AND NOT has_any_column_privilege(human,audit,'UPDATE,REFERENCES,INSERT WITH GRANT OPTION')
      AND NOT EXISTS (SELECT FROM pg_attribute WHERE attrelid=list AND attnum>0 AND NOT attisdropped AND
        ((attname<>ALL($2::text[]) AND has_column_privilege(human,list,attnum,'SELECT')) OR
         (attname<>ALL($3::text[]) AND has_column_privilege(human,list,attnum,'UPDATE'))))
      AND NOT EXISTS (SELECT FROM pg_attribute WHERE attrelid=audit AND attnum>0 AND NOT attisdropped
        AND attname<>ALL($4::text[]) AND has_column_privilege(human,audit,attnum,'INSERT')) AS bounded
    FROM scope`,[login,waitlistReads,waitlistUpdates,auditAppends]);
  const failed = ['waitlist_usage','list_read','status_transition','audit_append','bounded']
    .filter(key=>rows.length!==1 || rows[0]?.[key]!==true);
  if (failed.length) throw Error('admin_waitlist_permissions_'+failed.join('_'));
}

export async function verifyAcceptanceBoundary(client,roles) {
  const {admin,coordinator} = capacityLogins();
  if (roles.lythaus_admin!==admin ||
      (Object.hasOwn(roles,'lythaus_auth_acceptance') && roles.lythaus_auth_acceptance!==coordinator)) {
    throw Error('acceptance_login_mismatch');
  }
  const packet = JSON.parse(readFileSync('database/planetscale/proposals/new-core-auth-acceptance-views.json','utf8'));
  const grants = expectedDelta(packet,'lythaus_auth_acceptance').filter(row=>row[0]!=='type');
  const {rows} = await client.query(`WITH required AS (
    SELECT value->>0 AS kind,value->>1 AS object,value->>4 AS privilege
      FROM jsonb_array_elements($3::jsonb)
  ), scope AS (
    SELECT h.oid AS human,d.oid AS dedicated
      FROM pg_roles h,pg_roles d
     WHERE h.rolname=$1 AND d.rolname=$2 AND h.oid<>d.oid AND h.rolcanlogin AND d.rolcanlogin
       AND NOT EXISTS (SELECT FROM pg_roles r WHERE r.oid IN (h.oid,d.oid)
         AND (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls))
       AND pg_has_role(h.oid,'lythaus_production_admin','USAGE')
       AND pg_has_role(d.oid,'lythaus_auth_acceptance','USAGE')
       AND NOT pg_has_role(h.oid,'lythaus_auth_acceptance','MEMBER')
       AND NOT pg_has_role(d.oid,'lythaus_production_admin','MEMBER')
       AND NOT pg_has_role(d.oid,'lythaus_admin','MEMBER')
       AND NOT pg_has_role(h.oid,'lythaus_admin','MEMBER')
  )
  SELECT (SELECT count(*)=76 AND bool_and((CASE kind
    WHEN 'schema' THEN has_schema_privilege(dedicated,object,privilege)
    WHEN 'relation' THEN has_table_privilege(dedicated,object,privilege)
    WHEN 'column' THEN has_column_privilege(dedicated,split_part(object,'.',1)||'.'||split_part(object,'.',2),
      split_part(object,'.',3),privilege) END) IS TRUE) FROM required) AS coordinator_grants,
    NOT EXISTS (SELECT FROM pg_class c WHERE c.relnamespace='system'::regnamespace AND
      (c.relname IN ('production_auth_acceptance_runs','production_auth_acceptance_events')
        OR starts_with(c.relname::text,'acceptance_')) AND c.relkind IN ('r','p','v')
      AND (has_any_column_privilege(human,c.oid,'SELECT,INSERT,UPDATE,REFERENCES')
        OR has_table_privilege(human,c.oid,'DELETE,TRUNCATE,TRIGGER,MAINTAIN'))) AS admin_separated,
    NOT has_column_privilege(human,'system.transactional_email_outbox','provider_message_id','SELECT')
      AND NOT has_any_column_privilege(dedicated,'system.transactional_email_outbox','SELECT,INSERT,UPDATE,REFERENCES')
      AND has_column_privilege(dedicated,'system.acceptance_mail_observations','provider_message_digest','SELECT')
      AND NOT EXISTS (SELECT FROM pg_attribute WHERE attrelid='system.acceptance_mail_observations'::regclass
        AND NOT attisdropped AND attname='provider_message_id') AS delivery_separated
    FROM scope`,[admin,coordinator,JSON.stringify(grants)]);
  if(rows.length!==1 || rows[0].coordinator_grants!==true || rows[0].admin_separated!==true
    || rows[0].delivery_separated!==true) throw Error('dedicated_acceptance_boundary_failed');
}
