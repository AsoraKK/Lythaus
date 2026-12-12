import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:net';
import { join, resolve, basename, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { existsSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import pgClient from 'pg';
import { test } from 'node:test';
import { generateIdentity, identityToRecipient } from 'age-encryption';
import { encryptSnapshot, recoverSnapshot, retrieveFromR2, source, uploadOnce } from './new-core-archive.mjs';
import { createTarget, privateTargetEnvironment, restoreInOneTransaction, targetBodies } from './new-core-targets.mjs';
import { captureNewCore, dumpFromSnapshot, qualifyTemporaryReader, readSnapshot, snapshotManifestFields, verifyRestoredInventory } from './new-core-snapshot.mjs';
import { APPROVED_MIGRATIONS } from '../ci/planetscale-migration-manifest.mjs';
import { APPLICATION_SCHEMAS } from '../ci/product-integrity-schema-contract.mjs';
import { restoreLogicalArchive } from './new-core-logical-restore.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');
const now=Date.parse('2026-12-10T17:31:00.000Z');
const plan={windowStart:'2026-12-10T17:30:00.000Z',windowEnd:'2026-12-10T19:30:00.000Z',cleanupDecisionAt:'2026-12-10T19:15:00.000Z',
  target:{organization:'lythaus',database:'lythaus-new-core',dbId:'87dbkhprjh30',branch:'main',branchId:'xwkb9quljkzd',logicalDatabase:'postgres'},
  branchDeletionProtected:true, backup:{protected:true,id:'a87h5a6uuk71',startedAt:'2026-12-10T07:46:05.460Z',completedAt:'2026-12-10T07:48:09.362Z',
    expiresAt:'2026-12-12T07:46:04.983Z',volumeBytes:26*2**30},
  budget:{status:'WITHIN_PROPOSED_CEILING',ceilingUsd:10,totalUpperUsd:8.1},
  targets:['native','r2'].map(k=>({name:'clean-'+k+'-20261210-a',region:'eu-central',cluster:'PS_5_AWS_ARM',replicas:0,
    minimumStorageGiB:26,maximumStorageGiB:26,iops:3000,throughputMiBs:125}))};
const child={name:plan.targets[1].name,id:'synthetic012',deleted_at:null,kind:'postgresql',region:{slug:'eu-central'},deletion_protected:false,
  cluster_name:'PS_5_AWS_ARM',replicas:0,has_replicas:false,has_read_only_replicas:false,storage_type:'gp3',
  minimum_storage_bytes:26*2**30,maximum_storage_bytes:26*2**30,storage_iops:3000,storage_throughput_mibs:125};
const uri='postgresql://fixture_owner.synthetic012:synthetic@aws-eu-central-1-2.pg.psdb.cloud:5432/postgres?sslmode=verify-full';
const key='held/new-core/fixture/archive.age';
const href='https://e5b7ae46e04698f507b7e4b3d4ef1af0.eu.r2.cloudflarestorage.com/lythaus-cutover-recovery-eu/'+key+
  '?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-SignedHeaders=host&X-Amz-Signature='+'9'.repeat(64)+'&X-Amz-Date=20261210T173000Z&X-Amz-Expires=600';
function material(dump) {
  const object=randomBytes(128);
  return {dump,objects:[object],manifest:{target:source,snapshotAt:plan.backup.completedAt,walLsn:'0/100AB',
    schemaSha256:sha('schema'),aclSha256:sha('acl'),inventorySha256:sha('fixture'),keyVersions:['fixture-v1'],
    objects:[{keySha256:sha('private-source-name'),version:'fixture-version',sha256:sha(object),bytes:object.length}],
    holdClassification:'held-or-unclassified',dumpBytes:dump.length,dumpSha256:sha(dump)}};
}
test('exact native backup and blank R2 child have distinct bounded create shapes',()=>{
  const [n,r]=targetBodies(plan,now);
  assert.equal(n.backup_id,plan.backup.id);assert.equal(r.backup_id,undefined);
  assert.equal(r.replicas,0);assert.equal(r.storage.minimum_storage_bytes,26*2**30);
  for (const edit of [p=>{p.backup.protected=false;},p=>{p.branchDeletionProtected=false;},p=>{p.budget.totalUpperUsd=10.01;},
    p=>{p.targets[1].name='main';},p=>{p.targets[1].replicas=1;},p=>{p.target.dbId='hzhe0cbn6rxi';},
    p=>{p.backup.startedAt='2026-12-09T07:46:05.460Z';}]) {
    const p=structuredClone(plan);edit(p);assert.throws(()=>targetBodies(p,now));
  }
});
test('uncertain creates reconcile once without repeating the POST',async()=>{
  for(const after of [null,child]){
    let posts=0,reads=0;
    await assert.rejects(createTarget(plan,'r2',{getByName:async()=>++reads===1?null:after,create:async()=>{posts++;throw Error('lost');}},now),/ambiguous/);
    assert.equal(posts,1);assert.equal(reads,2);
  }
  await assert.rejects(createTarget(plan,'r2',{getByName:async()=>child,create:()=>assert.fail()},now),/name_in_use/);
  let read=0;
  assert.deepEqual(await createTarget(plan,'r2',{getByName:async()=>++read===1?null:child,create:async()=>child},now),{id:child.id,name:child.name});
});
test('a provider-created child outside the quoted configuration stops after one creation',async()=>{
  for(const drift of [{cluster_name:'PS_10_AWS_ARM'},{replicas:1},{has_read_only_replicas:true},{storage_type:'io2'},
    {minimum_storage_bytes:20*2**30},{maximum_storage_bytes:32*2**30},{storage_iops:6000},{storage_throughput_mibs:undefined}]){
    let reads=0,posts=0;
    await assert.rejects(createTarget(plan,'r2',{getByName:async()=>++reads===1?null:{...child,...drift},
      create:async()=>{posts++;return child;}},now),/child_cost_configuration/);
    assert.equal(posts,1);
    assert.equal(reads,2);
  }
});
test('only pinned branch-qualified TLS target is eligible for SQL',()=>{
  assert.equal(privateTargetEnvironment(uri,child).PGSSLMODE,'verify-full');
  for(const bad of [uri.replace('synthetic012','xwkb9quljkzd'),uri.replace('verify-full','require'),uri.replace('5432','6432'),
    uri.replace('aws-eu-central','wrong-host'),uri.replace('/postgres?','/another?')]) assert.throws(()=>privateTargetEnvironment(bad,child));
  assert.throws(()=>privateTargetEnvironment(uri,{...child,id:'vqa2g2xc9wsl'}));
  const native={...child,name:plan.targets[0].name};
  assert.equal(privateTargetEnvironment(uri,native,'native').branchId,child.id);
  assert.throws(()=>privateTargetEnvironment(uri,native));
  assert.throws(()=>privateTargetEnvironment(uri,child,'native'));
});
test('source capture rejects a disposable or old branch before opening a connection',async()=>{
  for (const raw of [uri,uri.replace('synthetic012','vqa2g2xc9wsl'),uri.replace('synthetic012','xwkb9quljkzd')])
    await assert.rejects(captureNewCore({connectionString:raw,pgBin:'unused'}),/credential_target/);
});
test('logical source requires a privately delivered run-specific expiring read-only provider role',()=>{
  const id='fixture01234', role='pscale_api_'+id;
  const row={type:'BranchRole',id,name:'lythaus-recovery-reader-123',branch:{id:source.branchId,name:'main'},
    database_name:'postgres',base_username:role,username:role+'.'+source.branchId,ready:true,default:false,
    expired:false,with_replication:false,dropped_at:null,disabled_at:null,deleted_at:null,inherited_roles:['pg_read_all_data'],
    created_at:new Date(now-60000).toISOString(),expires_at:new Date(now+900000).toISOString()};
  assert.equal(qualifyTemporaryReader(row,id,123,now),role);
  for(const change of [{inherited_roles:['postgres']},{with_replication:true},{name:'other'},
    {expires_at:new Date(now+1900000).toISOString()},{branch:{id:'vqa2g2xc9wsl',name:'main'}}])
    assert.throws(()=>qualifyTemporaryReader({...row,...change},id,123,now));
});
test('age archive binds held bytes, actual object version, issuer and ciphertext',async()=>{
  const input=material(Buffer.from('PGDMPfixture'));
  const identity=await generateIdentity(), recipient=await identityToRecipient(identity);
  const {ciphertext,receipt}=await encryptSnapshot(input,recipient);
  const pin={...receipt,key,version:'generation-1'};
  const meta=async()=>({version:pin.version,bytes:pin.bytes});
  const req=async()=>new Response(ciphertext,{headers:{'Content-Length':String(ciphertext.length)}});
  const read=p=>retrieveFromR2(p,href,meta,{request:req,now});
  const x=await recoverSnapshot(pin,identity,read);
  assert.deepEqual(x.dump,input.dump);assert.deepEqual(x.objects,input.objects);
  for(const variant of [async()=>recoverSnapshot(pin,await generateIdentity(),read),()=>recoverSnapshot({...pin,version:'generation-2'},identity,read),
    ()=>retrieveFromR2(pin,href.replace('.eu.r2.','.r2.'),meta,{request:req,now}),()=>retrieveFromR2(pin,href,meta,{request:req,now:now+600000}),
    ()=>recoverSnapshot({...pin,key:key.replace('held','routine')},identity,async()=>({version:pin.version,bytes:ciphertext})),
    ()=>recoverSnapshot({...pin,manifestSha256:sha('different')},identity,read)]) await assert.rejects(variant());
  let n=0;
  await assert.rejects(retrieveFromR2(pin,href,async()=>({version:++n===1?pin.version:'later',bytes:pin.bytes}),{request:req,now}),/version_or_bytes/);
});
test('upload is conditional, pins an independent version and refuses an uncertain write',async()=>{
  const input=material(Buffer.from('PGDMPfixture'));
  const archive=await encryptSnapshot(input,await identityToRecipient(await generateIdentity()));
  const put=href.replace('SignedHeaders=host','SignedHeaders=host%3Bif-none-match');
  const stored={version:'actual-version',bytes:archive.receipt.bytes};
  let writes=0,probes=0;
  const observe=async()=>++probes===1?null:stored;
  const request=async(url,opts)=>{
    writes++;
    assert.equal(opts.method,'PUT');assert.equal(opts.headers['If-None-Match'],'*');
    assert.deepEqual(opts.body,archive.ciphertext);return new Response(null,{status:200});
  };
  const pin=await uploadOnce(archive,key,put,observe,{request,now});
  assert.equal(pin.version,stored.version);assert.equal(writes,1);
  await assert.rejects(uploadOnce(archive,key,put,observe,{request,now}),/occupied/);
  await assert.rejects(uploadOnce(archive,key,href,observe,{request,now}),/capability/);
  await assert.rejects(uploadOnce(archive,key.replace('held','routine'),put,observe,{request,now}),/held_prefix/);
  await assert.rejects(uploadOnce({...archive,holdClassification:'reviewed-unheld'},key,put,observe,{request,now}),/held_prefix/);
  probes=0;
  await assert.rejects(uploadOnce(archive,key,put,observe,{request:async()=>{writes++;throw Error('lost');},now}),/uncertain/);
  assert.equal(writes,2);assert.equal(probes,2);
});
test('real PG17 dump, hosted-read adapter, age decryption and guarded isolated transaction',
  {skip:process.env.RECOVERY_TEST_PG_BIN?false:'requires explicit disposable PG17 binaries'},async()=>{
    const bin=process.env.RECOVERY_TEST_PG_BIN,dir=mkdtempSync(join(tmpdir(),'lythaus-newcore-pair-')),data=join(dir,'data');
    const password=randomBytes(24).toString('hex');
    const server=createServer();
    await new Promise((ok,fail)=>server.once('error',fail).listen(0,'127.0.0.1',ok));
    const port=server.address().port;await new Promise(ok=>server.close(ok));
    const local={...process.env,PGHOST:'127.0.0.1',PGPORT:String(port),PGUSER:'fixture_owner',PGPASSWORD:password,PGDATABASE:'postgres',
      PGSSLMODE:'verify-full',PGSSLROOTCERT:join(dir,'cert.pem')};
    const cmd=(p,args,input,env=local)=>{const r=spawnSync(p,args,{env,cwd:dir,input,windowsHide:true,timeout:30000,
      stdio:p.endsWith('pg_ctl')?['ignore','ignore','ignore']:['pipe','pipe','pipe']});assert.equal(r.status,0,basename(p)+' exit '+r.status);return r.stdout;};
    const pg=(p,a,input,env)=>cmd(join(bin,p),a,input,env);
    const query=(sql,db='postgres')=>pg('psql',['-X','-w','-A','-t','-v','ON_ERROR_STOP=1','-c',sql],undefined,{...local,PGDATABASE:db}).toString().trim();
    try {
      cmd(process.env.RECOVERY_TEST_OPENSSL??'openssl',['req','-new','-x509','-nodes','-newkey','rsa:2048','-days','1','-subj','/CN=localhost',
        '-addext','subjectAltName=IP:127.0.0.1','-keyout','key.pem','-out','cert.pem']);
      const {chmodSync}=await import('node:fs');chmodSync(join(dir,'key.pem'),0o600);
      const initialPasswordFile=join(dir,'init-only');
      writeFileSync(initialPasswordFile,password+'\n',{mode:0o600,flag:'wx'});
      try {
        pg('initdb',['-D',data,'-U','fixture_owner','--auth=scram-sha-256','--pwfile='+initialPasswordFile,'--no-sync','--encoding=UTF8','--locale=C']);
      } finally {
        unlinkSync(initialPasswordFile);
      }
      const sockets=process.platform==='win32'?'':' -k '+dir;
      const cfg='-h 127.0.0.1 -p '+port+sockets+' -c cluster_name=fixture-synthetic012-primary -c ssl=on -c ssl_cert_file=../cert.pem -c ssl_key_file=../key.pem -c log_min_error_statement=panic';
      pg('pg_ctl',['-D',data,'-l',join(dir,'server.log'),'-o',cfg,'-w','start']);
      query('create database recovery_source');
      query(APPLICATION_SCHEMAS.map(s=>'create schema '+s+';').join('\n')+`
        create table identity.fixture(id int primary key,value bytea not null);
        create sequence identity.fixture_seq owned by identity.fixture.id;
        create function identity.fixture_trigger() returns trigger language plpgsql as 'begin return new; end';
        create trigger keep_fixture before update on identity.fixture for each row execute function identity.fixture_trigger();
        create function identity.fixture_read(int) returns int language sql as 'select $1';
        create function identity.fixture_read(text) returns text language sql as 'select $1';
        insert into identity.fixture values(1,decode('abcd','hex'));
        create table identity.users(id int primary key,status text,deleted_at timestamptz);
        create table identity.admin_memberships(user_id int references identity.users,role text,active boolean,revoked_at timestamptz,access_subject_hmac bytea);
        create table identity.email_credentials(user_id int references identity.users);
        create table identity.provider_links(user_id int references identity.users);
        create table system.feature_flags(flag_key text,enabled boolean);
        create table system.audit_events(action text,actor_id int,target_type text,target_id int);
        create table system.schema_migrations(version text primary key,checksum text not null);
        insert into system.schema_migrations values ${APPROVED_MIGRATIONS.map(m=>"('"+m.name+"','"+m.appliedSha256+"')").join(',')};
        create table privacy.legal_holds(id int primary key,active boolean not null);
        insert into privacy.legal_holds values(1,true),(2,false);
        insert into identity.users values(1,'locked',null);
        insert into identity.admin_memberships values(1,'administrator',true,null,decode(repeat('ab',32),'hex'));
        insert into system.feature_flags values('identity.first_admin_bootstrap_consumed',true);
        insert into system.audit_events values('identity.first_admin_bootstrapped',1,'admin_membership',1);`,'recovery_source');
      const src={role:'fixture_owner',branch:child.id,database:'recovery_source',schemas:APPLICATION_SCHEMAS};
      const reader=new pgClient.Client({host:local.PGHOST,port,user:local.PGUSER,password,database:src.database,
        ssl:{rejectUnauthorized:true,ca:readFileSync(local.PGSSLROOTCERT)}});
      let captured;
      try {
        await reader.connect();
        await assert.rejects(readSnapshot(reader,{...src,branch:'xwkb9quljkzd'},()=>assert.fail()),/source_session/);
        captured=await readSnapshot(reader,src,snapshot=>{
          query("UPDATE identity.fixture SET value=decode('eeee','hex') WHERE id=1",src.database);
          return dumpFromSnapshot({pgBin:bin,environment:{...local,PGDATABASE:src.database},snapshot,schemas:src.schemas});
        });
      } finally { await reader.end(); }
      assert.equal(captured.tables,9);
      const facts=captured.databaseFacts;
      assert.match(facts.schemaSha256,/^[a-f0-9]{64}$/);
      assert.match(facts.aclSha256,/^[a-f0-9]{64}$/);
      assert.deepEqual(facts,{schemaSha256:facts.schemaSha256,aclSha256:facts.aclSha256,
        totalMemberships:1,activeAdministrators:1,completionEvents:1,consumedLatches:1,
        activeHolds:1,migrationsVerified:22,foreignKeys:3,enrollmentPreserved:true});
      assert.equal(query("SELECT encode(value,'hex') FROM identity.fixture WHERE id=1",src.database),'eeee');
      const {dump}=captured;
      const input=material(dump), identity=await generateIdentity();
      assert.throws(()=>snapshotManifestFields(captured,'reviewed-unheld'),/manifest_hold_classification/);
      const fields=snapshotManifestFields(captured,'held-or-unclassified');
      assert.equal(Object.hasOwn(fields,'dump'),false);
      assert.throws(()=>snapshotManifestFields({...captured,dumpSha256:sha('different')},'held-or-unclassified'),/manifest_source/);
      Object.assign(input.manifest,fields);
      const {ciphertext,receipt}=await encryptSnapshot(input,await identityToRecipient(identity));
      const pin={...receipt,key,version:'pg-fixture'};
      const archive=await recoverSnapshot(pin,identity,p=>retrieveFromR2(p,href,async()=>({version:p.version,bytes:p.bytes}),
        {request:async()=>new Response(ciphertext,{headers:{'Content-Length':p.bytes}}),now}));
      const runner=(p,args,opts)=>spawnSync(p,args,{...opts,env:{...local,...opts.env,PGHOST:local.PGHOST,PGPORT:local.PGPORT,
        PGUSER:local.PGUSER,PGPASSWORD:local.PGPASSWORD,PGSSLROOTCERT:local.PGSSLROOTCERT}});
      const load=(target=child,connectionString=uri)=>restoreInOneTransaction({...archive,target,connectionString,pgBin:bin,run:runner,now,cleanupAt:plan.cleanupDecisionAt});
      assert.throws(()=>load({...child,id:'synthetic099'},uri.replace('synthetic012','synthetic099')),/independent_readback/);
      assert.equal(query("select to_regclass('identity.fixture') is null"),'t');
      query("create role fixture_reader login password '"+password+"'; grant pg_read_all_data to fixture_reader");
      const readerUrl=uri.replace('fixture_owner','fixture_reader');
      const readback=async({target,connectionString,expectedInventorySha256})=>{
        const read=privateTargetEnvironment(connectionString,target);
        const client=new pgClient.Client({host:local.PGHOST,port,user:read.role,password,database:read.PGDATABASE,
          options:'-c default_transaction_read_only=on',ssl:{rejectUnauthorized:true,ca:readFileSync(local.PGSSLROOTCERT)}});
        try {await client.connect();return await verifyRestoredInventory(client,{target,role:read.role,expectedInventorySha256});}
        finally {await client.end();}
      };
      const inputs={target:child,pin,identity,sourceFacts:facts,writerUrl:uri,readerUrl,pgBin:bin,cleanupAt:plan.cleanupDecisionAt,
        readObject:p=>retrieveFromR2(p,href,async()=>({version:p.version,bytes:p.bytes}),
          {request:async()=>new Response(ciphertext,{headers:{'Content-Length':p.bytes}}),now})};
      const operations={clock:()=>now,restore:opts=>restoreInOneTransaction({...opts,run:runner}),readback};
      await assert.rejects(restoreLogicalArchive({...inputs,readerUrl:uri},operations),/separate_reader_required/);
      for (const field of ['schemaSha256','aclSha256']) {
        await assert.rejects(restoreLogicalArchive({...inputs,sourceFacts:{...facts,[field]:sha('different')}},
          {...operations,restore:()=>assert.fail('must stop before restoring')}),/source_facts_mismatch/);
      }
      const result=await restoreLogicalArchive(inputs,operations);
      assert.equal(result.inventorySha256,captured.inventorySha256);
      assert.deepEqual(result.databaseFacts,facts);
      assert.equal(result.enrollmentPreserved,true);
      assert.equal(result.objectVersion,pin.version);
      await assert.rejects(restoreLogicalArchive(inputs,{...operations,
        restore:()=>{throw Error('recovery_target_outcome_requires_independent_readback');},
        readback:async args=>({...await readback(args),databaseFacts:{...facts,activeHolds:0}})}),
      /readback_mismatch_reconcile/);
      assert.equal(query("select encode(value,'hex') from identity.fixture where id=1"),'abcd');
      let attempts=0,observations=0;
      await assert.rejects(restoreLogicalArchive(inputs,{...operations,
        restore:()=>{attempts++;throw Error('recovery_target_outcome_requires_independent_readback');},
        readback:args=>{observations++;return readback(args);}}),/ambiguous_commit_contents_match_reconcile/);
      assert.equal(attempts,1);assert.equal(observations,1);
      assert.throws(()=>load(),/independent_readback/);
      assert.equal(query('select count(*) from identity.fixture'),'1');
      const verifier=new pgClient.Client({host:local.PGHOST,port,user:local.PGUSER,password,database:'postgres',
        options:'-c default_transaction_read_only=on',ssl:{rejectUnauthorized:true,ca:readFileSync(local.PGSSLROOTCERT)}});
      try {
        await verifier.connect();
        const pins={target:child,role:local.PGUSER,expectedInventorySha256:captured.inventorySha256};
        const receipt=await verifyRestoredInventory(verifier,pins);
        assert.deepEqual(receipt,{branchId:child.id,inventorySha256:captured.inventorySha256,tables:9,sequences:1,
          enrollmentPreserved:true,databaseFacts:facts});
        query("insert into system.schema_migrations values('unexpected','drift')");
        await assert.rejects(verifyRestoredInventory(verifier,pins),/migration_ledger/);
        query("delete from system.schema_migrations where version='unexpected'");
        query("alter table identity.fixture add constraint synthetic_unvalidated foreign key (id) references identity.users(id) not valid");
        await assert.rejects(verifyRestoredInventory(verifier,pins),/hold_or_foreign_key_inventory/);
        query("alter table identity.fixture drop constraint synthetic_unvalidated");
        for(const id of [source.branchId,'vqa2g2xc9wsl','synthetic099'])
          await assert.rejects(verifyRestoredInventory(verifier,{...pins,target:{...child,id}}),/child_pins|source_session/);
        for (const [drift,repair] of [
          ['ALTER TABLE identity.admin_memberships DROP CONSTRAINT admin_memberships_user_id_fkey',
            'ALTER TABLE identity.admin_memberships ADD FOREIGN KEY (user_id) REFERENCES identity.users(id)'],
          ["CREATE OR REPLACE FUNCTION identity.fixture_read(int) RETURNS int LANGUAGE sql AS 'select $1 + 1'",
            "CREATE OR REPLACE FUNCTION identity.fixture_read(int) RETURNS int LANGUAGE sql AS 'select $1'"],
          ['ALTER TABLE identity.fixture ALTER COLUMN value DROP NOT NULL','ALTER TABLE identity.fixture ALTER COLUMN value SET NOT NULL'],
          ['CREATE INDEX fixture_value_idx ON identity.fixture(value)','DROP INDEX identity.fixture_value_idx'],
          ['CREATE POLICY fixture_visibility ON identity.fixture USING (false)','DROP POLICY fixture_visibility ON identity.fixture'],
          ['ALTER TABLE identity.fixture DISABLE TRIGGER keep_fixture','ALTER TABLE identity.fixture ENABLE TRIGGER keep_fixture'],
          ['ALTER SEQUENCE identity.fixture_seq INCREMENT BY 2','ALTER SEQUENCE identity.fixture_seq INCREMENT BY 1'],
          ['ALTER SEQUENCE identity.fixture_seq OWNED BY NONE','ALTER SEQUENCE identity.fixture_seq OWNED BY identity.fixture.id'],
          ['GRANT SELECT(value) ON identity.fixture TO PUBLIC','REVOKE SELECT(value) ON identity.fixture FROM PUBLIC'],
          ['ALTER TABLE identity.fixture OWNER TO fixture_reader','ALTER TABLE identity.fixture OWNER TO fixture_owner'],
          ['REVOKE EXECUTE ON FUNCTION identity.fixture_read(int) FROM PUBLIC','GRANT EXECUTE ON FUNCTION identity.fixture_read(int) TO PUBLIC'],
          ['ALTER DEFAULT PRIVILEGES IN SCHEMA identity GRANT SELECT ON TABLES TO fixture_reader',
            'ALTER DEFAULT PRIVILEGES IN SCHEMA identity REVOKE SELECT ON TABLES FROM fixture_reader'],
        ]) {
          query(drift);
          await assert.rejects(verifyRestoredInventory(verifier,pins),/restored_inventory_mismatch/);
          query(repair);
          assert.deepEqual(await verifyRestoredInventory(verifier,pins),receipt);
        }
        query("update identity.fixture set value=decode('eeee','hex')");
        await assert.rejects(verifyRestoredInventory(verifier,pins),/restored_inventory_mismatch/);
        query('insert into identity.email_credentials values(1)');
        await assert.rejects(verifyRestoredInventory(verifier,pins),/restored_enrollment/);
      } finally {await verifier.end();}
    } finally {
      if(existsSync(join(data,'postmaster.pid')))pg('pg_ctl',['-D',data,'-m','fast','-w','stop']);
      assert.equal(dirname(dir),resolve(tmpdir()));assert.match(basename(dir),/^lythaus-newcore-pair-[a-z0-9]+$/i);
      rmSync(dir,{recursive:true,maxRetries:8,retryDelay:150});
    }
  });
