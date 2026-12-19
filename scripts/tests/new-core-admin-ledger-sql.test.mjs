import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import pg from 'pg';
import {checkSql as waitlistCheck,transactionSql as waitlistSql} from '../ci/new-core-admin-waitlist-sql.mjs';
import {grant as submitWaitlist,recipient as waitlistRecipient} from '../ci/new-core-admin-waitlist.mjs';
import { checkSql, transactionSql } from '../ci/new-core-admin-ledger-sql.mjs';
import { grant as submitGrant, recipient } from '../ci/new-core-admin-ledger.mjs';
import { initialAdminColumns } from '../ci/new-core-initial-admin-overlay.mjs';
import { loadApprovedMigrations } from '../ci/planetscale-migration-manifest.mjs';

const grant = 'GRANT SELECT (version, checksum) ON system.schema_migrations TO lythaus_production_admin;';
const owner = 'lythaus_migrations';
const group = 'lythaus_production_admin';
const login = 'pscale_api_llz7lfnin3rf';
const bin = process.env.PG_STAGE2_BIN;

test('only the reviewed ledger columns can be granted', () => {
  assert.doesNotMatch(checkSql,/;|\b(?:INSERT INTO|UPDATE SET|ALTER|REVOKE|GRANT SELECT|SET ROLE)\b/i);
  assert.deepEqual(transactionSql.match(/^\s*GRANT .*;/gm)?.map(line=>line.trim()),[grant]);
  assert.doesNotMatch(transactionSql,/\b(?:ALTER|REVOKE|INSERT INTO|SET ROLE|EXECUTE IMMEDIATE)\b/i);
  assert.match(transactionSql,/^BEGIN ISOLATION LEVEL REPEATABLE READ READ WRITE;/);
  assert.match(transactionSql,/COMMIT;$/);
  for (const setting of ['lock_timeout','statement_timeout','idle_in_transaction_session_timeout']) {
    assert.match(transactionSql,new RegExp('SET LOCAL '+setting+"='[1-9][0-9]*s';"));
  }
  assert.equal(loadApprovedMigrations().migrations.length,22);
});

