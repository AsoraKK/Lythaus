import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import { APPLICATION_SCHEMAS } from '../ci/product-integrity-schema-contract.mjs';
import { APPROVED_MIGRATIONS } from '../ci/planetscale-migration-manifest.mjs';
import { branchQualifiedDatabaseTarget } from '../ci/planetscale-0021-target-identity.mjs';
import { TARGET } from '../ci/lythaus-new-core-isolation-review.mjs';
import { source } from './new-core-archive.mjs';
import { enrollmentSql } from '../ci/new-core-initial-admin-overlay.mjs';
import { privateTargetEnvironment } from './new-core-targets.mjs';

const maxDumpBytes = 80 * 1024 * 1024;
const objectAclQuery = readFileSync(new URL('./new-core-object-acls.sql', import.meta.url), 'utf8');
const schemaShapeQuery = readFileSync(new URL('./new-core-schema-shape.sql', import.meta.url), 'utf8');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const requireResult = (condition, reason) => {
  if (!condition) throw Error('recovery_snapshot_' + reason);
};

// Source and both children must make these observations in the very same
// snapshot as the inventory. No row values or access mappings leave the reader.
async function databaseFacts(client, schemas) {
  const {rows:ledger} = await client.query(
    'SELECT version, checksum FROM system.schema_migrations ORDER BY version COLLATE "C" LIMIT $1',
    [APPROVED_MIGRATIONS.length+1]);
  requireResult(ledger.length===APPROVED_MIGRATIONS.length && ledger.every((entry,i)=>
    entry.version===APPROVED_MIGRATIONS[i].name && entry.checksum===APPROVED_MIGRATIONS[i].appliedSha256),
  'migration_ledger');
  const {rows} = await client.query(`SELECT
    (${enrollmentSql}) AS "enrollmentPreserved",
    (SELECT count(*)::int FROM identity.admin_memberships) AS "totalMemberships",
    (SELECT count(*)::int FROM identity.admin_memberships WHERE active AND revoked_at IS NULL
      AND role='administrator') AS "activeAdministrators",
    (SELECT count(*)::int FROM system.feature_flags
      WHERE enabled AND flag_key='identity.first_admin_bootstrap_consumed') AS "consumedLatches",
    (SELECT count(*)::int FROM system.audit_events
      WHERE action='identity.first_admin_bootstrapped') AS "completionEvents",
    (SELECT count(*)::int FROM privacy.legal_holds WHERE active) AS "activeHolds",
    count(*)::int AS "foreignKeys", bool_and(c.convalidated) AS "allValidated"
    FROM pg_constraint c JOIN pg_class r ON r.oid=c.conrelid JOIN pg_namespace n ON n.oid=r.relnamespace
    WHERE c.contype='f' AND n.nspname=ANY($1::text[])`,[schemas]);
  const row=rows[0];
  requireResult(rows.length===1 && row?.enrollmentPreserved===true && row.totalMemberships===1
    && row.activeAdministrators===1 && row.consumedLatches===1 && row.completionEvents===1,'restored_enrollment');
  requireResult(Number.isSafeInteger(row.activeHolds) && row.activeHolds>=0
    && Number.isSafeInteger(row.foreignKeys) && row.foreignKeys>0 && row.allValidated===true,'hold_or_foreign_key_inventory');
  return {totalMemberships:row.totalMemberships,activeAdministrators:row.activeAdministrators,
    consumedLatches:row.consumedLatches,completionEvents:row.completionEvents,activeHolds:row.activeHolds,
    foreignKeys:row.foreignKeys,migrationsVerified:ledger.length,enrollmentPreserved:row.enrollmentPreserved};
}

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
async function inspectSnapshot(client, {role, branch, database, schemas}, inspect) {
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  try {
    await client.query("SET LOCAL search_path=pg_catalog; SET LOCAL row_security=off; SET LOCAL TIME ZONE 0");
    const {rows:[session]} = await client.query(`SELECT current_database()=$1 AND session_user=current_user
      AND session_user=$2 AND NOT pg_is_in_recovery() AND current_setting('transaction_read_only')='on'
      AND current_setting('server_version_num')::int / 10000 = 17
      AND $3=ANY(regexp_split_to_array(current_setting('cluster_name'),'[^a-z0-9]+'))
      AND (SELECT ssl FROM pg_stat_ssl WHERE pid=pg_backend_pid()) AS verified`, [database,role,branch]);
    requireResult(session?.verified === true, 'source_session');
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
    const {rows:[objectAcl]} = await client.query(objectAclQuery,[schemas]);
    requireResult(/^[a-f0-9]{64}$/.test(objectAcl?.digest ?? ''), 'object_acl');
    const {rows:[shape]} = await client.query(schemaShapeQuery,[schemas]);
    requireResult(/^[a-f0-9]{64}$/.test(shape?.digest ?? ''), 'schema_shape');
    const facts=await databaseFacts(client,schemas);
    for (const row of relations.filter(r => r.kind !== 'S')) {
      const {rows:[aggregate]} = await client.query(`SELECT count(*)::text AS count,
        encode(sha256(convert_to(coalesce(string_agg(h,'' ORDER BY h COLLATE "C"),''),'UTF8')),'hex') AS digest
        FROM (SELECT encode(sha256(convert_to(to_jsonb(r)::text,'UTF8')),'hex') AS h FROM ONLY `+row.name+' r) AS hashes');
      tableHashes.push([row.name,aggregate.count,aggregate.digest]);
    }
    const result = await inspect(point.snapshot);
    try {
      requireResult(JSON.stringify(before) === JSON.stringify(await sequences()), 'sequence_changed');
      return {...result,snapshotAt:point.at.toISOString(),walLsn:point.wal,
        databaseFacts:{...facts,schemaSha256:shape.digest,aclSha256:objectAcl.digest},
        inventorySha256:hash(JSON.stringify({tableHashes,sequences:before,objectAclSha256:objectAcl.digest,schemaShapeSha256:shape.digest})),
        tables:tableHashes.length,sequences:before.length};
    } catch (error) {
      result.dump?.fill(0);
      throw error;
    }
  } finally {
    await client.query('ROLLBACK');
  }
}

