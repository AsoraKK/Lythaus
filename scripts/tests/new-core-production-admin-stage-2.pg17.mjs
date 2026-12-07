import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { applyMigrationOwnedGrants } from '../ci/new-core-production-admin-stage-2.mjs';
import { forecastHistoricalRaw, globalInventorySql, initialAdditions } from '../ci/new-core-initial-admin-overlay.mjs';
import { loadVerifiedSchemaReaders } from '../ci/lythaus-new-core-admin-inputs.mjs';
import { APPLICATION_SCHEMAS } from '../ci/product-integrity-schema-contract.mjs';
import { loadApprovedMigrations } from '../ci/planetscale-migration-manifest.mjs';

const binaryDirectory = process.env.PG_STAGE2_BIN;
assert.ok(binaryDirectory && path.isAbsolute(binaryDirectory),'Set PG_STAGE2_BIN to the existing PostgreSQL 17 binary directory');
const execute = (command,args,stdio='pipe') => execFileSync(
  path.join(binaryDirectory,command+(process.platform==='win32'?'.exe':'')),args,{encoding:'utf8',stdio,timeout:30000});
assert.match(execute('postgres',['--version']),/^postgres \(PostgreSQL\) 17\./);
const temporary = mkdtempSync(path.join(os.tmpdir(),'lythaus-admin-stage2-'));
const data = path.join(temporary,'data');
const listener = net.createServer();
await new Promise((resolve,reject) => {listener.once('error',reject);listener.listen(0,'127.0.0.1',resolve);});
const {port} = listener.address();
await new Promise(resolve => listener.close(resolve));
const login = 'pscale_api_llz7lfnin3rf';
const identity = {roleId:'llz7lfnin3rf',databaseId:'fixture-db',branchId:'xwkb9quljkzd'};
const options = {host:'127.0.0.1',port,database:'postgres',ssl:false,connectionTimeoutMillis:5000,
  statement_timeout:20000,options:'-c search_path=pg_catalog -c row_security=off'};
const client = user => new pg.Client({...options,user});
const owner = 'lythaus_migrations';
const group = 'lythaus_production_admin';
const grantors = {databaseGrantor:'postgres',schemaGrantor:owner,columnGrantor:owner};
const additions = initialAdditions(grantors);
const readers = await loadVerifiedSchemaReaders();
const row = async (db,sql,params) => (await db.query(sql,params)).rows[0];
const same = db => ({query:(sql,params) => ['BEGIN READ ONLY','COMMIT','ROLLBACK'].includes(sql)
  ? Promise.resolve({rows:[]}) : db.query(sql,params)});
async function catalog(db) {
  const {sha256:definitionSha256} = await readers.schemaDefinitionFingerprint(same(db));
  const {sha256:rawGrantSha256} = await readers.schemaGrantFingerprint(same(db));
  return {definitionSha256,rawGrantSha256};
}