test('disposable PG17 rejects drift, rolls back on failed postcondition and accepts an exact replay',
  {skip:!bin && 'Set PG_STAGE2_BIN to PostgreSQL 17 binaries'}, async () => {
    assert.ok(path.isAbsolute(bin));
    const run = (cmd,args,options={}) => execFileSync(path.join(bin,cmd+(process.platform==='win32'?'.exe':'')),args,
      {encoding:'utf8',timeout:30000,windowsHide:true,...options});
    assert.match(run('postgres',['--version']),/^postgres \(PostgreSQL\) 17\./);
    const listener = net.createServer();
    await new Promise((resolve,reject)=>{listener.once('error',reject);listener.listen(0,'127.0.0.1',resolve);});
    const {port} = listener.address();
    await new Promise(resolve=>listener.close(resolve));
    const tmp = mkdtempSync(path.join(os.tmpdir(),'lythaus-admin-ledger-'));
    const data = path.join(tmp,'data');
    const password = randomBytes(32).toString('hex');
    const connect = user => new pg.Client({host:'127.0.0.1',port,user,password,database:'postgres',ssl:false,
      options:'-c search_path=pg_catalog -c row_security=off',connectionTimeoutMillis:5000});
    const root = connect('fixture_owner');
    const db = connect(owner);
    const admin = connect(login);
    let started = false;
    try {
      const pwfile = path.join(tmp,'fixture-password');
      writeFileSync(pwfile,password,{mode:0o600,flag:'wx'});
      run('initdb',['-D',data,'-U','fixture_owner','-A','scram-sha-256','--pwfile='+pwfile,'--no-locale','--encoding=UTF8']);
      rmSync(pwfile);
      run('pg_ctl',['-D',data,'-l',path.join(tmp,'postgres.log'),'-w','-o',
        '-h 127.0.0.1 -p '+port+' -c cluster_name=xwkb9quljkzd','start'],{stdio:'ignore'});
      started = true;
      await root.connect();
      await root.query(`CREATE ROLE postgres CREATEROLE NOINHERIT;
        ALTER DATABASE postgres OWNER TO postgres;
        CREATE ROLE ${owner} LOGIN NOINHERIT VALID UNTIL 'infinity' PASSWORD '${password}';
        CREATE ROLE ${login} LOGIN INHERIT PASSWORD '${password}';
        CREATE ROLE other_login LOGIN;
        SET ROLE postgres;
        CREATE ROLE ${group} NOLOGIN NOINHERIT;
        GRANT CONNECT ON DATABASE postgres TO ${group};
        GRANT ${group} TO ${login} WITH INHERIT TRUE, SET FALSE, ADMIN FALSE;
        RESET ROLE;`);
      await db.connect();
      await admin.connect();
      for (const schema of initialAdminColumns.schemas) {
        await root.query('CREATE SCHEMA '+schema+' AUTHORIZATION '+owner);
        await db.query('GRANT USAGE ON SCHEMA '+schema+' TO '+group);
      }
      const {migrations} = loadApprovedMigrations();
      const migration = prefix=>migrations.find(row=>row.name.startsWith(prefix)).contents.toString('utf8');
      await root.query(migration('0013_'));
      await root.query('ALTER SCHEMA marketing OWNER TO '+owner+'; ALTER TABLE marketing.waitlist_signups OWNER TO '+owner);
      for (const [table,rights] of Object.entries(initialAdminColumns.initialAdminOnly)) {
        const columns = [...new Set(Object.values(rights).flat())].map(col=>col+' text');
        if (table==='system.audit_events') {
          await db.query(migration('0002_').match(/CREATE TABLE system\.audit_events \([\s\S]*?\);/)[0]);
        } else await db.query('CREATE TABLE '+table+' ('+columns.join(',')+')');
        for (const [operation,names] of Object.entries(rights)) {
          await db.query('GRANT '+operation+' ('+names.join(',')+') ON '+table+' TO '+group);
        }
      }
      await db.query('CREATE TABLE system.schema_migrations(version text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())');
      for (const migration of migrations) {
        await db.query('INSERT INTO system.schema_migrations(version,checksum) VALUES ($1,$2)',[migration.name,migration.checksum]);
      }
      const check = async (client=db,sql=checkSql) => {
        await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
        try {return (await client.query(sql)).rows[0].state;}
        finally {await client.query('ROLLBACK');}
      };
      const reject = async (sql=transactionSql,pattern=/admin_ledger_precondition/) => {
        await assert.rejects(db.query(sql),pattern);
        await db.query('ROLLBACK');
      };
      const read = 'SELECT version,checksum FROM system.schema_migrations ORDER BY version';
      assert.equal(await check(),'READY');
      assert.equal(await check(root),'STOP_DRIFT');
      assert.equal(await check(db,checkSql.replace('xwkb9quljkzd','other_branch')),'STOP_DRIFT');
      await assert.rejects(admin.query(read),{code:'42501'});
      await root.query("BEGIN; SELECT pg_advisory_xact_lock(hashtext('lythaus-schema-migrations'))");
      await reject(transactionSql,/schema_operation_active/);
      await root.query('ROLLBACK');
      await db.query("UPDATE system.schema_migrations SET checksum=repeat('0',64) WHERE version=$1",[migrations[0].name]);
      await reject();
      await db.query('UPDATE system.schema_migrations SET checksum=$1 WHERE version=$2',[migrations[0].checksum,migrations[0].name]);
      await root.query('SET ROLE postgres; GRANT '+group+' TO other_login; RESET ROLE');
      await reject();
      await root.query('SET ROLE postgres; REVOKE '+group+' FROM other_login; RESET ROLE');
      for (const rights of ['SELECT (version)','SELECT','SELECT (version,checksum,applied_at)']) {
        await db.query('GRANT '+rights+' ON system.schema_migrations TO '+group);
        await reject();
        await db.query('REVOKE '+rights+' ON system.schema_migrations FROM '+group);
      }
      await reject(transactionSql.replace(grant,grant.replace(';',' WITH GRANT OPTION;')),/admin_ledger_postcondition/);
      assert.equal(await check(),'READY');
      const approved=migrations.map(({name,checksum})=>({version:name,checksum}));
      assert.equal(await check(db,waitlistCheck),'STOP_DRIFT');
      assert.equal(await recipient(admin,false,approved),'ADMIN_LEDGER_DENIAL_VERIFIED');
      assert.equal(await submitGrant(db,async()=>{}),'GRANT_SUBMITTED');
      assert.equal(await recipient(admin,true,approved),'ADMIN_LEDGER_VERIFIED');
      for (let i=0;i<2;i++) {
        assert.equal((await db.query(transactionSql)).at(-1).command,'COMMIT');
        assert.equal(await check(),'VERIFIED');
      }
      assert.deepEqual((await admin.query(read)).rows,migrations.map(({name,checksum})=>({version:name,checksum})));
      await assert.rejects(admin.query('SELECT applied_at FROM system.schema_migrations'),{code:'42501'});
      await assert.rejects(admin.query('DELETE FROM system.schema_migrations WHERE false'),{code:'42501'});
      const ready=()=>check(db,waitlistCheck);
      assert.equal(await ready(),'READY');
      assert.equal(await waitlistRecipient(admin,false,approved),'ADMIN_WAITLIST_DENIAL_VERIFIED');
      for (const [right,role] of [['SELECT(email_lookup_hmac) ON marketing.waitlist_signups',group],
        ['USAGE ON SCHEMA marketing',group],['UPDATE(retention_hold) ON marketing.waitlist_signups',login],
        ['UPDATE(action) ON system.audit_events','PUBLIC']]) {
        await db.query('GRANT '+right+' TO '+role);
        await reject(waitlistSql,/admin_waitlist_precondition/);
        await db.query('REVOKE '+right+' FROM '+role);
      }
      await reject(waitlistSql.replace('GRANT SELECT (id, email_ciphertext','GRANT SELECT (id, email_lookup_hmac, email_ciphertext'),
        /admin_waitlist_postcondition/);
      assert.equal(await ready(),'READY');
      await assert.rejects(submitWaitlist(db,async()=>{throw Error('expired');}),/expired/);
      assert.equal(await ready(),'READY');
      assert.equal(await submitWaitlist(db,async()=>{}),'GRANT_SUBMITTED');
      assert.equal(await ready(),'VERIFIED');
      assert.equal(await waitlistRecipient(admin,true,approved),'ADMIN_WAITLIST_VERIFIED');
      await reject(waitlistSql,/admin_waitlist_precondition/);
      for (const denial of ['SELECT email_lookup_hmac FROM marketing.waitlist_signups LIMIT 0',
        'UPDATE marketing.waitlist_signups SET retention_hold=false WHERE false',
        'UPDATE marketing.waitlist_signups SET email_ciphertext=NULL WHERE false',
        'DELETE FROM marketing.waitlist_signups WHERE false','DELETE FROM system.audit_events WHERE false',
        'UPDATE system.audit_events SET action=NULL WHERE false']) {
        await assert.rejects(admin.query(denial),{code:'42501'});
      }
      assert.equal((await db.query('SELECT FROM system.audit_events')).rowCount,0);
      assert.equal((await db.query('SELECT FROM marketing.waitlist_signups')).rowCount,0);
    } finally {
      await Promise.all([admin,db,root].map(client=>client.end().catch(()=>{})));
      if (started) run('pg_ctl',['-D',data,'-m','fast','-w','stop']);
      const resolved = realpathSync(tmp);
      assert.equal(path.dirname(resolved),realpathSync(os.tmpdir()));
      assert.ok(path.basename(resolved).startsWith('lythaus-admin-ledger-'));
      rmSync(resolved,{recursive:true,force:true});
    }
  });
