import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import pg from 'pg';
import {recordUserActivityId} from '../../apps/lythaus-admin-api/src/admin-activity.ts';
import {reopenModerationCase} from '../../apps/lythaus-admin-api/src/moderation-rereview-runtime.ts';
import {beforeDecisionReadDigest,permissionDigest} from '../recovery/native-integrity.mjs';
import {rereviewOperation,verifyDecisionReads,packet as originalActions} from '../ci/new-core-admin-actions.mjs';
import {decisionReads,ledgerReads,rereviewCheck,rereviewSql} from '../ci/new-core-admin-actions-sql.mjs';
import {verifyOwnerReadSession} from '../../apps/lythaus-admin-api/src/owner-check.ts';
import { restrictedClient } from '../../packages/db/src/restricted-session.ts';
import { compareAccess, connectionSnapshot } from '../ci/new-core-effective-access.mjs';
import {grant as submitActions,recipient as actionsRecipient} from '../ci/new-core-admin-actions.mjs';
import {checkSql as actionsCheck,transactionSql as actionsSql,additions} from '../ci/new-core-admin-actions-sql.mjs';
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
if(process.env.LYTHAUS_LOCAL_OWNER_TEST==='1') assert.ok(bin,'PG_STAGE2_BIN is required for the local Worker exercise');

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
      const sockets=process.platform==='win32'?'':' -k '+tmp;
      run('pg_ctl',['-D',data,'-l',path.join(tmp,'postgres.log'),'-w','-o',
        '-h 127.0.0.1 -p '+port+sockets+' -c cluster_name=xwkb9quljkzd','start'],{stdio:'ignore'});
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
      const contender=connect(login);
      try {
        await contender.connect();
        const abort=new AbortController();
        let enabled=true;
        const scope={signal:abort.signal,cutoff:Date.now()+60000,role:login,current:async()=>enabled};
        await admin.query('BEGIN');
        const observer=await restrictedClient(admin,{...scope,readOnly:true});
        assert.equal((await observer.view.query("SELECT current_setting('transaction_read_only') AS ro")).rows[0].ro,'on');
        await observer.beforeCommit();
        await admin.query('ROLLBACK');
        for (const sql of ['UPDATE identity.users SET status=$1', 'DELETE FROM system.audit_events',
          'INSERT INTO system.audit_events (id, action) VALUES ($1, $2)']) {
          await admin.query('BEGIN');
          const panel=await restrictedClient(admin,{...scope,adminRead:true});
          await assert.rejects(panel.view.query(sql),/admin_read_only/);
          await assert.rejects(panel.beforeCommit(),/transaction_refused/);
          await admin.query('ROLLBACK');
        }
        await admin.query('BEGIN');
        const panel=await restrictedClient(admin,{...scope,adminRead:true});
        assert.equal((await panel.view.query("SELECT current_setting('transaction_read_only') AS ro")).rows[0].ro,'on');
        await panel.beforeCommit();
        await admin.query('ROLLBACK');
        await admin.query('BEGIN');
        const guarded=await restrictedClient(admin,scope);
        await guarded.view.query('SET TRANSACTION ISOLATION LEVEL SERIALIZABLE');
        await guarded.view.query('SELECT 1');
        assert.equal((await admin.query('SHOW transaction_timeout')).rows[0].transaction_timeout,'4s');
        await assert.rejects(guarded.view.query('COMMIT'),/owner_sql_control/);
        await assert.rejects(guarded.beforeCommit(),/transaction_refused/);
        await admin.query('ROLLBACK');
        await admin.query('BEGIN');
        const live=await restrictedClient(admin,scope);
        await live.view.query('SELECT 1');
        enabled=false;
        await assert.rejects(live.beforeCommit(),/writer_fenced/);
        await admin.query('ROLLBACK');
        enabled=true;
        await admin.query('BEGIN');
        const cancelled=await restrictedClient(admin,scope);
        abort.abort();
        await assert.rejects(cancelled.view.query('SELECT 1'),/owner_window_closed/);
        await admin.query('ROLLBACK');
        await admin.query('BEGIN');
        await verifyOwnerReadSession(admin,login,()=>true);
        assert.equal((await admin.query('SHOW transaction_timeout')).rows[0].transaction_timeout,'4s');
        assert.equal((await admin.query('SHOW statement_timeout')).rows[0].statement_timeout,'3s');
        await contender.query('BEGIN');
        await assert.rejects(verifyOwnerReadSession(contender,login,()=>true),/owner_read_busy/);
        await contender.query('ROLLBACK');
        await contender.query('BEGIN');
        await assert.rejects(verifyOwnerReadSession(contender,login,()=>true,true),{code:'55P03'});
        await contender.query('ROLLBACK');
        await assert.rejects(admin.query('CREATE TABLE public.forbidden_fixture(id int)'),{code:'25006'});
        await admin.query('ROLLBACK');
        await contender.query('BEGIN');
        let checks=0;
        await assert.rejects(verifyOwnerReadSession(contender,login,()=>++checks<5,true),/owner_window/);
        await contender.query('ROLLBACK');
        await contender.query('BEGIN');
        await verifyOwnerReadSession(contender,login,()=>true,true);
        assert.equal((await contender.query('SHOW lock_timeout')).rows[0].lock_timeout,'1500ms');
        await contender.query('ROLLBACK');
        await contender.query('BEGIN');
        await verifyOwnerReadSession(contender,login,()=>true);
        await contender.query('ROLLBACK');
        await assert.rejects(verifyOwnerReadSession(contender,login,()=>false),/owner_window/);
      } finally { await contender.end(); }
      const {migrations} = loadApprovedMigrations();
      await root.query('SET search_path TO public; SET row_security=on');
      for (const row of migrations) await root.query(row.contents.toString('utf8'));
      await root.query('SET search_path TO pg_catalog');
      for (const schema of [...initialAdminColumns.schemas,'marketing','content','trust']) {
        await root.query('ALTER SCHEMA '+schema+' OWNER TO '+owner);
        const {rows}=await root.query("SELECT tablename FROM pg_tables WHERE schemaname=$1",[schema]);
        for (const {tablename} of rows) await root.query('ALTER TABLE '+schema+'.'+tablename+' OWNER TO '+owner);
      }
      for (const schema of initialAdminColumns.schemas) await db.query('GRANT USAGE ON SCHEMA '+schema+' TO '+group);
      for (const [table,rights] of Object.entries(initialAdminColumns.initialAdminOnly)) {
        for (const [operation,names] of Object.entries(rights)) {
          await db.query('GRANT '+operation+' ('+names.join(',')+') ON '+table+' TO '+group);
        }
      }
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
      assert.equal(await check(db,actionsCheck),'STOP_DRIFT');
      const principal='01940000-0000-7000-8000-100000000000';
      await root.query("INSERT INTO identity.users(id,status) VALUES ($1,'locked')",[principal]);
      await root.query(`INSERT INTO identity.admin_memberships(user_id,role,access_subject_hmac)
        VALUES ($1,'administrator',sha256('synthetic'::bytea))`,[principal]);
      await root.query(`INSERT INTO system.audit_events(id,action,actor_id,target_type,target_id,correlation_id)
        VALUES ($1,'identity.first_admin_bootstrapped',$1,'admin_membership',$1,'fixture')`,[principal]);
      assert.equal(await check(db,actionsCheck),'READY');
      await root.query('UPDATE identity.admin_memberships SET active=false');
      await reject(actionsSql,/admin_actions_precondition/);
      await root.query('UPDATE identity.admin_memberships SET active=true');
      for (const [right,role] of [['UPDATE(status) ON identity.users',login],
        ['SELECT(metadata) ON trust.user_activity_events',group],['UPDATE(action) ON system.audit_events','PUBLIC']]) {
        await db.query('GRANT '+right+' TO '+role);
        await reject(actionsSql,/admin_actions_precondition/);
        await db.query('REVOKE '+right+' FROM '+role);
      }
      await reject(actionsSql.replace('GRANT SELECT (display_name, created_at)',
        'GRANT SELECT (display_name, created_at, updated_at)'),/admin_actions_postcondition/);
      assert.equal(await check(db,actionsCheck),'READY');
      assert.equal(await actionsRecipient(admin,false,approved),'ADMIN_ACTIONS_DENIAL_VERIFIED');
      assert.equal(await submitActions(db,async()=>{}),'GRANT_SUBMITTED');
      assert.equal(await check(db,actionsCheck),'VERIFIED');
      await reject(actionsSql,/admin_actions_precondition/);
      assert.equal(await actionsRecipient(admin,true,approved),'ADMIN_ACTIONS_VERIFIED');
      const source = readFileSync('apps/lythaus-admin-api/src/index.ts','utf8');
      const handlers = source.slice(source.indexOf('async function searchUsers'),source.indexOf('async function setUserTier'))
        + source.slice(source.indexOf('async function decideModeration'),source.indexOf('async function updateReviewerQualification'));
      const queries = [...handlers.matchAll(/\x60([^\x60]+)\x60/g)].map(m=>m[1].trim())
        .filter(sql=>/^(SELECT|INSERT|UPDATE) /.test(sql));
      // Include the system decision check for an admin restoring an existing
      // publication. EXPLAIN every statement under the same restricted role.
      assert.equal(queries.length,34);
      const proofReads=queries.filter(sql=>sql.replace(/\s+/g,' ')==="SELECT 1 FROM moderation.decisions WHERE case_id=$1 AND policy_version=$2 AND outcome='allow' AND decided_by IS NULL LIMIT 1");
      assert.equal(proofReads.length,1);
      const explain = sql => admin.query('EXPLAIN '+sql,
        Array(Math.max(0,...[...sql.matchAll(/\$(\d+)/g)].map(m=>Number(m[1])))).fill(null));
      for (const sql of queries) {
        assert.doesNotMatch(sql,/\$\{/);
        if (sql===proofReads[0] || (sql.includes('social.profiles') && !sql.startsWith('SELECT has_schema_privilege'))) {
          await assert.rejects(explain(sql),{code:'42501'});
        } else {
          try { await explain(sql); } catch (error) { throw Error(sql.slice(0,100),{cause:error}); }
        }
      }
      assert.equal(originalActions,'a3b88cc03f0a8eee928e49f650275a14f99c9f2784a25e50655c4dcbe3e7fba1');
      assert.equal(rereviewOperation.packet,'d214cee42248a3323775c402d451b1f53a277f647a971cf5f9fd5c69a76dcb90');
      const runtime='pscale_api_ewk14m4mlqyx';
      await root.query(`CREATE ROLE ${runtime} LOGIN INHERIT PASSWORD '${password}';
        SET ROLE postgres;
        CREATE ROLE lythaus_runtime NOLOGIN NOINHERIT;
        GRANT lythaus_runtime TO ${runtime} WITH INHERIT TRUE, SET FALSE, ADMIN FALSE;
        RESET ROLE;`);
      await db.query('GRANT USAGE ON SCHEMA trust TO lythaus_runtime');
      const runtimeSession=connect(runtime);
      const ledgerQuery='EXPLAIN SELECT '+ledgerReads.join(',')+' FROM trust.reputation_events WHERE subject_user_id IS NULL LIMIT 1';
      await runtimeSession.connect();
      try {
        const originalAcl=await permissionDigest(db);
        const revisionQuery='SELECT id,outcome,policy_version,decided_by FROM moderation.decisions ORDER BY created_at DESC,id DESC LIMIT 1';
        assert.equal(await check(db,rereviewCheck),'READY');
        assert.equal(await verifyDecisionReads(admin,false,approved),'REREVIEW_DENIAL_VERIFIED');
        await assert.rejects(explain(revisionQuery),{code:'42501'});
        await assert.rejects(runtimeSession.query(ledgerQuery),{code:'42501'});
        await db.query('GRANT SELECT(id) ON trust.reputation_events TO lythaus_runtime');
        await reject(rereviewSql,/admin_actions_precondition/);
        await db.query('REVOKE SELECT(id) ON trust.reputation_events FROM lythaus_runtime');
        await reject(rereviewSql.replace('GRANT SELECT (outcome,','GRANT SELECT (public_label, outcome,'),/admin_actions_postcondition/);
        assert.equal(await check(db,rereviewCheck),'READY');
        assert.equal(await rereviewOperation.grant(db,async()=>{}),'GRANT_SUBMITTED');
        assert.equal(await check(db,rereviewCheck),'VERIFIED');
        assert.equal(await verifyDecisionReads(admin,true,approved),'REREVIEW_VERIFIED');
        // The exact read requires the existing re-review grant. No new grant.
        await explain(proofReads[0]);
        await reject(rereviewSql,/admin_actions_precondition/);
        assert.notEqual(await permissionDigest(db),originalAcl);
        assert.equal(await beforeDecisionReadDigest(db),originalAcl);
        await db.query('GRANT SELECT (public_label) ON moderation.decisions TO '+group);
        assert.notEqual(await beforeDecisionReadDigest(db),originalAcl);
        assert.equal(await check(db,rereviewCheck),'STOP_DRIFT');
        await db.query('REVOKE SELECT (public_label) ON moderation.decisions FROM '+group);
        for (const name of decisionReads) {
          await db.query('REVOKE SELECT ('+name+') ON moderation.decisions FROM '+group);
          await assert.rejects(explain(revisionQuery),{code:'42501'});
          await assert.rejects(beforeDecisionReadDigest(db),/native_decision_/);
          await db.query('GRANT SELECT ('+name+') ON moderation.decisions TO '+group);
        }
        await explain(revisionQuery);
        await runtimeSession.query(ledgerQuery);
        await assert.rejects(runtimeSession.query('EXPLAIN UPDATE trust.reputation_events SET status=NULL'),{code:'42501'});
        await assert.rejects(runtimeSession.query('EXPLAIN DELETE FROM trust.reputation_events'),{code:'42501'});
        for (const col of ledgerReads) {
          await db.query('REVOKE SELECT ('+col+') ON trust.reputation_events FROM lythaus_runtime');
          await assert.rejects(runtimeSession.query(ledgerQuery),{code:'42501'});
          await db.query('GRANT SELECT ('+col+') ON trust.reputation_events TO lythaus_runtime');
        }
        assert.equal(await beforeDecisionReadDigest(db),originalAcl);
      } finally {await runtimeSession.end();}
      const ids = Array.from({length:10},(_,i)=>'01940000-0000-7000-8000-00000000000'+i);
      const [user,actor,caseId,post,event,appeal,activityId,decision,adjudication,audit]=ids;
      await root.query('INSERT INTO identity.users (id,display_name) VALUES ($1,$3),($2,$4)',[user,actor,'Example','Reviewer']);
      await root.query("INSERT INTO moderation.cases (id,content_type,content_id,policy_version,source_event_id) VALUES ($1,'post',$2,'v1',$3)",[caseId,post,event]);
      await root.query('INSERT INTO moderation.appeals (id,case_id,appellant_id) VALUES ($1,$2,$3)',[appeal,caseId,user]);
      const statement = prefix => {
        const matched = queries.filter(sql=>sql.startsWith(prefix));
        assert.equal(matched.length,1);
        return matched[0];
      };
      const result = await admin.query(statement('SELECT u.id,'),[user,'%example%']);
      assert.deepEqual(result.rows.map(row=>row.id),[user]);
      await admin.query('BEGIN');
      await admin.query(statement('INSERT INTO moderation.decisions'),[decision,caseId,'block','Under review','v1',actor]);
      const update = statement('UPDATE moderation.cases');
      assert.equal((await admin.query(update,['resolved',caseId,post,null])).rowCount,0);
      assert.equal((await admin.query(update,['resolved',caseId,event,null])).rowCount,1);
      const activity={id:activityId,userId:user,actorUserId:actor,eventType:'moderation.decision_applied',
        category:'moderation',source:'admin_api',sourceEventId:decision,correlationId:audit,
        title:'Moderation',explanation:'Decision',result:'succeeded',policyVersion:'v1',
        reputationEffect:'none',appealable:true,retentionClass:'moderation',createdAt:new Date().toISOString()};
      assert.deepEqual(await recordUserActivityId(admin,activity),{id:activityId});
      assert.deepEqual(await recordUserActivityId(admin,{...activity,id:post}),{id:activityId});
      await admin.query(statement('INSERT INTO moderation.appeal_adjudications'),[adjudication,appeal,actor,'uphold','REASON','v1']);
      const upsert=statement('INSERT INTO moderation.appeal_outcomes');
      await admin.query(upsert,[appeal,'standard','uphold',null,3,3,1,2,0.67,1,'pending_adjudication','v1']);
      await admin.query(upsert,[appeal,'high','overturn','overturn',4,5,4,1,0.8,2,'resolved','v2']);
      await admin.query(queries.find(sql=>sql.startsWith('INSERT INTO system.audit_events') && sql.includes('moderation.decision')),
        [audit,actor,caseId,'REASON',audit,'{}']);
      await admin.query('COMMIT');
      const persisted=(await root.query('SELECT * FROM moderation.appeal_outcomes WHERE appeal_id=$1',[appeal])).rows[0];
      assert.deepEqual({...persisted,evaluated_at:true,resolved_at:true},{appeal_id:appeal,risk_class:'high',
        reviewer_panel_decision:'overturn',final_decision:'overturn',completed_reviewers:4,total_weight:5,
        overturn_weight:4,uphold_weight:1,winning_share:'0.8',required_adjudicators:2,state:'resolved',
        policy_version:'v2',evaluated_at:true,resolved_at:true});
      assert.ok(persisted.evaluated_at && persisted.resolved_at);
      assert.equal((await root.query('SELECT FROM system.audit_events')).rowCount,2);
      assert.equal((await root.query("SELECT FROM identity.admin_memberships WHERE user_id=$1 AND role='administrator' AND active",[principal])).rowCount,1);
      await assert.rejects(admin.query('SELECT final_decision FROM moderation.appeal_outcomes'),{code:'42501'});
      await assert.rejects(admin.query('UPDATE system.audit_events SET action=NULL'),{code:'42501'});
      await assert.rejects(admin.query('DELETE FROM system.audit_events'),{code:'42501'});
      await root.query(`INSERT INTO content.posts(id,author_id,body,declared_creation_mode,geo_scope,moderation_state,visibility,moderation_source_event_id)
        VALUES ($1,$2,'Fixture','human','none','blocked','public',$3)`,[post,user,event]);
      const {rows:[stamp]}=await root.query(`SELECT to_char(resolved_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS ts
        FROM moderation.cases WHERE id=$1`,[caseId]);
      const reopen=()=>reopenModerationCase(admin,caseId,{userId:actor,role:'administrator'},audit,{
        expectedCaseState:'resolved',expectedRevision:{resolvedAt:stamp.ts,sourceEventId:event,decisionId:decision},reasonCode:'REREVIEW_REQUEST'});
      await admin.query('BEGIN');
      await admin.query(`INSERT INTO system.audit_events (id,actor_id,action,target_type,target_id,correlation_id)
        VALUES ($1,$2,'moderation.case.reopened','moderation_case',$3,$4)`,[decision,actor,caseId,audit]);
      await assert.rejects(reopen(),/moderation_case_revision_conflict/);
      await admin.query('ROLLBACK');
      assert.equal((await root.query('SELECT state FROM moderation.cases WHERE id=$1',[caseId])).rows[0].state,'resolved');
      await admin.query('BEGIN');
      const reopened=await reopen();
      assert.equal(reopened.state,'open');
      await admin.query('COMMIT');
      const {rows:[appended]}=await root.query('SELECT metadata FROM system.audit_events WHERE id=$1',[reopened.reviewCycleId]);
      assert.equal(appended.metadata.previousDecisionActorId,actor);
      assert.equal(appended.metadata.previousDecisionOutcome,'block');
      assert.equal(appended.metadata.previousDecisionPolicyVersion,'v1');
      await admin.query('BEGIN');
      await assert.rejects(reopen(),/moderation_case_state_conflict/);
      await admin.query('ROLLBACK');
      await root.query('DELETE FROM content.posts WHERE id=$1',[post]);
      const extra = [];
      await recordUserActivityId({query:async (sql,args)=>{
        queries.push(sql);
        return {rows:[{id:args[0]}]};
      }},activity);
      for (const [kind,name,,,op] of additions) {
        const [schema,table,column]=name.split('.');
        const right = kind==='schema' ? 'USAGE ON SCHEMA '+name : op+'('+column+') ON '+schema+'.'+table;
        const target = kind==='schema' ? name+'.' : schema+'.'+table;
        await db.query('REVOKE '+right+' FROM '+group);
        let needed=false;
        for (const sql of queries.filter(q=>q.includes(target) && !q.includes('social.profiles'))) {
          try { await explain(sql); }
          catch (e) { if (e.code!=='42501') throw e; needed=true; break; }
        }
        if (!needed) extra.push(right);
        await db.query('GRANT '+right+' TO '+group);
      }
      assert.deepEqual(extra,[]);
      const report=await compareAccess(root);
      assert.ok(report.entries>0);
      assert.deepEqual(report.rolesMissing,['jobs','privacy','coordinator']);
      assert.deepEqual(report.missing.filter(([name])=>name==='admin'),[]);
      assert.deepEqual(report.safety,[]);
      assert.deepEqual(report.drift,[]);
      await admin.query('BEGIN');
      const sample=await connectionSnapshot(root);
      assert.equal(sample.clients,2);
      assert.equal(sample.service_identity,1);
      assert.equal(sample.privileged_clients,1);
      assert.equal(sample.open_transactions,1);
      await admin.query('ROLLBACK');
      if(process.env.LYTHAUS_LOCAL_OWNER_TEST==='1'){
        const {runApplicationFixture}=await import('./new-core-owner-application-fixture.mjs');
        await runApplicationFixture({root,port,password,principal,login});
      }
    } finally {
      await Promise.all([admin,db,root].map(client=>client.end().catch(()=>{})));
      if (started) run('pg_ctl',['-D',data,'-m','fast','-w','stop']);
      const resolved = realpathSync(tmp);
      assert.equal(path.dirname(resolved),realpathSync(os.tmpdir()));
      assert.ok(path.basename(resolved).startsWith('lythaus-admin-ledger-'));
      rmSync(resolved,{recursive:true,force:true});
    }
  });
