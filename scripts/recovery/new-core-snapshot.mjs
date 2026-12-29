import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import pg from 'pg';
import { APPLICATION_SCHEMAS } from '../ci/product-integrity-schema-contract.mjs';
import { branchQualifiedDatabaseTarget } from '../ci/planetscale-0021-target-identity.mjs';
import { TARGET } from '../ci/lythaus-new-core-isolation-review.mjs';
import { verifiedOriginIssuers } from '../ci/lythaus-new-core-admin-inputs.mjs';
import { source } from './new-core-source.mjs';

const maxDumpBytes = 80 * 1024 * 1024;
const verifiedProxy = Symbol('verified PlanetScale peer');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const requireResult = (condition, reason) => {
  if (!condition) throw Error('recovery_snapshot_' + reason);
};

export function dumpFromSnapshot({pgBin, environment, snapshot, schemas}) {
  requireResult(/^[0-9A-F]{8}-[0-9A-F]{8}-[0-9]+$/i.test(snapshot), 'snapshot_id');
  requireResult(schemas.length > 0 && schemas.every(schema => APPLICATION_SCHEMAS.includes(schema)), 'schema');
  const args = ['--format=custom', '--no-password', '--strict-names', '--lock-wait-timeout=3s', '--snapshot='+snapshot];
  for (const schema of schemas) args.push('--schema='+schema);
  return new Promise((resolve, reject) => {
    const child = spawn(join(pgBin,'pg_dump'), args, {
      env:environment, stdio:['ignore','pipe','ignore'], windowsHide:true, timeout:90000, killSignal:'SIGKILL',
    });
    const chunks = [];
    let bytes = 0;
    child.stdout.on('data', chunk => {
      bytes += chunk.length;
      if (bytes > maxDumpBytes) child.kill('SIGKILL');
      else chunks.push(chunk);
    });
    child.on('error', () => reject(Error('recovery_snapshot_dump_unavailable')));
    child.on('close', code => {
      if (code !== 0 || bytes > maxDumpBytes) {
        for (const chunk of chunks) chunk.fill(0);
        reject(Error('recovery_snapshot_dump_incomplete'));
        return;
      }
      const dump = Buffer.concat(chunks);
      for (const chunk of chunks) chunk.fill(0);
      resolve(dump);
    });
  });
}

// pg_dump imports this snapshot while the verified reader transaction stays open.
// row_security=off makes PostgreSQL error if it would filter any selected rows.
export async function readSnapshot(client, {role, branch, database, schemas}, dump, peer) {
  return inspect(client,{role,branch,database,schemas},dump,peer);
}

export async function inspectNativeSnapshot(client, {role,branch}, verify, authorize) {
  verifiedOriginIssuers(client.connection.stream,client.host);
  return inspect(client,{role,branch,database:'postgres',schemas:APPLICATION_SCHEMAS},null,verifiedProxy,verify,authorize);
}

