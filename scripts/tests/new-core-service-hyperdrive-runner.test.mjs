import test from 'node:test';
import assert from 'node:assert/strict';
import { run } from '../ci/new-core-service-hyperdrive-runner.mjs';
import { diagnostic } from '../ci/new-core-service-diagnostics.mjs';
import { servicePin } from '../ci/new-core-service-hyperdrive-create.mjs';
import { caId, expectedOrigin } from '../ci/new-core-admin-hyperdrive-inventory.mjs';

const role='runtime',pin=servicePin(role),id='a'.repeat(32),old='b'.repeat(32);
function fixture(mode) {
  const events=[],reports=[],outputs=[],stages=[];
  const created={id,name:pin.name,origin:{...expectedOrigin,user:pin.user},
    mtls:{sslmode:'verify-full',ca_certificate_id:caId},caching:{disabled:true},origin_connection_limit:5};
  const api={get:async path=>path.startsWith('/mtls_certificates/') ? {result:{}} : path==='/hyperdrive/configs/'+id
    ? {result:created} : {result:[{id:old},created],result_info:{page:1,count:2,total_count:2}},
    create:async()=>{events.push('post');if(mode==='lost')throw Error('private');return {result:{id}};}};
  const env={GITHUB_RUN_ID:'1',CLOUDFLARE_API_TOKEN:'fixture',PLANETSCALE_API_TOKEN:'fixture',
    LYTHAUS_NEW_CORE_PRODUCTION_ADMIN_DATABASE_URL:'fixture',
    SERVICE_DATABASE_URL:'postgres://'+pin.user+':fixture@'+expectedOrigin.host+'/postgres?sslmode=verify-full'};
  const deps={control:async()=>({role,deadline:Date.now()+60000}),history:async()=>true,reader:async()=>{},
    makeApi:()=>api,authorize:()=>'',tokenPermission:async()=> 'token_metadata',primary:async()=>{},
    providerLogin:async()=>pin.user.split('.')[0],direct:async()=>{events.push('direct');if(mode==='denied')throw Error('private');return {protectedBoundary:true};},
    adminConnection:()=>({}),measure:async()=>{events.push('capacity');return [];},
    observe:async()=>({rows:[{id:old}],plan:{proposals:[{name:pin.name,status:'ABSENT'}]}}),
    scan:async()=>({hash:'same'}),writeReport:(_e,s)=>reports.push(s),writeOutput:(_e,s)=>outputs.push(s)};
  deps.stage=name=>stages.push(name);
  return {events,reports,outputs,stages,env,execute:()=>run(env,'create',deps)};
}
test('only known qualification codes and SQLSTATE reach diagnostics',()=>{
  const stage='direct_qualification';
  for (const reason of ['login_or_group','session_or_fingerprint','coordinator_grants_changed',
    'coordinator_views_changed','coordinator_permissions_unpinned']) {
    assert.deepEqual(diagnostic(stage,Error(reason)),{stage,reason});
  }
  const privateError=Object.assign(Error('postgres://private'),{code:'28P01',detail:'private'});
  assert.deepEqual(diagnostic(stage,privateError),{stage,reason:'postgres_error',sqlstate:'28P01'});
  assert.deepEqual(diagnostic(stage,{message:'private',code:'TOKEN'}),{stage,reason:'unexpected_failure'});
});
test('review diagnostics emit only exact gate errors without owner comments or metadata',()=>{
  for (const stage of ['github_source_and_approval','github_boundary_review']) {
    for (const reason of ['preflight_context_blocked','metadata_read_blocked','existing_gate_changed',
      'existing_branch_gate_changed','approval_history_unavailable','owner_review_not_recorded']) {
      const error=Object.assign(Error(reason),{comment:'private',detail:'private'});
      assert.deepEqual(diagnostic(stage,error),{stage,reason});
    }
    for (const message of ['owner_review_not_recorded: private','owner_review_not_recorded\nprivate','unknown_gate_error']) {
      assert.deepEqual(diagnostic(stage,Error(message)),{stage,reason:'unexpected_failure'});
    }
  }
  const stage='direct_qualification';
  assert.deepEqual(diagnostic(stage,Error('owner_review_not_recorded')),{stage,reason:'unexpected_failure'});
});
test('missing credential fails before provider access',async()=>{
  const f=fixture();
  delete f.env.SERVICE_DATABASE_URL;
  await assert.rejects(f.execute(),/missing_service_credential/);
  assert.equal(f.stages.at(-1),'secret_presence');
  assert.deepEqual(f.events,[]);
});
test('runner authenticates and resamples before one acknowledged POST',async()=>{
  const f=fixture(); await f.execute();
  assert.deepEqual(f.stages.slice(-3),['connector_create','post_create_readback','verification_receipt']);
  assert.deepEqual(f.events,['direct','capacity','capacity','post']);
  assert.match(f.reports.join(' '),/UNBOUND_CONNECTOR_VERIFIED/); assert.equal(f.outputs.length,0);
});
test('runner blocks failed direct qualification and never retries a lost acknowledgement',async()=>{
  const denied=fixture('denied'); await assert.rejects(denied.execute());
  assert.deepEqual(denied.events,['direct']); assert.match(denied.outputs.join(''),/preflight_only=true/);
  const lost=fixture('lost'); await assert.rejects(lost.execute(),/create_outcome_unconfirmed_do_not_retry/);
  assert.equal(lost.stages.at(-1),'unconfirmed_create_do_not_retry');
  assert.equal(lost.events.filter(e=>e==='post').length,1); assert.equal(lost.outputs.length,0);
  assert.doesNotMatch(lost.reports.join(' '),/private/);
});