export function readSnapshot(client, target, dump) {
  return inspectSnapshot(client, target, async snapshot => {
    const bytes = await dump(snapshot);
    requireResult(Buffer.isBuffer(bytes) && bytes.length <= maxDumpBytes && bytes.subarray(0,5).toString()==='PGDMP', 'dump_incomplete');
    return {dump:bytes,dumpSha256:hash(bytes)};
  });
}

// Keep object versions, keys and classification with the private custodian.
// Only the measured fields below may enter the database part of the manifest.
export function snapshotManifestFields(snapshot,holdClassification) {
  const {databaseFacts:facts,inventorySha256,snapshotAt,walLsn,dump,dumpSha256}=snapshot;
  requireResult(Number.isSafeInteger(facts?.activeHolds) && facts.activeHolds>=0
    && (holdClassification==='held-or-unclassified' || (facts.activeHolds===0 && holdClassification==='reviewed-unheld')),
  'manifest_hold_classification');
  requireResult(facts?.enrollmentPreserved===true && Buffer.isBuffer(dump) && dump.length>0
    && hash(dump)===dumpSha256 && [facts.schemaSha256,facts.aclSha256,inventorySha256]
      .every(value=>typeof value==='string' && /^[a-f0-9]{64}$/.test(value)), 'manifest_source');
  return {snapshotAt,walLsn,holdClassification,schemaSha256:facts.schemaSha256,aclSha256:facts.aclSha256,
    inventorySha256,dumpSha256,dumpBytes:dump.length};
}

