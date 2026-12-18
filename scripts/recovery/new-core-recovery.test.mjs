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
import { createTarget, privateTargetEnvironment, restoreGuard, restoreInOneTransaction, targetBodies } from './new-core-targets.mjs';
import { captureNewCore, dumpFromSnapshot, qualifyTemporaryReader, readSnapshot } from './new-core-snapshot.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');
const now=Date.parse('2026-12-10T17:31:00.000Z');
const plan={windowStart:'2026-12-10T17:30:00.000Z',windowEnd:'2026-12-10T19:30:00.000Z',cleanupDecisionAt:'2026-12-10T19:15:00.000Z',
  target:{organization:'lythaus',database:'lythaus-new-core',dbId:'87dbkhprjh30',branch:'main',branchId:'xwkb9quljkzd',logicalDatabase:'postgres'},
  branchDeletionProtected:true, backup:{protected:true,id:'a87h5a6uuk71',startedAt:'2026-12-10T07:46:05.460Z',completedAt:'2026-12-10T07:48:09.362Z',
    expiresAt:'2026-12-12T07:46:04.983Z',volumeBytes:26*2**30},
  budget:{status:'WITHIN_PROPOSED_CEILING',ceilingUsd:10,totalUpperUsd:8.1},
  targets:['native','r2'].map(k=>({name:'clean-'+k+'-20261210-a',region:'eu-central',cluster:'PS_5_AWS_ARM',replicas:0,
    minimumStorageGiB:26,maximumStorageGiB:26,iops:3000,throughputMiBs:125}))};