async function inspect(client,{role, branch, database, schemas},dump,peer,verify,authorize) {
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  try {
    await client.query("SET LOCAL search_path=pg_catalog; SET LOCAL row_security=off; SET LOCAL TIME ZONE 0");
    const {rows:[session]} = await client.query(`SELECT current_database()=$1 AND session_user=current_user
      AND session_user=$2 AND NOT pg_is_in_recovery() AND current_setting('transaction_read_only')='on'
      AND current_setting('server_version_num')::int / 10000 = 17
      AND $3=ANY(regexp_split_to_array(current_setting('cluster_name'),'[^a-z0-9]+'))
      ${peer===verifiedProxy?'':'AND (SELECT ssl FROM pg_stat_ssl WHERE pid=pg_backend_pid())'} AS verified`, [database,role,branch]);
    requireResult(session?.verified === true, 'source_session');
    if (authorize) await authorize(client);
    const {rows:present} = await client.query('SELECT nspname FROM pg_namespace WHERE nspname=ANY($1) ORDER BY 1',[schemas]);
    requireResult(present.length === schemas.length, 'missing_schema');
    const {rows:relations} = await client.query(`SELECT quote_ident(n.nspname)||'.'||quote_ident(c.relname) AS name, c.relkind AS kind,
      has_schema_privilege(n.oid,'USAGE') AND has_table_privilege(c.oid,'SELECT') AS readable
      FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname=ANY($1) AND c.relkind IN ('r','p','S','m','f')
      ORDER BY n.nspname COLLATE "C",c.relname COLLATE "C"`, [schemas]);
    requireResult(relations.length > 0 && relations.length <= 512 && relations.every(row => row.readable && ['r','p','S'].includes(row.kind)), 'unqualified_relation');
    const {rows:[point]} = await client.query('SELECT pg_export_snapshot() AS snapshot, transaction_timestamp() AS at, pg_current_wal_lsn()::text AS wal');
    const tableHashes = [];
    const sequences = async () => {
      const result = [];
      for (const row of relations.filter(r => r.kind === 'S')) {
        const {rows:[value]} = await client.query('SELECT last_value::text, is_called FROM '+row.name);
        result.push([row.name,value.last_value,value.is_called]);
      }
      return result;
    };
    const before = await sequences();
    for (const row of relations.filter(r => r.kind !== 'S')) {
      const {rows:[aggregate]} = await client.query(`SELECT count(*)::text AS count,
        encode(sha256(convert_to(coalesce(string_agg(h,'' ORDER BY h COLLATE "C"),''),'UTF8')),'hex') AS digest
        FROM (SELECT encode(sha256(convert_to(to_jsonb(r)::text,'UTF8')),'hex') AS h FROM ONLY `+row.name+' r) AS hashes');
      tableHashes.push([row.name,aggregate.count,aggregate.digest]);
    }
    if (verify) {
      const facts=await verify(client);
      requireResult(JSON.stringify(before)===JSON.stringify(await sequences()),'sequence_changed');
      return {snapshotAt:point.at.toISOString(),walLsn:point.wal,
        inventorySha256:hash(JSON.stringify({tableHashes,sequences:before})),tables:tableHashes.length,sequences:before.length,facts};
    }
    const bytes = await dump(point.snapshot);
    requireResult(Buffer.isBuffer(bytes) && bytes.length <= maxDumpBytes && bytes.subarray(0,5).toString()==='PGDMP', 'dump_incomplete');
    try {
      requireResult(JSON.stringify(before) === JSON.stringify(await sequences()), 'sequence_changed');
      return {dump:bytes,dumpSha256:hash(bytes),snapshotAt:point.at.toISOString(),walLsn:point.wal,
        inventorySha256:hash(JSON.stringify({tableHashes,sequences:before})),tables:tableHashes.length,sequences:before.length};
    } catch (error) {
      bytes.fill(0);
      throw error;
    }
  } finally {
    await client.query('ROLLBACK');
  }
}

export function qualifyTemporaryReader(row,roleId,runId,now=Date.now()) {
  return qualifyBranchReader(row,roleId,runId,now,{id:source.branchId,name:'main'});
}

export function qualifyBranchReader(row,roleId,runId,now,branch) {
  const expires=Date.parse(row?.expires_at), created=Date.parse(row?.created_at);
  requireResult(/^[a-z0-9]{12}$/.test(roleId) && /^[1-9]\d{0,17}$/.test(String(runId))
    && row?.type==='BranchRole' && row.id===roleId && row.name==='lythaus-recovery-reader-'+runId
    && row.branch?.id===branch.id && row.branch.name===branch.name && row.database_name==='postgres'
    && row.base_username==='pscale_api_'+roleId && row.username===row.base_username+'.'+branch.id
    && row.ready===true && row.default===false && row.expired===false && row.with_replication===false
    && row.dropped_at===null && row.disabled_at===null && row.deleted_at===null
    && row.inherited_roles?.length===1 && row.inherited_roles[0]==='pg_read_all_data'
    && created<=now && expires>=now+120000 && expires-created<=1800000,'temporary_reader_policy');
  return row.base_username;
}

