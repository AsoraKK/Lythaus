import { createHash } from 'node:crypto';
import pg from 'pg';
import { inspectNativeSnapshot } from './new-core-snapshot.mjs';
import { APPLICATION_SCHEMAS,canonicalReleaseSchemaContract } from '../ci/product-integrity-schema-contract.mjs';
import { branchQualifiedDatabaseTarget } from '../ci/planetscale-0021-target-identity.mjs';
import { TARGET } from '../ci/lythaus-new-core-isolation-review.mjs';

export const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const check=(ok,code)=>{if(!ok)throw Error('native_'+code);};
const administrator=`
  (SELECT count(*) FROM identity.admin_memberships)=1
  AND EXISTS (SELECT FROM identity.admin_memberships m JOIN identity.users u ON u.id=m.user_id
    WHERE m.role='administrator' AND m.active AND m.revoked_at IS NULL AND octet_length(m.access_subject_hmac)=32
      AND u.status='locked' AND u.deleted_at IS NULL)`;
const initial=`
  AND (SELECT count(*) FROM identity.users)=1
  AND NOT EXISTS (SELECT FROM identity.contact_emails)
  AND NOT EXISTS (SELECT FROM identity.provider_links)
  AND NOT EXISTS (SELECT FROM identity.email_credentials)
  AND NOT EXISTS (SELECT FROM identity.auth_sessions)
  AND NOT EXISTS (SELECT FROM identity.refresh_token_families)
  AND NOT EXISTS (SELECT FROM identity.email_verification_tokens)
  AND NOT EXISTS (SELECT FROM identity.password_reset_tokens)
  AND NOT EXISTS (SELECT FROM system.transactional_email_outbox)
  AND NOT EXISTS (SELECT FROM system.outbox_events)
  AND NOT EXISTS (SELECT FROM system.production_auth_acceptance_runs)
  AND NOT EXISTS (SELECT FROM system.production_auth_acceptance_events)
  AND NOT EXISTS (SELECT FROM marketing.waitlist_signups)
  AND NOT EXISTS (SELECT FROM privacy.export_manifests)
  AND NOT EXISTS (SELECT FROM media.objects)
  AND NOT EXISTS (SELECT FROM media.upload_sessions)`;
const consistency=`
  AND NOT EXISTS (SELECT FROM pg_prepared_xacts WHERE database=current_database())
  AND NOT EXISTS (SELECT FROM pg_locks l JOIN pg_class c ON c.oid=l.relation
    JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=ANY($1)
    AND l.pid<>pg_backend_pid() AND l.granted AND l.mode NOT IN ('AccessShareLock','RowShareLock'))
  AND NOT EXISTS (SELECT FROM pg_index i JOIN pg_class c ON i.indrelid=c.oid JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname=ANY($1) AND NOT (i.indisvalid AND i.indisready AND i.indislive))
  AND NOT EXISTS (SELECT FROM pg_constraint x JOIN pg_namespace n ON n.oid=x.connamespace
    WHERE n.nspname=ANY($1) AND NOT x.convalidated AND (n.nspname,x.conname) NOT IN
      (('identity','provider_links_email_only'),('identity','contact_emails_source_provider_current'),
       ('social','reactions_type_check')))
  AND NOT EXISTS (SELECT FROM social.reactions WHERE reaction_type NOT IN ('like','insightful','support')) AS ok`;

