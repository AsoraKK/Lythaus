import { createHash } from 'node:crypto';
import { capacityLogins } from './new-core-physical-capacity-budget.mjs';
import { APPLICATION_SCHEMAS } from './product-integrity-schema-contract.mjs';
import { additions } from './new-core-admin-actions-sql.mjs';
import { waitlistDelta } from './new-core-admin-waitlist-sql.mjs';
import { requirements } from './new-core-service-session-inputs.mjs';

const groups={admin:'lythaus_production_admin',runtime:'lythaus_runtime',jobs:'lythaus_jobs',
  privacy:'lythaus_privacy',coordinator:'lythaus_auth_acceptance'};
const required=[
  ...[...additions,...waitlistDelta].map(([type,object,,,action])=>['admin',type,object,action]),
  ...requirements.flatMap(({schema,relation,columns})=>Object.entries(columns).flatMap(([action,cols])=>
    cols.map(col=>['runtime','column',schema+'.'+relation+'.'+col,action]))),
  ...['id','created_at','purpose','state'].map(col=>['jobs','column','system.transactional_email_outbox.'+col,'SELECT']),
  ['privacy','column','privacy.legal_holds.active','SELECT'],
  ['coordinator','column','system.production_auth_acceptance_runs.id','SELECT'],
];
const inventory=`WITH subjects AS (
 SELECT service, r.oid AS who, g.oid AS expected
 FROM jsonb_to_recordset($1::jsonb) AS m(service text,login text,grp text)
 JOIN pg_roles r ON r.rolname=m.login AND r.rolcanlogin
 JOIN pg_roles g ON g.rolname=m.grp WHERE pg_has_role(r.oid,g.oid,'USAGE')
), ns AS (SELECT oid,nspname::text AS label FROM pg_namespace WHERE nspname=ANY($2::text[])),
objects AS (SELECT c.oid, c.relkind, n.label||'.'||c.relname AS label
 FROM pg_class c JOIN ns n ON n.oid=c.relnamespace WHERE c.relkind IN ('r','v','p','m','f','S')),
matrix AS (
 SELECT service,'schema' AS kind,n.label AS object,op,has_schema_privilege(who,n.oid,op) AS actual,
 has_schema_privilege(expected,n.oid,op) AS reviewed FROM subjects CROSS JOIN ns n CROSS JOIN unnest(ARRAY['USAGE','CREATE']) op
 UNION ALL
 SELECT service,'relation',o.label,op,has_table_privilege(who,o.oid,op),has_table_privilege(expected,o.oid,op)
 FROM subjects CROSS JOIN objects o CROSS JOIN unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) op
 WHERE o.relkind<>'S'
 UNION ALL
 SELECT service,'column',o.label||'.'||a.attname,op,
 has_column_privilege(who,o.oid,a.attnum,op),has_column_privilege(expected,o.oid,a.attnum,op)
 FROM objects o JOIN pg_attribute a ON a.attrelid=o.oid AND a.attnum>0 AND NOT a.attisdropped
 CROSS JOIN subjects CROSS JOIN unnest(ARRAY['SELECT','INSERT','UPDATE','REFERENCES']) op WHERE o.relkind<>'S'
 UNION ALL
 SELECT service,'sequence',o.label,op,has_sequence_privilege(who,o.oid,op),has_sequence_privilege(expected,o.oid,op)
 FROM subjects CROSS JOIN objects o CROSS JOIN unnest(ARRAY['USAGE','SELECT','UPDATE']) op WHERE o.relkind='S'
 UNION ALL
 SELECT service,'function',p.oid::regprocedure::text,'EXECUTE',has_function_privilege(who,p.oid,'EXECUTE'),
 has_function_privilege(expected,p.oid,'EXECUTE')
 FROM ns n JOIN pg_proc p ON p.pronamespace=n.oid CROSS JOIN subjects
)
SELECT service,kind,object,op,actual,reviewed FROM matrix
WHERE actual OR reviewed OR (kind='schema' AND op='USAGE') ORDER BY service,kind,object,op`;

export async function compareAccess(client) {
  const logins=capacityLogins();
  const subjects=Object.entries(groups).map(([service,grp])=>({service,grp,login:logins[service]}));
  const {rows}=await client.query(inventory,[JSON.stringify(subjects),[...APPLICATION_SCHEMAS]]);
  const effective=new Set(rows.filter(r=>r.actual).map(r=>[r.service,r.kind,r.object,r.op].join(':')));
  const missing=required.filter(key=>!effective.has(key.join(':')));
  const drift=rows.filter(r=>r.actual!==r.reviewed).map(r=>[r.service,r.kind,r.object,r.op,r.actual?'excess':'missing']);
  const roles=Object.keys(groups).filter(s=>!rows.some(r=>r.service===s));
  const safety=rows.filter(r=>{
    if(!r.actual) return false;
    const rel=r.object.split('.').slice(0,2).join('.');
    return r.op==='TRUNCATE' || r.op==='CREATE'
      || r.object.startsWith('identity.bootstrap_first_administrator(')
      || rel==='system.audit_events' && (r.op==='UPDATE' || r.op==='DELETE' && r.service!=='privacy')
      || rel==='identity.admin_memberships' && (['UPDATE','INSERT'].includes(r.op) || r.op==='DELETE' && r.service!=='privacy')
      || ['identity.users','privacy.legal_holds'].includes(rel) && r.op==='DELETE'
      || r.object==='identity.email_credentials.password_hash' && r.op==='SELECT' && !['runtime','jobs'].includes(r.service);
  });
  return {rolesMissing:roles,missing,drift,safety,entries:rows.length,grants:[...effective].sort(),
    matrixSha256:createHash('sha256').update(JSON.stringify(rows)).digest('hex')};
}
