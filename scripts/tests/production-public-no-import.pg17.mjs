// Offline rehearsal. Pass the clean serving checkout; PG_BINDIR and OPENSSL point to existing local binaries.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const source = path.resolve(process.argv[2]);
const serving = '2961ad91f9ad62ff3276f87195b0a7a821b559e1';
const git = (...args) => execFileSync('git',['-C',source,...args],{encoding:'utf8'}).trim();
assert.equal(git('rev-parse','HEAD'),serving);
assert.equal(git('status','--porcelain'),'');
assert.equal(git('rev-parse','HEAD:package-lock.json'),'dd9d70a13e5c690e34affb0bce61050df7b234d0');
assert.match(git('show','HEAD:apps/lythaus-public-api/src/worker.ts'), /export \{ default \} from '.\/index.ts'/);
assert.equal(process.version,'v22.23.4');
const pg = createRequire(path.join(source,'package.json'))('pg');
const api = (await import(pathToFileURL(path.join(source,'apps/lythaus-public-api/src/index.ts')).href)).default;
const bin = process.env.PG_BINDIR, openssl = process.env.OPENSSL;
assert.ok(path.isAbsolute(bin) && path.isAbsolute(openssl));
const exe = program => path.join(bin,program + (process.platform === 'win32' ? '.exe' : ''));
function invoke(program,args,options={}) {
  const result = spawnSync(program,args,{windowsHide:true,encoding:'utf8',...options});
  if (result.status !== 0 || result.error) throw new Error(path.basename(program)+' failed ('+result.status+'): '+(result.error?.code ?? result.stderr?.trim() ?? ''));
}
const parent = os.tmpdir();
const temp = mkdtempSync(path.join(parent,'lythaus-public-pg17-'));
const data = path.join(temp,'data'), ca = path.join(data,'server.crt'), pwFile = path.join(temp,'init.pw');
const controlPassword = randomBytes(32).toString('hex'), appPassword = randomBytes(32).toString('hex');
const reserve = net.createServer();
await new Promise((resolve,reject) => {reserve.once('error',reject); reserve.listen(0,'127.0.0.1',resolve);});
const port = reserve.address().port;
await new Promise((resolve,reject) => reserve.close(error => error ? reject(error) : resolve()));
const sourceDb = 'lythaus_auth_test_public_source', destinationDb = 'lythaus_auth_test_public_destination';
function url(database, role='postgres') {
  const target = new URL('postgresql://127.0.0.1:'+port+'/'+database);
  target.username=role; target.password=role === 'postgres' ? controlPassword : appPassword;
  target.searchParams.set('sslmode','verify-full'); target.searchParams.set('sslrootcert',ca);
  return target.href;
}
const clients = [];
async function connect(database,role='postgres') {
  const client=new pg.Client({connectionString:url(database,role),connectionTimeoutMillis:5000});
  await client.connect();
  clients.push(client);
  assert.equal(client.connection.stream.authorized,true);
  const check=await client.query("SELECT current_database() AS db,current_user AS login,current_setting('cluster_name') AS cluster,inheriting.rolsuper,inet_server_addr()='127.0.0.1'::inet AND NOT pg_is_in_recovery() AS primary FROM pg_roles inheriting WHERE rolname=current_user");
  assert.deepEqual(check.rows[0],{db:database,login:role,cluster:'lythaus-public-fixture',rolsuper:role==='postgres',primary:true});
  return client;
}
const publicOrigin='https://app.lythaus.test', apiOrigin='https://api.lythaus.test', login='fixture_public_runtime';
let outbound=0;
globalThis.fetch = () => {outbound++; throw new Error('fixture rejected outbound call');};
async function read(database,route,status,expectedCache) {
  const response=await api.fetch(new Request(apiOrigin+route,{headers:{origin:publicOrigin,'cf-connecting-ip':'192.0.2.77'}}),
    {DB_APP_FRESH:{connectionString:url(database,login)},EXPECTED_HOSTNAMES:'api.lythaus.test',CORS_ALLOWED_ORIGINS:publicOrigin,
      WORKER_VERSION:{id:'synthetic-local',tag:serving}});
  const body=await response.json();
  assert.equal(response.status,status,body.error);
  assert.match(response.headers.get('content-type'),/application\/json/);
  assert.equal(response.headers.get('access-control-allow-origin'),publicOrigin);
  assert.equal(response.headers.get('cache-control'),expectedCache);
  return body;
}
const feed=(db)=>read(db,'/api/feed/discover',200,'public, s-maxage=30, stale-while-revalidate=60');
const id=n=>'019b0000-0000-7000-8000-'+String(n).padStart(12,'0');
async function seed(client,actor,post,side) {
  await client.query("INSERT INTO identity.users(id,status) VALUES ($1,'active')",[actor]);
  await client.query("INSERT INTO content.posts(id,author_id,body,declared_creation_mode,moderation_state,visibility,published_at) VALUES($1,$2,$3,'human','allowed','public',now())",[post,actor,'SYNTHETIC_PUBLIC_'+side]);
  await client.query("INSERT INTO content.content_declarations(post_id,declared_creation_mode,public_label) VALUES($1,'human','Human-authored')",[post]);
}
const postCount=async (client,post)=> Number((await client.query('SELECT count(*) FROM content.posts WHERE id=$1',[post])).rows[0].count);
const rateCount=async client=> Number((await client.query("SELECT coalesce(sum(request_count),0) AS n FROM system.rate_limit_windows WHERE scope='public-api'")).rows[0].n);
let started=false;
try {
  writeFileSync(pwFile,controlPassword+'\n',{mode:0o600,flag:'wx'});
  invoke(exe('initdb'),['-D',data,'-U','postgres','-A','scram-sha-256','--pwfile='+pwFile,'--locale=C','--encoding=UTF8']);
  rmSync(pwFile);
  invoke(openssl,['req','-x509','-newkey','rsa:2048','-nodes','-sha256','-days','1','-subj','/CN=localhost',
    '-addext','subjectAltName=DNS:localhost,IP:127.0.0.1','-keyout',path.join(data,'server.key'),'-out',ca]);
  invoke(exe('pg_ctl'),['-D',data,'-l',path.join(temp,'postgres.log'),'-w','-o','-h 127.0.0.1 -p '+port+' -c ssl=on -c cluster_name=lythaus-public-fixture','start'],{stdio:'ignore'});
  started=true;
  const admin=await connect('postgres');
  const version=(await admin.query('SHOW server_version')).rows[0].server_version;
  assert.match(version,/^17\./);
  for (const database of [sourceDb,destinationDb]) {
    await admin.query('CREATE DATABASE '+database);
    invoke(process.execPath,['scripts/ci/validate-planetscale-postgres17.mjs'],{cwd:source,
      env:{...process.env,PLANETSCALE_PG17_TEST_DATABASE_URL:url(database)}});
  }
  await admin.query("CREATE ROLE fixture_public_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '"+appPassword+"'");
  await admin.query('GRANT lythaus_runtime TO fixture_public_runtime WITH INHERIT TRUE, SET FALSE, ADMIN FALSE');
  const old=await connect(sourceDb), destination=await connect(destinationDb), runtime=await connect(destinationDb,login);
  const edges=await runtime.query(`SELECT parent.rolname, m.inherit_option, m.set_option, m.admin_option,
    self.rolsuper OR self.rolcreatedb OR self.rolcreaterole OR self.rolreplication OR self.rolbypassrls AS elevated
    FROM pg_auth_members m JOIN pg_roles parent ON parent.oid=m.roleid JOIN pg_roles self ON self.oid=m.member
    WHERE self.rolname=current_user`);
  assert.deepEqual(edges.rows,[{rolname:'lythaus_runtime',inherit_option:true,set_option:false,admin_option:false,elevated:false}]);
  const ledger=async client=> Number((await client.query('SELECT count(*) FROM system.schema_migrations')).rows[0].count);
  assert.equal(await ledger(old),22); assert.equal(await ledger(destination),22);
  const flags=await runtime.query("SELECT current_user=session_user AS direct, has_table_privilege(current_user,'content.posts','SELECT') AS reads, has_table_privilege(current_user,'identity.admin_memberships','UPDATE') AS edits_membership, has_schema_privilege(current_user,'content','CREATE') AS ddl, has_function_privilege(current_user,'identity.bootstrap_first_administrator(uuid,bytea,uuid,text)','EXECUTE') AS bootstrap");
  assert.deepEqual(flags.rows[0],{direct:true,reads:true,edits_membership:false,ddl:false,bootstrap:false});
  for (const sql of ["UPDATE identity.admin_memberships SET active=false WHERE false","SELECT id FROM privacy.legal_holds LIMIT 0","CREATE TABLE content.fixture_denied(id integer)"]) {
    await runtime.query('BEGIN');
    try { await assert.rejects(runtime.query(sql),error=> error.code==='42501'); }
    finally { await runtime.query('ROLLBACK'); }
  }
  await seed(old,id(1),id(2),'SOURCE');
  assert.deepEqual((await feed(sourceDb)).items.map(p=>p.id),[id(2)]);
  const oldRate=await rateCount(old), initialDestinationRate=await rateCount(destination);
  assert.ok(oldRate>0);
  assert.deepEqual((await feed(destinationDb)).items,[]);
  assert.equal((await read(destinationDb,'/api/posts/'+id(2),404,'private, no-store')).error,'post_not_found');
  await seed(destination,id(3),id(4),'DESTINATION');
  const cleanFeed=await feed(destinationDb);
  assert.deepEqual(cleanFeed.items.map(p=>p.id),[id(4)]);
  assert.equal(cleanFeed.items[0].body,'SYNTHETIC_PUBLIC_DESTINATION');
  const cleanPost=await read(destinationDb,'/api/posts/'+id(4),200,'public, max-age=15, s-maxage=15');
  assert.equal(cleanPost.post.id,id(4)); assert.equal(cleanPost.post.body,'SYNTHETIC_PUBLIC_DESTINATION');
  assert.equal((await read(destinationDb,'/api/feed',401,'private, no-store')).error,'authentication_required');
  assert.equal(await postCount(destination,id(2)),0); assert.equal(await postCount(old,id(4)),0);
  const destinationRequests=await rateCount(destination)-initialDestinationRate;
  assert.equal(destinationRequests,5); assert.equal(await rateCount(old),oldRate); assert.equal(outbound,0);
  console.log(JSON.stringify({source:serving,postgres:version,migrationsPerTarget:22,tlsVerified:true,
    sourceFeed:200,emptyDestinationFeed:200,emptyItems:0,sourceOnlyPostOnDestination:404,
    seededDestinationFeed:200,seededDestinationPost:200,guestPersonalFeed:401,
    sourceRateDeltaAfterSwitch:0,destinationRateDelta:destinationRequests,crossTargetPostRows:0,
    runtimeInheritOnly:true,bootstrapExecute:false,privilegedOperationsDenied:3,outboundCalls:outbound}));
} finally {
  await Promise.allSettled(clients.map(client=>client.end()));
  if (started) invoke(exe('pg_ctl'),['-D',data,'-m','fast','-w','stop']);
  assert.equal(path.dirname(temp),parent);
  assert.ok(path.basename(temp).startsWith('lythaus-public-pg17-'));
  rmSync(temp,{recursive:true,force:true,maxRetries:5,retryDelay:400});
}