const structure=[
  `SELECT n.nspname,c.relname,c.relkind,c.relrowsecurity,c.relforcerowsecurity,c.relreplident,
    CASE WHEN c.relkind='v' THEN pg_get_viewdef(c.oid) WHEN c.relkind='i' THEN pg_get_indexdef(c.oid) END AS definition
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=ANY($1)`,
  `SELECT n.nspname,c.relname,a.attnum,a.attname,format_type(a.atttypid,a.atttypmod),a.attnotnull,a.attidentity,
    a.attgenerated,pg_get_expr(d.adbin,d.adrelid) FROM pg_attribute a JOIN pg_class c ON a.attrelid=c.oid
    JOIN pg_namespace n ON n.oid=c.relnamespace LEFT JOIN pg_attrdef d ON d.adrelid=c.oid AND d.adnum=a.attnum
    WHERE a.attnum>0 AND NOT a.attisdropped AND n.nspname=ANY($1)`,
  `SELECT n.nspname,x.conname,x.conrelid::regclass::text,pg_get_constraintdef(x.oid)
    FROM pg_constraint x JOIN pg_namespace n ON n.oid=x.connamespace WHERE n.nspname=ANY($1)`,
  `SELECT n.nspname,pg_get_functiondef(p.oid) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname=ANY($1) AND p.prokind IN ('f','p')`,
  `SELECT pg_get_triggerdef(t.oid),t.tgenabled FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
    JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=ANY($1) AND NOT t.tgisinternal`,
  'SELECT * FROM pg_policies WHERE schemaname=ANY($1)',
  'SELECT extname,extversion FROM pg_extension'
];
const permissions=[
  'SELECT nspname,nspowner::regrole::text,nspacl::text FROM pg_namespace WHERE nspname=ANY($1)',
  `SELECT n.nspname,c.relname,c.relowner::regrole::text,c.relacl::text,a.attname,a.attacl::text FROM pg_class c
    JOIN pg_namespace n ON n.oid=c.relnamespace LEFT JOIN pg_attribute a ON a.attrelid=c.oid AND a.attacl IS NOT NULL
    WHERE n.nspname=ANY($1)`,
  `SELECT p.oid::regprocedure::text,p.proowner::regrole::text,p.proacl::text FROM pg_proc p
    JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname=ANY($1)`,
  `SELECT defaclrole::regrole::text,defaclnamespace::regnamespace::text,defaclobjtype,defaclacl::text
    FROM pg_default_acl WHERE starts_with(defaclrole::regrole::text,'lythaus_')`,
  `SELECT rolname,rolsuper,rolinherit,rolcreaterole,rolcreatedb,rolcanlogin,rolreplication,rolbypassrls,rolconfig
    FROM pg_roles WHERE starts_with(rolname,'lythaus_')`,
  `SELECT roleid::regrole::text AS group_name,member::regrole::text AS recipient,admin_option,inherit_option,set_option
    FROM pg_auth_members WHERE starts_with(roleid::regrole::text,'lythaus_') OR starts_with(member::regrole::text,'lythaus_')`,
  `SELECT r.rolname,n.nspname,c.relname,a.attname,has_schema_privilege(r.oid,n.oid,'USAGE'),
    ARRAY(SELECT has_column_privilege(r.oid,c.oid,a.attnum,k) FROM unnest(ARRAY['SELECT','INSERT','UPDATE','REFERENCES']) k),
    ARRAY(SELECT has_table_privilege(r.oid,c.oid,k) FROM unnest(ARRAY['DELETE','TRUNCATE','TRIGGER']) k)
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_attribute a ON a.attrelid=c.oid
    CROSS JOIN pg_roles r WHERE n.nspname=ANY($1) AND c.relkind IN ('r','p','v') AND a.attnum>0 AND NOT a.attisdropped
    AND starts_with(r.rolname,'lythaus_')`
];

async function fingerprint(client,queries) {
  const hashes=[];
  for (const sql of queries) {
    const result=await client.query({text:sql,values:sql.includes('$1')?[APPLICATION_SCHEMAS]:[],rowMode:'array'});
    hashes.push(digest(result.rows.map(digest).sort()));
  }
  return digest(hashes);
}

export const permissionDigest=client=>fingerprint(client,permissions);

