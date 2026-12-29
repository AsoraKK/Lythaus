import pg from 'pg';
import { qualifyChild } from '../ci/one-cutover-recovery-native.mjs';
import { APPLICATION_SCHEMAS } from '../ci/product-integrity-schema-contract.mjs';
import { check, nativeClientOptions, writtenFacts } from './native-integrity.mjs';
import { inspectNativeSnapshot, qualifyBranchReader } from './new-core-snapshot.mjs';

const minute=60_000;
const base='/organizations/lythaus/databases/lythaus-new-core/branches/';

// Check effective authority inside the verified, read-only snapshot, before
// touching any application data. A provider role name alone is insufficient.
async function authorizeReader(db,role) {
  const {rows:[rights]}=await db.query(`SELECT session_user=$1 AND session_user=current_user
    AND current_setting('transaction_read_only')='on' AND r.rolcanlogin
    AND NOT (r.rolsuper OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication OR r.rolbypassrls)
    AND pg_has_role(r.oid,'pg_read_all_data','USAGE') AND NOT pg_has_role(r.oid,'pg_write_all_data','SET')
    AND NOT EXISTS (SELECT 1 FROM pg_auth_members m JOIN pg_roles parent ON parent.oid=m.roleid
      WHERE m.member=r.oid AND (parent.rolname <> 'pg_read_all_data' OR m.admin_option))
    AND NOT has_database_privilege(current_database(),'CREATE')
    AND NOT EXISTS (SELECT 1 FROM pg_namespace n WHERE n.nspname=ANY($2)
      AND has_schema_privilege(n.oid,'CREATE'))
    AND NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON c.relnamespace=n.oid
      WHERE n.nspname=ANY($2) AND CASE WHEN c.relkind='S' THEN has_sequence_privilege(c.oid,'USAGE,UPDATE')
        WHEN c.relkind IN ('r','p','v','f') THEN has_any_column_privilege(c.oid,'INSERT,UPDATE,REFERENCES')
          OR has_table_privilege(c.oid,'DELETE,TRUNCATE,TRIGGER')
        ELSE false END)
    AS qualified FROM pg_roles r WHERE r.rolname=session_user`,[role,APPLICATION_SCHEMAS]);
  check(rights?.qualified===true,'child_authority');
}

// The caller verifies the protected dispatch. readRole is an authenticated
// GET restricted to the single temporary child role, never the source reader.
export async function captureWrittenChild({plan,backup,child,roleId,connectionString,readRole},
  {now=Date.now,createClient=options=>new pg.Client(options),inspectSnapshot=inspectNativeSnapshot}={}) {
  let stage='scope';
  try {
    const {start,end,run,name}=plan;
    check(Number.isSafeInteger(start) && end===start+120*minute
      && name==='clean-native-'+new Date(start).toISOString().slice(0,10).replaceAll('-','')+'-a'
      && typeof run==='string' && /^[1-9]\d{0,15}$/.test(run)
      && typeof roleId==='string' && /^[a-z0-9]{12}$/.test(roleId),'child_scope');
    const {childId,created,started,completed}=qualifyChild(plan,backup,child);
    const first=now(),deadline=start+60*minute;
    check(Date.parse(started)<=Date.parse(completed) && Date.parse(created)<=first && first<deadline,'child_time');
    const role='pscale_api_'+roleId;
    const options=nativeClientOptions(connectionString,childId,role);
    const read=async()=>{
      const row=await readRole(base+name+'/roles/'+roleId);
      const at=now();
      check(qualifyBranchReader(row,roleId,run,at,{id:childId,name})===role
        && row.branch.deleted_at===null && (!Object.hasOwn(row,'drop_failed') || row.drop_failed===null)
        && (!Object.hasOwn(row,'access_host_url') || row.access_host_url===options.host)
        && Array.isArray(row.inherited_roles) && Date.parse(row.created_at)>=Date.parse(created)
        && at>=first && at<=deadline,'child_reader');
      return {created:row.created_at,expires:row.expires_at,at};
    };
    stage='reader';
    const before=await read();
    // The per-statement limit does not bound a full inventory of 102 tables.
    // Reserve the connection timeout before starting a PostgreSQL 17 transaction.
    const budget=Math.min(2*minute,deadline-before.at-options.connectionTimeoutMillis,
      Date.parse(before.expires)-before.at-options.connectionTimeoutMillis);
    check(Number.isSafeInteger(budget) && budget>0,'child_budget');
    options.options+=' -c transaction_timeout='+budget;
    stage='snapshot';
    const client=createClient(options);
    let disconnected=false,authorized=false,result;
    client.on('error',()=>{disconnected=true;});
    try {
      await client.connect();
      result=await inspectSnapshot(client,{branch:childId,role},writtenFacts,async db=>{
        await authorizeReader(db,role);
        check(now()<deadline,'child_time');
        authorized=true;
      });
    } finally {
      await client.end();
    }
    check(authorized && !disconnected && result.tables===102,'child_snapshot');
    stage='recheck';
    const after=await read(),snapshot=Date.parse(result.snapshotAt);
    check(after.created===before.created && after.expires===before.expires
      && snapshot>=before.at && snapshot<=after.at && after.at-snapshot<2*minute,'child_freshness');
    return {marker:{...result,branch:childId},observedAt:new Date(after.at).toISOString(),roleId};
  } catch {
    // Database and provider errors can include private URLs, SQL or row data.
    throw Error('native_child_'+stage);
  }
}
