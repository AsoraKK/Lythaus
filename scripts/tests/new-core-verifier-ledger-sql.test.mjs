import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import pg from 'pg';
import { APPLICATION_SCHEMAS } from '../ci/product-integrity-schema-contract.mjs';
import { classifyMigrationState, assertCompleteMigrationPostconditions, relationOid } from '../ci/planetscale-migration-reconciliation.mjs';
import { columnsSql, relationsSql, verifyAcceptanceBoundary, verifyAdminWaitlist } from '../ci/new-core-release-catalog.mjs';
import { capacityLogins } from '../ci/new-core-physical-capacity-budget.mjs';
import { checkSql, transactionSql } from '../ci/new-core-verifier-ledger-sql.mjs';
import { grant as submitGrant, recipient } from '../ci/new-core-verifier-ledger.mjs';
import { newCoreReleaseSchemaContract } from '../ci/product-integrity-schema-contract.mjs';
import { loadApprovedMigrations } from '../ci/planetscale-migration-manifest.mjs';

const grant = 'GRANT SELECT (version, checksum) ON system.schema_migrations TO lythaus_verifier;';
const owner = 'lythaus_migrations';
const login = 'lythaus_verifier';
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

test('disposable PG17 rejects drift, rolls back on failed postcondition and refuses replay',
  {skip:!bin && 'Set PG_STAGE2_BIN to PostgreSQL 17 binaries'}, async () => {
    assert.ok(path.isAbsolute(bin));
    const run = (cmd,args,options={}) => execFileSync(path.join(bin,cmd+(process.platform==='win32'?'.exe':'')),args,
      {encoding:'utf8',timeout:30000,windowsHide:true,...options});
    assert.match(run('postgres',['--version']),/^postgres \(PostgreSQL\) 17\./);
    const listener = net.createServer();
    await new Promise((resolve,reject)=>{listener.once('error',reject);listener.listen(0,'127.0.0.1',resolve);});
    const {port} = listener.address();
    await new Promise(resolve=>listener.close(resolve));
    const tmp = mkdtempSync(path.join(os.tmpdir(),'lythaus-verifier-ledger-'));
    const data = path.join(tmp,'data');
    const password = randomBytes(32).toString('hex');
    const connect = user => new pg.Client({host:'127.0.0.1',port,user,password,database:'postgres',ssl:false,
      options:'-c search_path=pg_catalog -c row_security=off',connectionTimeoutMillis:5000});
    const root = connect('fixture_owner');
    const db = connect(owner);
    const verifier = connect(login);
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
        CREATE ROLE lythaus_auth_acceptance NOLOGIN;
        CREATE ROLE other_login LOGIN;
        SET ROLE postgres;
        CREATE ROLE ${login} LOGIN NOINHERIT PASSWORD '${password}';
        RESET ROLE;`);
      await root.query('SET search_path TO public; SET row_security=on');
      const {migrations}=loadApprovedMigrations({committedOnly:true});
      for(const row of migrations) await root.query(row.contents.toString('utf8'));
      await root.query('SET search_path TO pg_catalog');
      const packet=JSON.parse(readFileSync('database/planetscale/proposals/new-core-auth-acceptance-views.json','utf8'));
      await root.query(packet.statements.join('\n'));
      for(const row of newCoreReleaseSchemaContract({committedOnly:true}).relations.filter(r=>r.table_name.startsWith('acceptance_'))) {
        await root.query('ALTER VIEW system.'+row.table_name+' OWNER TO '+owner);
      }
      await root.query('ALTER TABLE system.schema_migrations OWNER TO '+owner);
      await root.query('GRANT USAGE ON SCHEMA system TO '+owner);
      await root.query('GRANT USAGE ON SCHEMA identity,social,system TO '+login);
      await db.connect();
      await verifier.connect();
      for (const migration of migrations) {
        await db.query('INSERT INTO system.schema_migrations(version,checksum) VALUES ($1,$2)',[migration.name,migration.checksum]);
      }
      const check = async (client=db,sql=checkSql) => {
        await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
        try {return (await client.query(sql)).rows[0].state;}
        finally {await client.query('ROLLBACK');}
      };
      const reject = async (sql=transactionSql,pattern=/verifier_ledger_precondition/) => {
        await assert.rejects(db.query(sql),pattern);
        await db.query('ROLLBACK');
      };
      const read = 'SELECT version,checksum FROM system.schema_migrations ORDER BY version';
      assert.equal(await check(),'READY');
      assert.equal(await check(root),'STOP_DRIFT');
      assert.equal(await check(db,checkSql.replace('xwkb9quljkzd','other_branch')),'STOP_DRIFT');
      await assert.rejects(verifier.query(read),{code:'42501'});
      await root.query("BEGIN; SELECT pg_advisory_xact_lock(hashtext('lythaus-schema-migrations'))");
      await reject(transactionSql,/schema_operation_active/);
      await root.query('ROLLBACK');
      await db.query("UPDATE system.schema_migrations SET checksum=repeat('0',64) WHERE version=$1",[migrations[0].name]);
      await reject();
      await db.query('UPDATE system.schema_migrations SET checksum=$1 WHERE version=$2',[migrations[0].checksum,migrations[0].name]);
      await root.query('SET ROLE postgres; GRANT '+login+' TO other_login; RESET ROLE');
      await reject();
      await root.query('SET ROLE postgres; REVOKE '+login+' FROM other_login; RESET ROLE');
      await root.query('GRANT SELECT(id) ON identity.users TO '+login);
      await reject();
      await root.query('REVOKE SELECT(id) ON identity.users FROM '+login);
      await root.query('GRANT USAGE ON SCHEMA marketing TO '+login);
      await reject();
      await root.query('REVOKE USAGE ON SCHEMA marketing FROM '+login);
      for (const rights of ['SELECT (version)','SELECT','SELECT (version,checksum,applied_at)']) {
        await db.query('GRANT '+rights+' ON system.schema_migrations TO '+login);
        await reject();
        await db.query('REVOKE '+rights+' ON system.schema_migrations FROM '+login);
      }
      await reject(transactionSql.replace(grant,grant.replace(';',' WITH GRANT OPTION;')),/verifier_ledger_postcondition/);
      assert.equal(await check(),'READY');
      const approved=migrations.map(({name,checksum})=>({version:name,checksum}));
      assert.equal(await recipient(verifier,false,approved),'VERIFIER_LEDGER_DENIAL_VERIFIED');
      assert.equal(await submitGrant(db,async()=>{}),'GRANT_SUBMITTED');
      assert.equal(await recipient(verifier,true,approved),'VERIFIER_LEDGER_VERIFIED migrations=22 relations=109 views=6');
      await reject();
      assert.equal(await check(),'VERIFIED');
      await assert.rejects(verifier.query('SELECT * FROM system.schema_migrations LIMIT 0'),{code:'42501'});
      await assert.rejects(verifier.query('SELECT * FROM identity.users LIMIT 0'),{code:'42501'});
      await assert.rejects(verifier.query('SELECT * FROM moderation.cases LIMIT 0'),{code:'42501'});
      assert.throws(()=>relationOid('marketing.waitlist_signups;'),/invalid_catalog_identifier/);
      const inventory = await verifier.query(relationsSql,[APPLICATION_SCHEMAS]);
      assert.equal(inventory.rowCount,109);
      const columns = await verifier.query(columnsSql,[APPLICATION_SCHEMAS]);
      assert.ok(columns.rows.some(c=>c.table_schema==='marketing' && c.table_name==='waitlist_signups' && c.column_name==='email_ciphertext'));
      const release = migrations.map(m=>m.name).filter(name=>name>='0017_');
      for(const state of await classifyMigrationState(verifier,release)) assertCompleteMigrationPostconditions(state);
      const {admin,coordinator}=capacityLogins();
      const roles={lythaus_admin:admin,lythaus_auth_acceptance:coordinator};
      await root.query(`CREATE ROLE lythaus_admin NOLOGIN;
        CREATE ROLE lythaus_production_admin NOLOGIN;
        CREATE ROLE ${admin} LOGIN IN ROLE lythaus_production_admin;
        CREATE ROLE ${coordinator} LOGIN IN ROLE lythaus_auth_acceptance;`);
      const list = ()=>verifyAdminWaitlist(verifier,admin);
      await assert.rejects(list(),/waitlist_usage_list_read_status_transition_audit_append/);
      await root.query(`GRANT USAGE ON SCHEMA marketing,system TO ${admin};
        GRANT SELECT(id,status,source,created_at,retention_hold,email_ciphertext,encryption_key_version,
          invited_at,converted_at,purge_after) ON marketing.waitlist_signups TO ${admin};
        GRANT UPDATE(status,updated_at,invited_at,converted_at,purge_after) ON marketing.waitlist_signups TO ${admin};`);
      await assert.rejects(list(),/permissions_audit_append$/);
      await root.query(`GRANT INSERT(id,actor_id,action,target_type,target_id,reason_code,correlation_id,metadata)
        ON system.audit_events TO ${admin}`);
      await list();
      for(const excess of ['SELECT(email_lookup_hmac) ON marketing.waitlist_signups','UPDATE(retention_hold) ON marketing.waitlist_signups',
        'UPDATE(action) ON system.audit_events','DELETE ON system.audit_events']) {
        await root.query('GRANT '+excess+' TO '+admin);
        await assert.rejects(list(),/permissions_bounded/);
        await root.query('REVOKE '+excess+' FROM '+admin);
        await list();
      }
      const verify = ()=>verifyAcceptanceBoundary(verifier,roles);
      await verify();
      await assert.rejects(verifyAcceptanceBoundary(verifier,{...roles,lythaus_auth_acceptance:admin}),/login_mismatch/);
      for(const drift of [
        'GRANT SELECT ON system.production_auth_acceptance_runs TO lythaus_production_admin',
        'GRANT SELECT(id) ON system.production_auth_acceptance_events TO '+admin,
        'GRANT SELECT(provider_message_id) ON system.transactional_email_outbox TO '+admin,
        'GRANT SELECT(provider_message_id) ON system.transactional_email_outbox TO '+coordinator,
        'GRANT lythaus_production_admin TO '+coordinator,
        'REVOKE SELECT ON system.acceptance_mail_observations FROM lythaus_auth_acceptance',
      ]) {
        await root.query(drift);
        await assert.rejects(verify(),/dedicated_acceptance_boundary_failed/);
        await root.query(drift.startsWith('GRANT')?drift.replace('GRANT','REVOKE').replace(' TO ',' FROM '):
          drift.replace('REVOKE','GRANT').replace(' FROM ',' TO '));
        await verify();
      }
      await root.query('ALTER VIEW system.acceptance_accounts SET (security_barrier=false)');
      await assert.rejects(recipient(verifier,true,approved),/views/);
      await root.query('ALTER VIEW system.acceptance_accounts SET (security_barrier=true)');
      await root.query('CREATE TABLE identity.unreviewed(id int)');
      await assert.rejects(recipient(verifier,true,approved),/inventory/);
      assert.deepEqual((await verifier.query(read)).rows,migrations.map(({name,checksum})=>({version:name,checksum})));
      await assert.rejects(verifier.query('SELECT applied_at FROM system.schema_migrations'),{code:'42501'});
      await assert.rejects(verifier.query('DELETE FROM system.schema_migrations WHERE false'),{code:'42501'});
    } finally {
      await Promise.all([verifier,db,root].map(client=>client.end().catch(()=>{})));
      if (started) run('pg_ctl',['-D',data,'-m','fast','-w','stop']);
      const resolved = realpathSync(tmp);
      assert.equal(path.dirname(resolved),realpathSync(os.tmpdir()));
      assert.ok(path.basename(resolved).startsWith('lythaus-verifier-ledger-'));
      rmSync(resolved,{recursive:true,force:true});
    }
  });
