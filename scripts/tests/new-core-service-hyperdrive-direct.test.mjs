import test from 'node:test';
import assert from 'node:assert/strict';
import { qualifyServiceDirect } from '../ci/new-core-service-hyperdrive-direct.mjs';
import { servicePin } from '../ci/new-core-service-hyperdrive-create.mjs';
import { expectedOrigin } from '../ci/new-core-admin-hyperdrive-inventory.mjs';

const url = role => 'postgres://'+servicePin(role).user+':fixture@'+expectedOrigin.host+'/postgres?sslmode=verify-full';
function fixture(failure) {
  const commands=[], checks=[{category:'reviewed grant',expected:true,actual:true},
    {category:'application read',expected:true,actual:true},
    {category:'protected data',expected:false,actual:failure === 'protected'},
    {category:'reviewed grant',kind:'table',object:'fixture.operational',privilege:'DELETE',expected:true,actual:true},
    {category:'deletion inventory',object:'fixture.operational',privilege:'DELETE',expected:false,actual:true},
    {category:'deletion inventory',object:'fixture.unrelated',privilege:'DELETE',expected:null,actual:failure==='unreviewed_delete'},
    {category:'deletion inventory',privilege:'TRUNCATE',expected:false,actual:failure === 'truncate'}];
  return {commands,deps:{createClient:async config=>{
    assert.equal(config.ssl.rejectUnauthorized,true); assert.equal(config.ssl.servername,expectedOrigin.host);
    return {connection:{stream:{}},on(){},async connect(){if(failure==='auth')throw Error('private');},
      async query(sql){commands.push(sql);},async end(){commands.push('end');}};
  },verifyPeer:()=>{if(failure==='tls')throw Error('private');},inspect:async()=>({checks})}};
}
for (const role of ['runtime','jobs','privacy']) test(role+' authenticates and verifies the read-only contract',async()=>{
  const f=fixture(); const result=await qualifyServiceDirect(role,url(role),f.deps);
  assert.equal(result.protectedBoundary,true); assert.deepEqual(f.commands,['BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY','ROLLBACK','end']);
});
test('wrong target, invalid TLS, authentication and protected privilege fail closed',async()=>{
  for (const failure of ['auth','tls','protected','truncate','unreviewed_delete']) {
    const f=fixture(failure); await assert.rejects(()=>qualifyServiceDirect('runtime',url('runtime'),f.deps));
    assert.equal(f.commands.at(-1),'end');
  }
  await assert.rejects(()=>qualifyServiceDirect('jobs',url('runtime'),fixture().deps),/service_target_changed/);
});
