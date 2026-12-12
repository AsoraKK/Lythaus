import test from 'node:test';
import assert from 'node:assert/strict';
import { run } from '../ci/new-core-service-hyperdrive-runner.mjs';
import { servicePin } from '../ci/new-core-service-hyperdrive-create.mjs';
import { caId, expectedOrigin } from '../ci/new-core-admin-hyperdrive-inventory.mjs';

const role='runtime',pin=servicePin(role),id='a'.repeat(32),old='b'.repeat(32);
function fixture(mode) {
  const events=[],reports=[],outputs=[];
  const created={id,name:pin.name,origin:{...expectedOrigin,user:pin.user},
    mtls:{sslmode:'verify-full',ca_certificate_id:caId},caching:{disabled:true},origin_connection_limit:5};
  const api={get:async path=>path.startsWith('/mtls_certificates/') ? {result:{}} : path==='/hyperdrive/configs/'+id
    ? {result:created} : {result:[{id:old},created],result_info:{page:1,count:2,total_count:2}},
    create:async()=>{events.push('post');if(mode==='lost')throw Error('private');return {result:{id}};}};
  const env={GITHUB_RUN_ID:'1',CLOUDFLARE_API_TOKEN:'fixture',PLANETSCALE_API_TOKEN:'fixture',
    SERVICE_DATABASE_URL:'postgres://'+pin.user+':fixture@'+expectedOrigin.host+'/postgres?sslmode=verify-full'};
  const deps={control:async()=>({role,deadline:Date.now()+60000}),history:async()=>true,reader:async()=>{},
    makeApi:()=>api,authorize:()=>'',tokenPermission:async()=> 'token_metadata',primary:async()=>{},
    providerLogin:async()=>pin.user.split('.')[0],direct:async()=>{events.push('direct');if(mode==='denied')throw Error('private');return {protectedBoundary:true};},
    adminConnection:()=>({}),measure:async()=>{events.push('capacity');return [];},
    observe:async()=>({rows:[{id:old}],plan:{proposals:[{name:pin.name,status:'ABSENT'}]}}),
    scan:async()=>({hash:'same'}),writeReport:(_e,s)=>reports.push(s),writeOutput:(_e,s)=>outputs.push(s)};
  return {events,reports,outputs,execute:()=>run(env,'create',deps)};
}
test('runner authenticates and resamples before one acknowledged POST',async()=>{
  const f=fixture(); await f.execute();
  assert.deepEqual(f.events,['direct','capacity','capacity','post']);
  assert.match(f.reports.join(' '),/UNBOUND_CONNECTOR_VERIFIED/); assert.equal(f.outputs.length,0);
});
test('runner blocks failed direct qualification and never retries a lost acknowledgement',async()=>{
  const denied=fixture('denied'); await assert.rejects(denied.execute());
  assert.deepEqual(denied.events,['direct']); assert.match(denied.outputs.join(''),/preflight_only=true/);
  const lost=fixture('lost'); await assert.rejects(lost.execute(),/create_outcome_unconfirmed_do_not_retry/);
  assert.equal(lost.events.filter(e=>e==='post').length,1); assert.equal(lost.outputs.length,0);
  assert.doesNotMatch(lost.reports.join(' '),/private/);
});
