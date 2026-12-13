// Offline only. Check out 2961ad91 with LF files, run npm ci at the root and
// apps/control-panel, then build that panel with Node 22.23.4. Use its pinned
// Playwright Chromium. Prepare a fresh PostgreSQL 17 cluster (postgres login,
// synthetic password disposable_fixture_only, cluster_name=fixture-no-import,
// listen_addresses=127.0.0.1, SSL on, test cert for localhost and 127.0.0.1).
// NODE_EXTRA_CA_CERTS=<test-ca> node --experimental-strip-types <this-file> <checkout> <port>
// Stop and remove the disposable cluster after the test. It accepts no DB URL.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, createHmac, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { extname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [directory, port, mode] = process.argv.slice(2);
assert.ok(!mode || mode === '--admin-candidate');
const adminCandidate = mode === '--admin-candidate';
assert.ok(directory && /^\d{4,5}$/.test(port) && Number(port) <= 65535);
const source = resolve(directory);
const git = (...args) => execFileSync('git',['-C',source,...args],{encoding:'utf8'}).trimEnd();
const serving = '2961ad91f9ad62ff3276f87195b0a7a821b559e1';
const coordinator = '7f87794ba454f270bda5257b8af76b1f6c4a7013';
assert.equal(git('rev-parse','HEAD'),serving);
if (adminCandidate) {
  const policy = 'apps/lythaus-admin-api/src/admin-access-runtime-policy.ts';
  const wrapper = 'apps/lythaus-admin-api/src/bootstrap-wrapper.ts';
  assert.deepEqual(git('status','--porcelain','--untracked-files=normal').split(/\r?\n/),[' M '+policy,' M '+wrapper]);
  assert.equal(git('hash-object','--path='+policy,policy),'e1252abd31937e8405e72a8efee18121b3de7939');
  assert.equal(git('hash-object','--path='+wrapper,wrapper),'24213606c8a7c85a9da7fadb2644bb0c971f7971');
} else assert.equal(git('status','--porcelain','--untracked-files=normal'),'');
assert.equal(process.version,'v22.23.4');
assert.equal(git('rev-parse',serving+':package-lock.json'),'dd9d70a13e5c690e34affb0bce61050df7b234d0');
assert.equal(git('rev-parse',serving+':apps/control-panel/package-lock.json'),'667b455cd64c2788f209c685ac9a8d3a4afe8c14');
assert.equal(git('rev-parse',serving+':api/openapi/openapi.yaml'),'a382ac54d8cbb10db061fc66eebe8a1c45ebfd0e');
assert.equal(git('rev-parse',coordinator+':api/openapi/openapi.yaml'),'1812e5beb274731e5c7e5b62b756b01748744a1c');
const targets = [
  ['lythaus-public-api',serving,{DB_APP_FRESH:'runtime'}],
  ['lythaus-admin-api',serving,{DB_ADMIN_FRESH:'admin',DB_PRIVACY_FRESH:'privacy'}],
  ['lythaus-jobs',serving,{DB_JOBS_FRESH:'jobs',DB_PRIVACY_FRESH:'privacy'}],
  ['lythaus-auth-acceptance-coordinator',coordinator,{DB_ADMIN_FRESH:'admin'}],
];
const receipt=JSON.parse(readFileSync(new URL('../../docs/evidence/production-cutover-bindings-2026-11-30.json',import.meta.url)));
const sourceConfigs = targets.map(([name,sha,labels]) => {
  const config=JSON.parse(git('show',sha+':apps/'+name+'/wrangler.jsonc'));
  const observed=receipt.productionBindings.find(worker=>worker.worker===config.name);
  assert.deepEqual(config.hyperdrive.map(({binding})=>binding).sort(),Object.keys(labels).sort());
  assert.deepEqual(Object.fromEntries(config.hyperdrive.map(x=>[x.binding,x.id])),observed.bindings);
  return config;
});
function swap(configs, destinations) {
  return configs.map((config,i)=>({...config,hyperdrive:config.hyperdrive.map(entry=>
    ({...entry,id:destinations[targets[i][2][entry.binding]]}))}));
}
const dbConfig=JSON.parse(readFileSync(new URL('../../infrastructure/cloudflare/production-database-transition.json',import.meta.url)));
const oldDrives=Object.fromEntries(Object.entries(dbConfig.rollback.connectors).map(([k,v])=>[k.replace('lythaus_',''),v]));
const newDrives={runtime:'fixture-runtime',admin:'fixture-admin',jobs:'fixture-jobs',privacy:'fixture-privacy'};
const selected=swap(sourceConfigs,newDrives);
assert.deepEqual(swap(selected,oldDrives),sourceConfigs);
assert.equal(selected.map(w=>w.hyperdrive.length).reduce((a,b)=>a+b),6);
for (const [i,config] of selected.entries()) {
  assert.deepEqual({...config,hyperdrive:sourceConfigs[i].hyperdrive},sourceConfigs[i]);
  for (const binding of config.hyperdrive) assert.equal(binding.id,newDrives[targets[i][2][binding.binding]]);
}
const headersFile='apps/control-panel/public/_headers', redirectsFile='apps/control-panel/public/_redirects';
assert.equal(git('rev-parse',serving+':'+headersFile),'a86cf1dd4188ff58378e4b45c5349581e7beb14e');
assert.equal(git('rev-parse',serving+':'+redirectsFile),'7797f7c6a7356b0d451d11a49925df854c22e978');
assert.match(git('show',serving+':apps/control-panel/src/pages/Flags.jsx'),/adminRequest\('moderation\/cases'\)/);