export async function beforeDecisionReadDigest(client) {
  const prior=[];
  const columns=['decided_by','outcome','policy_version'];
  const changed=[],effective=[];
  const ledger=['appeal_id','content_id','created_at','effective_at','event_type','explanation_code',
    'id','impact','pillar','policy_version','status','subject_user_id'];
  const listed=[],readable=[];
  for (const sql of permissions) {
    const {rows}=await client.query({text:sql,values:sql.includes('$1')?[APPLICATION_SCHEMAS]:[],rowMode:'array'});
    const projected=[];
    for (const row of rows) {
      if(sql===permissions[1] && row[0]==='trust' && row[1]==='reputation_events') {
        check(row[5]==='{lythaus_runtime=r/lythaus_migrations}','ledger_acl');
        if(!listed.length) projected.push([...row.slice(0,4),null,null]);
        listed.push(row[4]);
        continue;
      }
      if(sql===permissions.at(-1) && row[0]==='lythaus_runtime'
          && row[1]==='trust' && row[2]==='reputation_events' && ledger.includes(row[3])) {
        check(digest(row[5])===digest([true,false,false,false]),'ledger_effective');
        row[5]=[false,false,false,false];
        readable.push(row[3]);
      }
      if (sql===permissions[1] && row[0]==='moderation' && row[1]==='decisions' && columns.includes(row[4])) {
        const acl=row[5];
        const exact=/(^\{|,)lythaus_production_admin=ar\/lythaus_migrations(?=,|\})/;
        check(typeof acl==='string' && exact.test(acl),'decision_acl');
        row[5]=acl.replace(exact,'$1lythaus_production_admin=a/lythaus_migrations');
        changed.push(row[4]);
      }
      if (sql===permissions.at(-1) && row[0]==='lythaus_production_admin'
          && row[1]==='moderation' && row[2]==='decisions' && columns.includes(row[3])) {
        check(digest(row[5])===digest([true,true,false,false]),'decision_effective');
        row[5]=[false,true,false,false];
        effective.push(row[3]);
      }
      projected.push(row);
    }
    prior.push(digest(projected.map(digest).sort()));
  }
  check(digest(listed.sort())===digest(ledger) && digest(readable.sort())===digest(ledger),'ledger_columns');
  check(digest(changed.sort())===digest(columns) && digest(effective.sort())===digest(columns),'decision_columns');
  return digest(prior);
}

async function facts(client,decisionRead=false,written=false) {
  const rows=(await client.query('SELECT version,checksum FROM system.schema_migrations ORDER BY version')).rows;
  const expected=canonicalReleaseSchemaContract({committedOnly:true}).migrations;
  check(rows.length===22 && rows.length===expected.length && rows.every((r,i)=>
    r.version===expected[i].version && r.checksum===expected[i].checksum),'migrations');
  const fields='SELECT '+administrator+(written?'':initial)+consistency;
  check((await client.query(fields,[APPLICATION_SCHEMAS])).rows[0]?.ok===true,'integrity_or_fence');
  const schema=await fingerprint(client,structure),acl=await fingerprint(client,permissions);
  const counts=(await client.query(`SELECT sum(n_tup_ins)::text AS ins,sum(n_tup_upd)::text AS upd,sum(n_tup_del)::text AS del,
    pg_postmaster_start_time() AS boot,(SELECT stats_reset FROM pg_stat_database WHERE datname=current_database()) AS reset
    FROM pg_stat_user_tables WHERE schemaname=ANY($1)`,[APPLICATION_SCHEMAS])).rows[0];
  return {migrations:digest(rows),schema,acl,counts,
    ...(decisionRead===true?{beforeDecisionRead:await beforeDecisionReadDigest(client)}:{})};
}

export async function measure(raw,branch,role,decisionRead=false) {
  return inspectTarget(raw,branch,role,db=>facts(db,decisionRead));
}

export async function measureWrittenPrimary(raw,additionalCheck) {
  return inspectTarget(raw,TARGET.branch,'lythaus_migrations',async db=>{
    const result=await writtenFacts(db);
    if(additionalCheck) await additionalCheck(db,result.effects);
    return result;
  });
}

