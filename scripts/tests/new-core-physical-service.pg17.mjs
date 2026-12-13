import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { buildPhysicalLoadWorker, buildPhysicalServiceWorker } from '../ci/build-new-core-physical-service-worker.mjs';
const require=createRequire(import.meta.url);
const {Miniflare,convertV4MiniflareOptions}=createRequire(require.resolve('wrangler/package.json'))('miniflare');

test('private Workerd probes reject the disposable non-primary target for all three native bindings',async t=>{
  const local=new URL(process.env.PLANETSCALE_PG17_TEST_DATABASE_URL);
  assert.equal(local.hostname,'127.0.0.1'); assert.equal(local.pathname,'/lythaus_auth_test_erasure');
  const roles=JSON.parse(process.env.ERASURE_FIXTURE_LOGINS), script=await buildPhysicalServiceWorker(),
    loadScript=await buildPhysicalLoadWorker(), secret='a'.repeat(48);
  const names={runtime:'DB_APP_FRESH',jobs:'DB_JOBS_FRESH',privacy:'DB_PRIVACY_FRESH'};
  const workers=Object.entries(names).map(([role,binding])=>{
    const login=roles['lythaus_'+role], url=new URL(local);
    url.username=login.user; url.password=login.password;
    return {name:role,modules:true,script,compatibilityDate:'2026-07-27',compatibilityFlags:['nodejs_compat'],
      bindings:{PHYSICAL_ROLE:role,PHYSICAL_PROBE_SECRET:secret},hyperdrives:{[binding]:url.href},
      outboundService:()=>new Response(null,{status:403})};
  });
  const loadWorkers=Object.keys(names).map(role=>{
    const login=roles['lythaus_'+role], url=new URL(local);
    url.username=login.user; url.password=login.password;
    return {name:role+'-load',modules:true,script:loadScript,compatibilityDate:'2026-07-27',compatibilityFlags:['nodejs_compat'],
      bindings:{PHYSICAL_ROLE:role,PHYSICAL_LOAD_ENABLED:'true',PHYSICAL_PROBE_SECRET:secret},hyperdrives:{DB_LOAD:url.href},
      outboundService:()=>new Response(null,{status:403})};
  });
  const mf=new Miniflare(convertV4MiniflareOptions({host:'127.0.0.1',workers:[...workers,...loadWorkers]}));
  t.after(()=>mf.dispose());
  for (const role of Object.keys(names)) {
    const worker=await mf.getWorker(role);
    const response=await worker.fetch('https://private.invalid/',{method:'POST',headers:{authorization:'Bearer '+secret}});
    assert.equal(response.status,503,role);
    assert.deepEqual(await response.json(),{status:'PHYSICAL_SERVICE_CHECK_FAILED',reason:'session_or_fingerprint'},role);
    const load=await mf.getWorker(role+'-load');
    const rejected=await load.fetch('https://private.invalid/',{method:'POST',headers:{authorization:'Bearer '+secret}});
    assert.equal(rejected.status,503,role); assert.deepEqual(await rejected.json(),{status:'LOAD_SESSION_STOPPED'},role);
  }
});