const requireSource=createRequire(resolve(source,'package.json'));
const pg=requireSource('pg');
const url=(name,user)=>'postgresql://'+user+':disposable_fixture_only@127.0.0.1:'+port+'/'+name+'?sslmode=verify-full';
async function open(name) {
  const client=new pg.Client({connectionString:url(name,'postgres')});
  await client.connect();
  assert.equal(client.connection.stream.authorized,true);
  const {rows:[target]}=await client.query(`SELECT current_database() AS db, current_user AS login,
    current_setting('cluster_name') AS cluster, current_setting('server_version_num')::int / 10000 AS major,
    NOT pg_is_in_recovery() AND inet_server_addr()='127.0.0.1'::inet AS loopback_primary`);
  assert.deepEqual(target,{db:name,login:'postgres',cluster:'fixture-no-import',major:17,loopback_primary:true});
  return client;
}
const issuer='https://access.fixture.invalid', audience='db-only-fixture', jwksPath=issuer+'/keys';
const key=randomBytes(32).toString('base64');
const pair=generateKeyPairSync('rsa',{modulusLength:2048});
const publicJwk={...pair.publicKey.export({format:'jwk'}),kid:'fixture',alg:'RS256',use:'sig'};
globalThis.fetch=async request=>{
  assert.equal(new URL(request instanceof Request ? request.url : request).href,jwksPath);
  return Response.json({keys:[publicJwk]});
};
const actor='019b0000-0000-7000-8000-000000000001';
const caseId='019b0000-0000-7000-8000-000000000002';
function assertion(subject, overrides = {}) {
  const now=Math.floor(Date.now()/1000);
  const pack=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
  const header=pack({alg:'RS256',kid:'fixture'});
  const body=pack({sub:subject,iss:issuer,aud:audience,iat:now,exp:now+120,...overrides});
  const payload=header+'.'+body;
  return payload+'.'+sign('sha256',Buffer.from(payload),pair.privateKey).toString('base64url');
}
const migrationsDir=resolve(source,'database/planetscale/migrations');
const files=readdirSync(migrationsDir).filter(f=>/^\d{4}_.+\.sql$/.test(f)).sort();
assert.equal(files.length,22);
async function seed(client,side) {
  for (const filename of files) await client.query(readFileSync(resolve(migrationsDir,filename),'utf8'));
  await client.query('GRANT USAGE ON SCHEMA identity,moderation,system TO fixture_admin');
  await client.query('GRANT SELECT ON identity.admin_memberships,moderation.cases,moderation.content_flags,moderation.decisions,system.audit_events TO fixture_admin');
  await client.query('GRANT SELECT,INSERT,UPDATE ON system.rate_limit_windows TO fixture_admin');
  if (side==='old') {
    await client.query("INSERT INTO moderation.cases(id,content_type,content_id,state,policy_version,source_event_id) VALUES ($1,'post',$1,'open','old-only',$1)",[caseId]);
  } else {
    await client.query("INSERT INTO identity.users(id,status) VALUES ($1,'locked')",[actor]);
    await client.query("INSERT INTO identity.admin_memberships(user_id,access_subject_hmac,role) VALUES ($1,$2,'administrator')",
      [actor,createHmac('sha256',key).update('new-admin').digest()]);
  }
}
const api=(await import(pathToFileURL(resolve(source,'apps/lythaus-admin-api/src/bootstrap-wrapper.ts')).href)).default;
const origin='https://admin.lythaus.co';
const candidateVersion='00000000-0000-4000-8000-000000000012', candidateTag='d'.repeat(40);
async function invoke(side,incoming) {
  const connectionString=url('fixture_'+side,'fixture_admin');
  return api.fetch(incoming,{
    ACCESS_TEAM_DOMAIN:'access.fixture.invalid',ACCESS_AUDIENCES:audience,ACCESS_JWKS_URL:jwksPath,ACCESS_SUBJECT_HMAC_KEY:key,
    CORS_ALLOWED_ORIGINS:origin,EXPECTED_HOSTNAMES:'admin.lythaus.co,admin-api.lythaus.co',
    WORKER_VERSION:adminCandidate ? {id:candidateVersion,tag:candidateTag} : {id:'synthetic',tag:serving},DB_ADMIN_FRESH:{connectionString},
  });
}
async function request(side,path,subject,status) {
  const headers={origin,...(subject ? {'cf-access-jwt-assertion':assertion(subject)} : {})};
  const response=await invoke(side,new Request(origin+'/api/admin/'+path,{headers}));
  const body=await response.json();
  assert.equal(response.status,status,JSON.stringify(body));
  assert.match(response.headers.get('content-type'),/application\/json/);
  assert.equal(response.headers.get('access-control-allow-origin'),origin);
  assert.equal(response.headers.get('access-control-allow-credentials'),'true');
  assert.equal(response.headers.get('cache-control'),'private, no-store');
  assert.ok(response.headers.get('x-correlation-id'));
  return body;
}
async function visitFlags() {
  const dist=resolve(source,'apps/control-panel/dist');
  const headerFile=readFileSync(resolve(dist,'_headers'),'utf8');
  assert.equal(headerFile.trimEnd(),git('show',serving+':'+headersFile));
  assert.equal(readFileSync(resolve(dist,'_redirects'),'utf8').trim(),'/* /index.html 200');
  const pageHeaders=Object.fromEntries(headerFile.split('\n\n')[0].split('\n').slice(1).map(line=>{
    const cut=line.indexOf(':'); return [line.slice(0,cut).trim().toLowerCase(),line.slice(cut+1).trim()];
  }));
  const html=readFileSync(resolve(dist,'index.html'));
  assert.equal(createHash('sha256').update(html).digest('hex'),'7f2d785b2c055e36f630471f1cc10f4fba67aa9ff2a49e8b02636c04f4c54037');
  const results=new Map();
  const {chromium}=requireSource('playwright');
  const browser=await chromium.launch({headless:true,args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']});
  try {
    const context=await browser.newContext({serviceWorkers:'block'});
    await context.route('**/*',async route=>{
      const req=route.request(), addr=new URL(req.url());
      if (addr.origin!==origin || req.method()!=='GET') return route.abort();
      if (addr.pathname==='/flags') return route.fulfill({status:200,headers:{...pageHeaders,'content-type':'text/html'},body:html});
      if (['/api/admin/health','/api/admin/moderation/cases'].includes(addr.pathname)) {
        const headers={...req.headers(),'cf-access-jwt-assertion':assertion('new-admin')};
        const result=await invoke('new',new Request(addr,{headers})), contents=await result.text();
        results.set(addr.pathname,{status:result.status,headers:result.headers,body:JSON.parse(contents)});
        return route.fulfill({status:result.status,headers:Object.fromEntries(result.headers),body:contents});
      }
      if (!/^\/(?:assets|icons|brand)\/[A-Za-z0-9_./-]+$/.test(addr.pathname) || addr.pathname.includes('..')) return route.abort();
      const types={'.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.ico':'image/x-icon','.webp':'image/webp'};
      const contentType=types[extname(addr.pathname)];
      if (!contentType) return route.abort();
      return route.fulfill({status:200,contentType,body:readFileSync(resolve(dist,'.'+addr.pathname))});
    });
    const page=await context.newPage();
    const response=await page.goto(origin+'/flags');
    assert.equal(response.status(),200);
    const received=await response.allHeaders();
    for (const [name,value] of Object.entries(pageHeaders)) assert.equal(received[name],value);
    await page.getByText('No moderation cases found.',{exact:true}).waitFor({timeout:10000});
    assert.equal(await page.title(),'Lythaus Control Panel');
    assert.deepEqual([...results.keys()],['/api/admin/health','/api/admin/moderation/cases']);
    for (const res of results.values()) {
      assert.equal(res.status,200);
      assert.match(res.headers.get('content-type'),/application\/json/);
      assert.equal(res.headers.get('cache-control'),'private, no-store');
      assert.ok(res.headers.get('x-correlation-id'));
      const expected=['cache-control','content-type','x-correlation-id'];
      if (adminCandidate) {
        expected.push('x-lythaus-source-sha','x-lythaus-worker-version');
        assert.equal(res.headers.get('x-lythaus-source-sha'),candidateTag);
        assert.equal(res.headers.get('x-lythaus-worker-version'),candidateVersion);
      }
      assert.deepEqual([...res.headers.keys()].filter(name=>!name.startsWith('access-control-') && name!=='vary'),expected);
    }
    const health=results.get('/api/admin/health').body;
    assert.equal(health.status,'ok'); assert.ok(Number.isFinite(Date.parse(health.database.database_time)));
    assert.deepEqual(results.get('/api/admin/moderation/cases').body,{items:[]});
  } finally { await browser.close(); }
}
const clients=[];
try {
  const control=await open('postgres'); clients.push(control);
  assert.equal((await control.query("SELECT datname FROM pg_database WHERE datname IN ('fixture_old','fixture_new')")).rowCount,0);
  await control.query("CREATE ROLE fixture_admin LOGIN NOINHERIT PASSWORD 'disposable_fixture_only'");
  for (const side of ['old','new']) {
    await control.query('CREATE DATABASE fixture_'+side);
    const local=await open('fixture_'+side); clients.push(local); await seed(local,side);
  }
  const [,oldDb,newDb]=clients;
  const counts=async db=>(await db.query(`SELECT (SELECT count(*)::int FROM moderation.cases) AS cases,
    (SELECT count(*)::int FROM identity.admin_memberships) AS memberships,
    (SELECT coalesce(sum(request_count),0)::int FROM system.rate_limit_windows) AS requests`)).rows[0];
  const oldBaseline={cases:1,memberships:0,requests:0}, newBaseline={cases:0,memberships:1,requests:0};
  assert.deepEqual(await counts(oldDb),oldBaseline); assert.deepEqual(await counts(newDb),newBaseline);
  assert.equal((await request('new','moderation/cases',undefined,401)).error,'access_required');
  assert.equal((await request('new','moderation/cases','outsider',403)).error,'admin_role_required');
  assert.equal((await request('old','moderation/cases','new-admin',403)).error,'admin_role_required');
  if (adminCandidate) {
    for (const claims of [{sub:undefined,email:'new-admin'},{sub:' '},{iss:issuer+'/wrong'},{aud:'wrong'},{exp:undefined}]) {
      const response=await invoke('new',new Request(origin+'/api/admin/moderation/cases',{headers:{
        origin,'cf-access-jwt-assertion':assertion('new-admin',claims),
      }}));
      assert.equal(response.status,401);
      assert.equal(response.headers.has('x-lythaus-worker-version'),false);
    }
  }
  assert.deepEqual(await counts(oldDb),oldBaseline); assert.deepEqual(await counts(newDb),newBaseline);
  await visitFlags();
  assert.deepEqual(await counts(oldDb),oldBaseline); assert.deepEqual(await counts(newDb),{...newBaseline,requests:2});
  console.log(JSON.stringify({workers:4,syntheticBindingChanges:6,pagesHeadersAndRedirectsPinned:true,
    syntheticBrowserFlags:'empty-state-rendered',apiProvenanceHeaders:adminCandidate,signedClaimsRejections:adminCandidate ? 5 : 0,
    unauthorized:401,nonmember:403,moderation:200,health:200,oldCases:1,newCases:0,newRateLimitWrites:2,oldWrites:0}));
} finally { for (const client of clients.reverse()) await client.end(); }