// Both sides of a written restore must run the same integrity and grants checks.
export async function writtenFacts(db) {
    const current=await facts(db,false,true);
    const {compareAccess,connectionSnapshot}=await import('../ci/new-core-effective-access.mjs');
    const access=await compareAccess(db);
    check(['rolesMissing','missing','drift','safety'].every(k=>access[k].length===0),'effective_access');
    const pressure=await connectionSnapshot(db);
    check(pressure.clients===0 && pressure.prepared===0 && pressure.lock_waiters===0
      && pressure.maximum-pressure.reserved>=43,'client_inventory');
    const {rows:[effects]}=await db.query(`SELECT
      (SELECT count(*)::int FROM identity.users) AS users,
      (SELECT count(*)::int FROM identity.email_credentials) AS credentials,
      (SELECT count(*)::int FROM system.outbox_events WHERE dispatched_at IS NULL) AS outstanding,
      (SELECT count(*)::int FROM privacy.legal_holds WHERE active) AS holds,
      (SELECT count(*)::int FROM media.objects) AS objects,
      (SELECT count(*)::int FROM privacy.export_manifests) AS exports,
      count(*) FILTER (WHERE state='queued')::int AS queued,
      count(*) FILTER (WHERE state='processing' OR provider_error_category='unknown'
        OR (state='queued' AND (attempt_count<>0 OR provider_message_id IS NOT NULL
          OR accepted_at IS NOT NULL OR delivered_at IS NOT NULL)))::int AS ambiguous
      FROM system.transactional_email_outbox`);
    check(effects.ambiguous===0,'uncertain_delivery');
    return {...current,effects,pressure,matrix:access.matrixSha256,entries:access.entries};
}

export function nativeClientOptions(raw,branch,role) {
  const parsed=branchQualifiedDatabaseTarget(raw),password=decodeURIComponent(new URL(raw).password);
  const source=branch===TARGET.branch;
  check(parsed.originFingerprint===TARGET.origin && parsed.branchId===branch && parsed.role===role && password
    && parsed.sqlDatabaseName==='postgres' && parsed.origin.port===5432 && (source ? role==='lythaus_migrations'
    : /^[a-z0-9]{12}$/.test(branch) && branch!=='vqa2g2xc9wsl' && /^pscale_api_[a-z0-9]{12}$/.test(role)),'connection');
  return {host:parsed.origin.host,user:parsed.username,port:5432,database:'postgres',password,
    ssl:{rejectUnauthorized:true,servername:parsed.origin.host,minVersion:'TLSv1.2'},
    options:'-c default_transaction_read_only=on -c search_path=pg_catalog -c row_security=off -c lock_timeout=3000',
    connectionTimeoutMillis:10000,statement_timeout:15000,query_timeout:20000};
}

async function inspectTarget(raw,branch,role,verify) {
  const client=new pg.Client(nativeClientOptions(raw,branch,role));
  let disconnected=false;
  client.on('error',()=>{disconnected=true;});
  try {
    await client.connect();
    const result=await inspectNativeSnapshot(client,{branch,role},verify);
    check(!disconnected && result.tables===102,'tables_or_disconnect');
    return {branch,...result};
  } finally {await client.end();}
}

export function compare(a,b,primary) {
  check(a.branch===TARGET.branch && (primary ? b.branch===a.branch :
    /^[a-z0-9]{12}$/.test(b.branch) && ![a.branch,'vqa2g2xc9wsl'].includes(b.branch)),'branch');
  for (const key of ['migrations','schema','acl']) check(/^[a-f0-9]{64}$/.test(a.facts[key])
    && a.facts[key]===b.facts[key],key+'_drift');
  check(a.tables===102 && a.tables===b.tables && a.sequences===b.sequences && /^[a-f0-9]{64}$/.test(a.inventorySha256)
    && a.inventorySha256===b.inventorySha256,'data_drift');
  if(primary) check(a.facts.counts && digest(a.facts.counts)===digest(b.facts.counts),'writer_activity');
}