export async function captureNewCore({connectionString,pgBin,roleId,runId,readRole,now=Date.now()}) {
  const parsed = branchQualifiedDatabaseTarget(connectionString);
  requireResult(/^[a-z0-9]{12}$/.test(roleId) && parsed.branchId === source.branchId && parsed.sqlDatabaseName === 'postgres'
    && parsed.role==='pscale_api_'+roleId
    && parsed.originFingerprint === TARGET.origin,'credential_target');
  const rolePath='/organizations/lythaus/databases/lythaus-new-core/branches/main/roles/'+roleId;
  const readerRole=qualifyTemporaryReader(await readRole(rolePath),roleId,runId,now);
  const url = new URL(connectionString), password = decodeURIComponent(url.password);
  requireResult(password.length>0,'credential');
  const opts = '-c default_transaction_read_only=on -c statement_timeout=90000 -c lock_timeout=3000 -c idle_in_transaction_session_timeout=120000';
  const client = new pg.Client({host:parsed.origin.host,port:parsed.origin.port,database:'postgres',user:parsed.username,password,
    ssl:{rejectUnauthorized:true,servername:parsed.origin.host,minVersion:'TLSv1.2'},options:opts,connectionTimeoutMillis:10000,query_timeout:95000});
  const environment = {PGHOST:parsed.origin.host,PGPORT:String(parsed.origin.port),PGDATABASE:'postgres',PGUSER:parsed.username,
    PGPASSWORD:password,PGSSLMODE:'verify-full',PGSSLROOTCERT:'system',PGGSSENCMODE:'disable',PGSSLMINPROTOCOLVERSION:'TLSv1.2',
    PGOPTIONS:opts,PGCONNECT_TIMEOUT:'10',
    PATH:process.env.PATH,...(process.env.SystemRoot ? {SystemRoot:process.env.SystemRoot} : {})};
  client.on('error',()=>{});
  try {
    await client.connect();
    try { verifiedOriginIssuers(client.connection.stream,parsed.origin.host); }
    catch { throw Error('recovery_snapshot_tls_unverified'); }
    const {rows:[rights]}=await client.query(`SELECT session_user=$1 AND session_user=current_user AND
      NOT (r.rolsuper OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication OR r.rolbypassrls)
      AND pg_has_role(r.oid,'pg_read_all_data','USAGE') AND NOT pg_has_role(r.oid,'pg_write_all_data','SET')
      AND NOT EXISTS (SELECT 1 FROM pg_auth_members m JOIN pg_roles parent ON parent.oid=m.roleid
        WHERE m.member=r.oid AND (parent.rolname <> 'pg_read_all_data' OR m.admin_option))
      AND NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON c.relnamespace=n.oid
        WHERE n.nspname=ANY($2) AND c.relkind IN ('r','p')
        AND (has_any_column_privilege(c.oid,'INSERT,UPDATE') OR has_table_privilege(c.oid,'DELETE,TRUNCATE')))
      AS qualified FROM pg_roles r WHERE r.rolname=session_user`,[readerRole,APPLICATION_SCHEMAS]);
    requireResult(rights?.qualified===true,'source_authority');
    return await readSnapshot(client,{role:readerRole,branch:source.branchId,database:'postgres',schemas:APPLICATION_SCHEMAS},
      snapshot=>dumpFromSnapshot({pgBin,environment,snapshot,schemas:APPLICATION_SCHEMAS}),verifiedProxy);
  } catch (error) {
    throw Error(/^recovery_snapshot_[a-z_]+$/.test(error.message)?error.message:'recovery_snapshot_source_or_read_unavailable');
  } finally { await client.end(); }
}
