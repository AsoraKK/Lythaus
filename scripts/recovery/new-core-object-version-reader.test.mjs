import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname,join } from 'node:path';
import test from 'node:test';
import { retrieveFromR2 } from './new-core-archive.mjs';
import { readArchiveHead } from './new-core-archive-head.mjs';

const require = createRequire(import.meta.url);
const {Miniflare,convertV4MiniflareOptions} = createRequire(require.resolve('wrangler/package.json'))('miniflare');
const root = dirname(fileURLToPath(import.meta.url));
const rejectHttp = 'export default {fetch(){return new Response(null,{status:404})}}';
const bucket = 'disposable-archive-version-test';
const pins = {BACKUP_ID:'synthetic001',REHEARSAL_RUN_ID:'10000001',ARCHIVE_PREFIX:'held'};
const key = 'held/new-core/synthetic001/10000001.age';

test('the reader admits only the reviewed UTC window and withholds a late HEAD result',async () => {
  const start=Date.parse('2026-12-11T12:00:00.000Z'),end=start+7200000;
  const iso=n=>new Date(n).toISOString();
  let heads=0;
  const env={WINDOW_START:iso(start),WINDOW_END:iso(end),ARCHIVE:{head:async requested=>{
    heads++;assert.equal(requested,key);return {version:'fixture'};
  }}};
  for (const invalid of [{WINDOW_END:undefined},{WINDOW_START:'2026-12-11'},
    {WINDOW_END:iso(start)},{WINDOW_END:iso(end+1)}]) {
    await assert.rejects(readArchiveHead({...env,...invalid},key,()=>start),/recovery_observer_window/);
  }
  for (const now of [start-1,end,end+1]) {
    await assert.rejects(readArchiveHead(env,key,()=>now),/recovery_observer_window/);
  }
  assert.equal(heads,0);
  for (const times of [[end-1,end],[end-1,end+1],[start+1,start]]) {
    await assert.rejects(readArchiveHead(env,key,()=>times.shift()),/recovery_observer_window/);
  }
  assert.equal(heads,3);
  assert.equal((await readArchiveHead(env,key,()=>start)).version,'fixture');
});

test('private workerd RPC identifies the exact upload, even when a replacement has identical bytes',async () => {
  const at=Date.now();
  const window={WINDOW_START:new Date(at-60000).toISOString(),WINDOW_END:new Date(at+60000).toISOString()};
  const expired={WINDOW_START:new Date(at-120000).toISOString(),WINDOW_END:new Date(at-60000).toISOString()};
  const modules=['new-core-object-version-reader.mjs','new-core-archive-head.mjs'].map(file=>({type:'ESModule',path:join(root,file)}));
  const runtime = new Miniflare(convertV4MiniflareOptions({host:'127.0.0.1',workers:[
    {name:'ordinary',script:rejectHttp},
    {name:'independent-reader',modulesRoot:root,modules,bindings:{...pins,...window},r2Buckets:{ARCHIVE:bucket}},
    {name:'expired-reader',modulesRoot:root,modules,bindings:{...pins,...expired},r2Buckets:{ARCHIVE:bucket}},
    {name:'fixture-writer',script:rejectHttp,r2Buckets:{TEST_UPLOAD:bucket}},
    {name:'fixture-controller',script:'export default {async fetch(_request,env){return Response.json(await env.OBSERVER.observe())}}',
      serviceBindings:{OBSERVER:{name:'independent-reader',entrypoint:'RecoveryObjectVersion'},
        EXPIRED:{name:'expired-reader',entrypoint:'RecoveryObjectVersion'}}},
  ].map(worker => ({modules:true,...worker,compatibilityDate:'2026-07-27'}))}));
  try {
    const writer = await runtime.getR2Bucket('TEST_UPLOAD','fixture-writer');
    const {OBSERVER,EXPIRED} = await runtime.getBindings('fixture-controller');
    const controller = await runtime.getWorker('fixture-controller');
    const observe = async () => (await controller.fetch('https://fixture.invalid/')).json();
    await writer.put('held/new-core/synthetic001/20000002.age','unrelated');
    assert.equal(await observe(),null);
    await assert.rejects(async () => EXPIRED.observe(),/recovery_observer_window/);
    await assert.rejects(async () => OBSERVER.observe('held/new-core/synthetic001/20000002.age'),/recovery_observer_scope/);
    assert.equal(Object.keys(await runtime.getBindings('ordinary')).includes('OBSERVER'),false);
    for (const name of ['ordinary','independent-reader']) {
      const worker = await runtime.getWorker(name);
      const response = await worker.fetch('https://fixture.invalid/' + key);
      assert.equal(response.status,404);
      assert.equal(await response.text(),'');
    }
    const bytes = Buffer.from('synthetic encrypted archive fixture');
    const first = await writer.put(key,bytes);
    const receipt = await observe();
    assert.deepEqual(receipt,{version:first.version,bytes:bytes.length});
    const sha256=createHash('sha256').update(bytes).digest('hex');
    const pin={...receipt,key,sha256,manifestSha256:'a'.repeat(64),recipientSha256:'b'.repeat(64)};
    const href='https://e5b7ae46e04698f507b7e4b3d4ef1af0.eu.r2.cloudflarestorage.com/lythaus-cutover-recovery-eu/'+key
      +'?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-SignedHeaders=host&X-Amz-Signature='+'9'.repeat(64)
      +'&X-Amz-Date=20261211T120000Z&X-Amz-Expires=60';
    const now=Date.parse('2026-12-11T12:00:20Z');
    const read=async()=>new Response(bytes,{headers:{'content-length':String(bytes.length)}});
    assert.deepEqual((await retrieveFromR2(pin,href,observe,{now,request:read})).bytes,bytes);
    await assert.rejects(retrieveFromR2(pin,href,observe,{now,request:async()=>{
      const second=await writer.put(key,bytes);
      assert.equal(second.etag,first.etag);
      assert.notEqual(second.version,first.version);
      return read();
    }}),/version_or_bytes_changed/);
  } finally {
    await runtime.dispose();
  }
});