let started = false;
const root = client('fixture_owner');
try {
  execute('initdb',['-D',data,'-U','fixture_owner','-A','trust','--no-locale','--encoding=UTF8']);
  execute('pg_ctl',['-D',data,'-l',path.join(temporary,'postgres.log'),'-w','-o',
    '-h 127.0.0.1 -p '+port+' -c cluster_name=xwkb9quljkzd','start'],'ignore');
  started = true;
  await root.connect();
  await root.query("CREATE ROLE postgres CREATEROLE NOINHERIT; ALTER DATABASE postgres OWNER TO postgres; CREATE ROLE lythaus_migrations LOGIN NOINHERIT VALID UNTIL 'infinity'");
  for (const role of ['lythaus_runtime','lythaus_admin','lythaus_jobs','lythaus_privacy']) await root.query('CREATE ROLE '+role);
  await root.query('SET search_path=public,pg_catalog');
  const {migrations} = loadApprovedMigrations({root:path.resolve('worker-source')});
  for (const migration of migrations) await root.query(migration.contents.toString('utf8'));
  await root.query('SET search_path=pg_catalog');
  if (process.argv.includes('--stage-3')) {
    const grantFile = readFileSync('database/planetscale/grants/roles.sql','utf8');
    const fn = grantFile.match(/CREATE OR REPLACE FUNCTION identity\.bootstrap_first_administrator\([\s\S]*?\$\$;/);
    assert.ok(fn,'canonical bootstrap function required for the closed-enrollment test');
    await root.query(fn[0]);
  }
  await root.query('CREATE ROLE '+login+' LOGIN NOINHERIT VALID UNTIL \'infinity\'');
  for (const schema of APPLICATION_SCHEMAS) await root.query('REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA '+schema+' FROM PUBLIC');
  for (const schema of ['identity','system','moderation']) {
    await root.query('ALTER SCHEMA '+schema+' OWNER TO '+owner);
    await root.query('REVOKE ALL ON SCHEMA '+schema+' FROM PUBLIC');
  }
  for (const table of ['identity.admin_memberships','identity.users','identity.email_credentials','identity.provider_links',
    'system.audit_events','system.feature_flags','moderation.cases','moderation.content_flags','moderation.decisions','system.rate_limit_windows']) {
    await root.query('ALTER TABLE '+table+' OWNER TO '+owner);
  }
  const principal = '018f0000-0000-7000-8000-000000000001';
  await root.query("INSERT INTO identity.users (id,status) VALUES ($1,'locked')",[principal]);
  await root.query("INSERT INTO identity.admin_memberships (user_id,access_subject_hmac,role) VALUES ($1,decode(repeat('01',32),'hex'),'administrator')",[principal]);
  await root.query("INSERT INTO system.feature_flags (flag_key,enabled,policy_version) VALUES ('identity.first_admin_bootstrap_consumed',true,'bootstrap-v1') ON CONFLICT (flag_key) DO UPDATE SET enabled=true");
  await root.query("INSERT INTO system.audit_events (id,actor_id,action,target_type,target_id,correlation_id) VALUES ('018f0000-0000-7000-8000-000000000002',$1,'identity.first_admin_bootstrapped','admin_membership',$1,'stage2-fixture')",[principal]);

  const before = {...await catalog(root),globalAclSha256:(await row(root,globalInventorySql,['[]'])).full_sha256};
  let rawRows;
  await readers.schemaGrantFingerprint({query:async (sql,params) => {
    const result = await root.query(sql,params);
    rawRows = result.rows;
    return result;
  }});
  await root.query('SET ROLE postgres; CREATE ROLE '+group+' NOLOGIN NOINHERIT; GRANT CONNECT ON DATABASE postgres TO '+group+'; RESET ROLE');
  const staged = await row(root,globalInventorySql,[JSON.stringify(additions.slice(1))]);
  assert.equal(staged.projected_sha256,before.globalAclSha256);
  const after = {definitionSha256:before.definitionSha256,rawGrantSha256:forecastHistoricalRaw(rawRows,grantors),
    globalAclSha256:staged.forecast_sha256};
  const options = {identity,proposal:{before,after},stage1Fingerprint:staged.full_sha256,
    control:{withinWindow:() => true},verifyConnection:()=>{},readCatalog:catalog};
  await assert.rejects(applyMigrationOwnedGrants(client(owner),{...options,proposal:{before,after:{...after,rawGrantSha256:'0'.repeat(64)}}}),
    /stage2_after_mismatch/);
  assert.equal((await row(root,globalInventorySql,['[]'])).full_sha256,staged.full_sha256);
  const result = await applyMigrationOwnedGrants(client(owner),options);
  assert.equal(result.status,'STAGE_2_COMMITTED');
  assert.equal((await row(root,globalInventorySql,['[]'])).full_sha256,after.globalAclSha256);
  assert.equal((await catalog(root)).rawGrantSha256,after.rawGrantSha256);
  await assert.rejects(applyMigrationOwnedGrants(client(owner),options),/stage2_before_mismatch/);
  const candidate = client(login);
  await candidate.connect();
  try {
    await assert.rejects(candidate.query('SELECT role FROM identity.admin_memberships'),{code:'42501'});
    await assert.rejects(candidate.query('SELECT id FROM moderation.cases'),{code:'42501'});
  } finally { await candidate.end(); }
  console.log(JSON.stringify({PostgreSQL:'17',migrations:migrations.length,transactionCommitted:true,
    exactAclReconciled:true,injectedFailureRolledBack:true,replayRejected:true,candidateUnprivileged:true}));
  if (process.argv.includes('--stage-3')) {
    const {rehearseMembership} = await import('./new-core-production-admin-stage-3.pg17.mjs');
    await rehearseMembership({root,client,before,after});
  }
} finally {
  await root.end().catch(()=>{});
  if (started) execute('pg_ctl',['-D',data,'-m','fast','-w','stop']);
  const resolved = realpathSync(temporary);
  assert.equal(path.dirname(resolved),realpathSync(os.tmpdir()));
  assert.ok(path.basename(resolved).startsWith('lythaus-admin-stage2-'));
  rmSync(resolved,{recursive:true,force:true});
}