// Supply an independently authenticated reader on the child and the inventory
// measured at this restore's own recovery point. No child dump leaves PostgreSQL.
export async function verifyRestoredInventory(client, {target, role, expectedInventorySha256}) {
  requireResult(/^clean-(?:native|r2)-\d{8}-a$/.test(target?.name ?? '') && /^[a-z0-9]{12}$/.test(target?.id ?? '')
    && ![source.branchId,'vqa2g2xc9wsl'].includes(target.id) && typeof role==='string' && /^[a-z_][a-z0-9_]{0,62}$/.test(role)
    && typeof expectedInventorySha256==='string' && /^[a-f0-9]{64}$/.test(expectedInventorySha256), 'child_pins');
  const inventory = await inspectSnapshot(client, {role,branch:target.id,database:'postgres',schemas:APPLICATION_SCHEMAS},
    async () => ({}));
  requireResult(inventory.inventorySha256===expectedInventorySha256, 'restored_inventory_mismatch');
  return {branchId:target.id,inventorySha256:inventory.inventorySha256,tables:inventory.tables,
    sequences:inventory.sequences,enrollmentPreserved:inventory.databaseFacts.enrollmentPreserved,
    databaseFacts:inventory.databaseFacts};
}

export async function readRestoredChild({connectionString,target,kind,expectedInventorySha256}) {
  const child = privateTargetEnvironment(connectionString,target,kind);
  const client = new pg.Client({host:child.PGHOST,port:5432,database:'postgres',user:child.PGUSER,password:child.PGPASSWORD,
    ssl:{rejectUnauthorized:true,servername:child.PGHOST},connectionTimeoutMillis:5000,query_timeout:95000,
    options:'-c default_transaction_read_only=on -c statement_timeout=90000 -c lock_timeout=3000 -c idle_in_transaction_session_timeout=120000'});
  client.on('error',()=>{});
  try {
    await client.connect();
    return await verifyRestoredInventory(client,{target,role:child.role,expectedInventorySha256});
  } catch (error) {
    throw Error(/^recovery_snapshot_[a-z_]+$/.test(error.message)?error.message:'recovery_snapshot_child_read_unavailable');
  } finally {await client.end();}
}

export function qualifyTemporaryReader(row,roleId,runId,now=Date.now()) {
  const expires=Date.parse(row?.expires_at), created=Date.parse(row?.created_at);
  requireResult(/^[a-z0-9]{12}$/.test(roleId) && /^[1-9]\d{0,17}$/.test(String(runId))
    && row?.type==='BranchRole' && row.id===roleId && row.name==='lythaus-recovery-reader-'+runId
    && row.branch?.id===source.branchId && row.branch.name==='main' && row.database_name==='postgres'
    && row.base_username==='pscale_api_'+roleId && row.username===row.base_username+'.'+source.branchId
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
    ssl:{rejectUnauthorized:true,servername:parsed.origin.host},options:opts,connectionTimeoutMillis:10000,query_timeout:95000});
  const environment = {PGHOST:parsed.origin.host,PGPORT:String(parsed.origin.port),PGDATABASE:'postgres',PGUSER:parsed.username,
    PGPASSWORD:password,PGSSLMODE:'verify-full',PGSSLROOTCERT:'system',PGOPTIONS:opts,PGCONNECT_TIMEOUT:'10',
    PATH:process.env.PATH,...(process.env.SystemRoot ? {SystemRoot:process.env.SystemRoot} : {})};
  client.on('error',()=>{});
  try {
    await client.connect();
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
    const captured=await readSnapshot(client,{role:readerRole,branch:source.branchId,database:'postgres',schemas:APPLICATION_SCHEMAS},
      snapshot=>dumpFromSnapshot({pgBin,environment,snapshot,schemas:APPLICATION_SCHEMAS}));
    // The private producer supplies only externally witnessed custody fields.
    // Do not accept replacement digests, timestamps or source IDs from it.
    const buildManifest=({keyVersions,objects,holdClassification})=>({
      target:source,...snapshotManifestFields(captured,holdClassification),keyVersions,objects,
    });
    return {...captured,buildManifest};
  } catch (error) {
    throw Error(/^recovery_snapshot_[a-z_]+$/.test(error.message)?error.message:'recovery_snapshot_source_or_read_unavailable');
  } finally { await client.end(); }
}
