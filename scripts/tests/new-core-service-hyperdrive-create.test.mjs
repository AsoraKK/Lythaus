import test from 'node:test';
import assert from 'node:assert/strict';
import { caId, expectedOrigin } from '../ci/new-core-admin-hyperdrive-inventory.mjs';
import { createServiceOnce, exactServiceConfig, serviceCloudflare, servicePin } from '../ci/new-core-service-hyperdrive-create.mjs';
import { TARGET } from '../ci/lythaus-new-core-isolation-review.mjs';

const id = 'a'.repeat(32), old = 'b'.repeat(32);
const page = rows => ({result:rows,result_info:{page:1,count:rows.length,total_count:rows.length}});
function fixture(role, mode = 'success') {
  const pin = servicePin(role);
  const config = {id,name:pin.name,origin:{...expectedOrigin,user:pin.user},caching:{disabled:true},
    mtls:{sslmode:'verify-full',ca_certificate_id:caId},origin_connection_limit:5};
  const calls = [], reports = [];
  const api = {create:async (r,p) => {
    calls.push([r,p]);
    if (mode === 'lost') throw Error('secret transport detail');
    return {result:{id}};
  },get:async path => {
    if (path === '/hyperdrive/configs/'+id) return {result:config};
    return page([{id:old,name:'old',origin:{user:'other'}},config]);
  }};
  return {calls,reports,config,run:() => createServiceOnce({role,api,password:'fixture',before:[old],baseline:{hash:'stable'},
    recheck:async () => {if (mode === 'denied') throw Error('denied');},
    scan:async () => ({hash:mode === 'drift' ? 'changed' : 'stable'}),report:s => reports.push(s)})};
}
for (const role of ['runtime','jobs','privacy']) {
  test(role+' creates only its exact unbound configuration',async () => {
    const f = fixture(role);
    const receipt = await f.run();
    assert.equal(receipt.id,id); assert.equal(receipt.attachments,0);
    assert.deepEqual(f.calls,[[role,'fixture']]);
    for (const change of [{name:'wrong'}, {origin:{...f.config.origin,user:'wrong'}},
      {mtls:{sslmode:'require',ca_certificate_id:caId}},{origin_connection_limit:6},{caching:{disabled:false}}]) {
      assert.equal(exactServiceConfig({...f.config,...change},role),false);
    }
  });
}
test('denied preflight never writes, changed attachments withhold receipt, lost reply never retries',async () => {
  for (const mode of ['denied','drift','lost']) {
    const f = fixture('jobs',mode);
    await assert.rejects(f.run,mode === 'lost' ? /create_outcome_unconfirmed_do_not_retry/ : undefined);
    assert.equal(f.calls.length,mode === 'denied' ? 0 : 1);
    if (mode === 'lost') {
      assert.match(f.reports.join(' '),/Reconcile provider audit/);
      assert.doesNotMatch(f.reports.join(' '),/secret transport/);
    }
  }
});
test('unknown roles and duplicate before-image IDs fail closed',async () => {
  assert.throws(() => servicePin('admin'),/unknown_service_role/);
  await assert.rejects(() => createServiceOnce({role:'runtime',api:{},password:'x',before:[old,old],baseline:{hash:'x'},
    recheck:async()=>{},scan:async()=>{},report:()=>{}}),/invalid_creation_context/);
});
test('adapter posts only the pinned role and refuses a second attempt',async () => {
  const calls = [];
  const api = serviceCloudflare('fixture-token','runtime',async (url,options) => {
    calls.push({url,options}); return Response.json({success:true,result:{id}});
  });
  await assert.rejects(() => api.create('jobs','fixture-password'),/not_permitted/);
  await api.create('runtime','fixture-password');
  await assert.rejects(() => api.create('runtime','fixture-password'),/not_permitted/);
  assert.equal(calls.length,1);
  assert.equal(calls[0].url,'https://api.cloudflare.com/client/v4/accounts/'+TARGET.account+'/hyperdrive/configs');
  assert.deepEqual(JSON.parse(calls[0].options.body),{name:servicePin('runtime').name,
    origin:{...expectedOrigin,user:servicePin('runtime').user,password:'fixture-password'},
    mtls:{sslmode:'verify-full',ca_certificate_id:caId},caching:{disabled:true},origin_connection_limit:5});
});