const child={name:plan.targets[1].name,id:'synthetic012',deleted_at:null,kind:'postgresql',region:{slug:'eu-central'},deletion_protected:false};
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
test('only pinned branch-qualified TLS target is eligible for SQL',()=>{
  const env=privateTargetEnvironment(uri,child);
  assert.equal(env.PGSSLMODE,'verify-full');
  assert.equal(env.PGSSLROOTCERT,'system');
  assert.equal(env.PGGSSENCMODE,'disable');
  assert.equal(env.PGSSLMINPROTOCOLVERSION,'TLSv1.2');
  assert.equal(env.PGHOST,'aws-eu-central-1-2.pg.psdb.cloud');
  assert.equal(env.PGPORT,'5432');
  for(const bad of [uri.replace('synthetic012','xwkb9quljkzd'),uri.replace('verify-full','require'),uri.replace('5432','6432'),
    uri.replace('aws-eu-central','wrong-host'),uri.replace('/postgres?','/another?')]) assert.throws(()=>privateTargetEnvironment(bad,child));
  assert.throws(()=>privateTargetEnvironment(uri,{...child,id:'vqa2g2xc9wsl'}));
});
test('restore renders offline and passes only pinned libpq TLS options to the transaction',()=>{
  const calls=[];
  const run=(program,args,{env,input})=>{
    calls.push(basename(program));
    if (basename(program)==='pg_restore') {
      assert.deepEqual(args,['--file=-']);
      assert.equal(env.PGHOST,undefined);
      assert.equal(env.PGPASSWORD,undefined);
      return {status:0,stdout:Buffer.from('SELECT 1;')};
    }
    assert.equal(basename(program),'psql');
    assert.ok(args.includes('--single-transaction') && args.includes('--no-psqlrc'));
    for (const name of ['PGHOST','PGPORT','PGSSLMODE','PGSSLROOTCERT','PGGSSENCMODE','PGSSLMINPROTOCOLVERSION']) {
      assert.equal(env[name],privateTargetEnvironment(uri,child)[name]);
    }
    assert.match(input.toString(),/pg_stat_ssl/);
    return {status:0};
  };
  restoreInOneTransaction({...material(Buffer.from('PGDMPfixture')),target:child,connectionString:uri,
    pgBin:'fixture',run,now,cleanupAt:plan.cleanupDecisionAt});
  assert.deepEqual(calls,['pg_restore','psql']);
  assert.match(restoreGuard('fixture_owner',child.id,true),/pg_stat_ssl/);
});
test('disposable reader cannot opt out of server-side TLS verification',async()=>{
  const client={query:async text=>{
    if (text.startsWith('SELECT current_database')) {
      assert.match(text,/pg_stat_ssl/);
      return {rows:[{verified:false}]};
    }
  }};
  await assert.rejects(readSnapshot(client,{role:'fixture_owner',branch:child.id,database:'postgres',schemas:['identity']},
    ()=>assert.fail(),true),/source_session/);
});
test('source capture rejects a disposable or old branch before opening a connection',async()=>{
  for (const raw of [uri,uri.replace('synthetic012','vqa2g2xc9wsl'),uri.replace('synthetic012','xwkb9quljkzd')])
    await assert.rejects(captureNewCore({connectionString:raw,pgBin:'unused'}),/credential_target/);
});
test('logical source requires a privately delivered run-specific expiring read-only provider role',async t=>{
  const id='fixture01234', role='pscale_api_'+id;
  const row={type:'BranchRole',id,name:'lythaus-recovery-reader-123',branch:{id:source.branchId,name:'main'},
    database_name:'postgres',base_username:role,username:role+'.'+source.branchId,ready:true,default:false,
    expired:false,with_replication:false,dropped_at:null,disabled_at:null,deleted_at:null,inherited_roles:['pg_read_all_data'],
    created_at:new Date(now-60000).toISOString(),expires_at:new Date(now+900000).toISOString()};
  assert.equal(qualifyTemporaryReader(row,id,123,now),role);
  const connectionString=uri.replace('fixture_owner.synthetic012',row.username);
  let peer;
  const connect=t.mock.method(pgClient.Client.prototype,'connect',async function(){
    assert.equal(this.host,'aws-eu-central-1-2.pg.psdb.cloud');
    assert.equal(this.ssl.rejectUnauthorized,true);
    assert.equal(this.ssl.servername,this.host);
    assert.equal(this.ssl.minVersion,'TLSv1.2');
    this.connection.stream=peer;
  });
  const query=t.mock.method(pgClient.Client.prototype,'query',()=>assert.fail('SQL before TLS verification'));
  t.mock.method(pgClient.Client.prototype,'end',async()=>{});
  for (peer of [{encrypted:false},{encrypted:true,authorized:false},{encrypted:true,authorized:true,
    getPeerCertificate:()=>({raw:Buffer.from('fixture'),subjectaltname:'DNS:wrong.invalid'})}]) {
    await assert.rejects(captureNewCore({connectionString,roleId:id,runId:123,readRole:async()=>row,now}),
      {message:'recovery_snapshot_tls_unverified'});
  }
  assert.equal(connect.mock.callCount(),3);
  assert.equal(query.mock.callCount(),0);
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
      query("create schema identity; create table identity.fixture(id int primary key,value bytea not null); insert into identity.fixture values(1,decode('abcd','hex'));",'recovery_source');
      const src={role:'fixture_owner',branch:child.id,database:'recovery_source',schemas:['identity']};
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
      assert.equal(captured.tables,1);
      assert.equal(query("SELECT encode(value,'hex') FROM identity.fixture WHERE id=1",src.database),'eeee');
      const {dump}=captured;
      const input=material(dump), identity=await generateIdentity();
      const {ciphertext,receipt}=await encryptSnapshot(input,await identityToRecipient(identity));
      const pin={...receipt,key,version:'pg-fixture'};
      const archive=await recoverSnapshot(pin,identity,p=>retrieveFromR2(p,href,async()=>({version:p.version,bytes:p.bytes}),
        {request:async()=>new Response(ciphertext,{headers:{'Content-Length':p.bytes}}),now}));
      const runner=(p,args,opts)=>spawnSync(p,args,{...opts,env:{...local,...opts.env,PGHOST:local.PGHOST,PGPORT:local.PGPORT,
        PGUSER:local.PGUSER,PGPASSWORD:local.PGPASSWORD,PGSSLROOTCERT:local.PGSSLROOTCERT}});
      const load=(target=child,connectionString=uri)=>restoreInOneTransaction({...archive,target,connectionString,pgBin:bin,run:runner,now,cleanupAt:plan.cleanupDecisionAt});
      assert.throws(()=>load({...child,id:'synthetic099'},uri.replace('synthetic012','synthetic099')),/independent_readback/);
      assert.equal(query("select to_regclass('identity.fixture') is null"),'t');
      load();assert.equal(query("select encode(value,'hex') from identity.fixture where id=1"),'abcd');
      assert.throws(()=>load(),/independent_readback/);
      assert.equal(query('select count(*) from identity.fixture'),'1');
    } finally {
      if(existsSync(join(data,'postmaster.pid')))pg('pg_ctl',['-D',data,'-m','fast','-w','stop']);
      assert.equal(dirname(dir),resolve(tmpdir()));assert.match(basename(dir),/^lythaus-newcore-pair-[a-z0-9]+$/i);
      rmSync(dir,{recursive:true,maxRetries:8,retryDelay:150});
    }
  });
