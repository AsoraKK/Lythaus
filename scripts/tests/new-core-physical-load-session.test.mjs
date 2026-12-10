import test from 'node:test';
import assert from 'node:assert/strict';
import { holdLoadSession } from '../ci/new-core-physical-load-session.mjs';

function client(valid=true) {
  const calls=[];
  return {calls,on(){},async connect(){calls.push('connect');},async end(){calls.push('end');},
    async query(q,values){calls.push([q,values]);return {rows:[{verified:valid}]};}};
}
for (const role of ['isolated','admin','runtime','jobs','privacy']) test(role+' load holds one bounded verified read-only session',async()=>{
  const c=client(), result=await holdLoadSession(c,role,new AbortController().signal);
  assert.equal(result.seconds,20); assert.equal(c.calls.filter(c=>c[0]==='SELECT pg_sleep(1)').length,20);
  assert.equal(c.calls.at(-1),'end');
});
test('wrong identity and cancellation close without a success receipt',async()=>{
  const bad=client(false); await assert.rejects(()=>holdLoadSession(bad,'runtime',new AbortController().signal),/identity/);
  assert.equal(bad.calls.at(-1),'end');
  const controller=new AbortController(); controller.abort(); const stopped=client();
  await assert.rejects(()=>holdLoadSession(stopped,'jobs',controller.signal),/stopped/);
  assert.equal(stopped.calls.at(-1),'end');
});
