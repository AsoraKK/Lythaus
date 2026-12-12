import test from 'node:test';
import assert from 'node:assert/strict';
import { holdLoadSession } from '../ci/new-core-physical-load-session.mjs';

const pin={managedRoleId:'c00000000001'};
test('an unissued coordinator login or shared Admin identity blocks load before connection',async()=>{
  for(const managedRoleId of [null,'llz7lfnin3rf','1rggg2c6gwtc']){
    const c=client();
    await assert.rejects(()=>holdLoadSession(c,'coordinator',new AbortController().signal,{managedRoleId}),/coordinator_role_unpinned/);
    assert.deepEqual(c.calls,[]);
  }
});
function client(valid=true) {
  const calls=[];
  return {calls,on(){},async connect(){calls.push('connect');},async end(){calls.push('end');},
    async query(q,values){calls.push([q,values]);return {rows:valid?[{session_user:values?.[0],effective_user:values?.[0]}]:[]};}};
}
for (const role of ['isolated','admin','runtime','jobs','privacy','coordinator']) test(role+' load holds one bounded verified read-only session',async()=>{
  const c=client(), result=await holdLoadSession(c,role,new AbortController().signal,pin);
  assert.equal(result.seconds,20); assert.equal(c.calls.filter(c=>c[0]==='SELECT pg_sleep(1)').length,20);
  assert.match(result.sessionUser,/^pscale_api_[a-z0-9]{12}$/);
  assert.equal(result.effectiveUser,result.sessionUser);
  assert.equal(c.calls.at(-1),'end');
});
test('wrong identity and cancellation close without a success receipt',async()=>{
  const bad=client(false); await assert.rejects(()=>holdLoadSession(bad,'runtime',new AbortController().signal,pin),/identity/);
  assert.equal(bad.calls.at(-1),'end');
  const controller=new AbortController(); controller.abort(); const stopped=client();
  await assert.rejects(()=>holdLoadSession(stopped,'jobs',controller.signal,pin),/stopped/);
  assert.equal(stopped.calls.at(-1),'end');
});
