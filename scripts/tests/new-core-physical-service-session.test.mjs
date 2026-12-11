import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectPhysicalService } from '../ci/new-core-physical-service-session.mjs';
import { buildPhysicalLoadWorker, buildPhysicalServiceWorker } from '../ci/build-new-core-physical-service-worker.mjs';
import { createRequire } from 'node:module';
const require=createRequire(import.meta.url);
const {Miniflare,convertV4MiniflareOptions}=createRequire(require.resolve('wrangler/package.json'))('miniflare');

function fixture(mode) {
  const calls=[];
  const client={on(){},async connect(){calls.push('connect');},async query(q){calls.push(q);},async end(){calls.push('end');}};
  const checks=[...Array.from({length:8},()=>({category:'protected data',expected:false,actual:mode==='denied'})),
    {category:'reviewed grant',expected:true,actual:true},{category:'application read',expected:true,actual:true},
    {category:'reviewed grant',kind:'table',object:'fixture.operational',privilege:'DELETE',expected:true,actual:true},
    {category:'deletion inventory',object:'fixture.operational',privilege:'DELETE',expected:false,actual:true},
    {category:'deletion inventory',object:'fixture.unrelated',privilege:'DELETE',expected:null,actual:mode==='unreviewed_delete'}];
  return {calls,client,inspect:async()=>({checks})};
}
test('physical session uses a single read-only transaction and protected checks',async()=>{
  const f=fixture(); const result=await inspectPhysicalService({...f,pin:{group:'lythaus_jobs'}});
  assert.equal(result.protectedBoundary,true);
  assert.deepEqual(f.calls,['connect','BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY','SET LOCAL search_path=pg_catalog','ROLLBACK','end']);
  const bad=fixture('denied'); await assert.rejects(()=>inspectPhysicalService({...bad,pin:{group:'lythaus_jobs'}}));
  assert.equal(bad.calls.at(-1),'end');
});
test('bundled load worker remains inert unless separately enabled',async t=>{
  const script=await buildPhysicalLoadWorker(), secret='a'.repeat(48);
  const mf=new Miniflare(convertV4MiniflareOptions({modules:true,script,compatibilityDate:'2026-07-27',compatibilityFlags:['nodejs_compat'],
    bindings:{PHYSICAL_ROLE:'runtime',PHYSICAL_PROBE_SECRET:secret}}));
  t.after(()=>mf.dispose());
  const response=await mf.dispatchFetch('https://private.invalid/',{method:'POST',headers:{authorization:'Bearer '+secret}});
  assert.equal(response.status,404);
});
test('bundled non-serving worker denies anonymous and unavailable native binding',async t=>{
  const script=await buildPhysicalServiceWorker(), secret='a'.repeat(48);
  const mf=new Miniflare(convertV4MiniflareOptions({modules:true,script,compatibilityDate:'2026-07-27',compatibilityFlags:['nodejs_compat'],
    bindings:{PHYSICAL_ROLE:'runtime',PHYSICAL_PROBE_SECRET:secret}}));
  t.after(()=>mf.dispose());
  assert.equal((await mf.dispatchFetch('https://private.invalid/',{method:'POST'})).status,404);
  const response=await mf.dispatchFetch('https://private.invalid/',{method:'POST',headers:{authorization:'Bearer '+secret}});
  assert.equal(response.status,503); assert.deepEqual(await response.json(),{status:'PHYSICAL_SERVICE_CHECK_FAILED',reason:'unavailable'});
});
