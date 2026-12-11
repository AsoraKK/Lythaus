import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { retrieveFromR2 } from './new-core-archive.mjs';

const require = createRequire(import.meta.url);
const {Miniflare,convertV4MiniflareOptions} = createRequire(require.resolve('wrangler/package.json'))('miniflare');
const observer = readFileSync(new URL('./new-core-object-version-reader.mjs',import.meta.url),'utf8');
const rejectHttp = 'export default {fetch(){return new Response(null,{status:404})}}';
const bucket = 'disposable-archive-version-test';
const pins = {BACKUP_ID:'synthetic001',REHEARSAL_RUN_ID:'10000001',ARCHIVE_PREFIX:'held'};
const key = 'held/new-core/synthetic001/10000001.age';

test('private workerd RPC identifies the exact upload, even when a replacement has identical bytes',async () => {
  const runtime = new Miniflare(convertV4MiniflareOptions({host:'127.0.0.1',workers:[
    {name:'ordinary',script:rejectHttp},
    {name:'independent-reader',script:observer,bindings:pins,r2Buckets:{ARCHIVE:bucket}},
    {name:'fixture-writer',script:rejectHttp,r2Buckets:{TEST_UPLOAD:bucket}},
    {name:'fixture-controller',script:'export default {async fetch(_request,env){return Response.json(await env.OBSERVER.observe())}}',
      serviceBindings:{OBSERVER:{name:'independent-reader',entrypoint:'RecoveryObjectVersion'}}},
  ].map(worker => ({...worker,modules:true,compatibilityDate:'2026-07-27'}))}));
  try {
    const writer = await runtime.getR2Bucket('TEST_UPLOAD','fixture-writer');
    const {OBSERVER} = await runtime.getBindings('fixture-controller');
    const controller = await runtime.getWorker('fixture-controller');
    const observe = async () => (await controller.fetch('https://fixture.invalid/')).json();
    await writer.put('held/new-core/synthetic001/20000002.age','unrelated');
    assert.equal(await observe(),null);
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
