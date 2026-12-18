import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import test from 'node:test';
import YAML from 'yaml';

const fixture={connectorId:null,managedRoleId:'c00000000001',classAclSha256:'a'.repeat(64),forecastGraphSha256:'b'.repeat(64)};
const manifest=new URL('../../infrastructure/cloudflare/new-core-unbound-service-pins.json',import.meta.url);
const transition=JSON.parse(readFileSync(manifest,'utf8'));
transition.destination.authAcceptanceCoordinator=fixture;
const hook=registerHooks({load(url,context,next) {
  if (url===manifest.href) return {format:'json',shortCircuit:true,source:JSON.stringify(transition)};
  return next(url,context);
}});
const {coordinatorServicePin}=await import('../ci/new-core-service-session-coordinator.mjs');
const {servicePin}=await import('../ci/new-core-service-hyperdrive-create.mjs');
const {run}=await import('../ci/new-core-service-hyperdrive-runner.mjs');
const {expectedOrigin,caId}=await import('../ci/new-core-admin-hyperdrive-inventory.mjs');
hook.deregister();

test('the coordinator cannot borrow a service login or use an unreviewed ACL',()=>{
  for (const managedRoleId of [null,'llz7lfnin3rf','1rggg2c6gwtc','ewk14m4mlqyx','hmrt4jathnoj','vh7k6gc2ep8n']) {
    assert.throws(()=>coordinatorServicePin({...fixture,managedRoleId}),/coordinator_role_unpinned/);
  }
  for (const drift of [{classAclSha256:null},{forecastGraphSha256:''},{classAclSha256:fixture.forecastGraphSha256}]) {
    assert.throws(()=>coordinatorServicePin({...fixture,...drift}),/coordinator_permissions_unpinned/);
  }
  assert.deepEqual(servicePin('coordinator'),{name:'lythaus-new-core-production-auth-acceptance',
    user:'pscale_api_c00000000001.xwkb9quljkzd'});
});

test('only the dedicated credential can reach the coordinator step after protected review',()=>{
  const workflow=YAML.parse(readFileSync('.github/workflows/new-core-production-service-hyperdrive.yml','utf8'));
  assert.deepEqual(workflow.on.workflow_dispatch.inputs.service.options,['runtime','jobs','privacy','coordinator']);
  assert.equal(workflow.jobs.create.environment,'production');
  assert.equal(workflow.jobs.create.needs,'plan');
  const steps=workflow.jobs.create.steps;
  const selected=steps.filter(s=>s.env?.SERVICE_DATABASE_URL);
  assert.equal(selected.length,1);
  assert.match(selected[0].env.SERVICE_DATABASE_URL,/\|\| inputs\.service == 'coordinator' && secrets\.LYTHAUS_NEW_CORE_AUTH_ACCEPTANCE_DATABASE_URL \}\}$/);
  assert.doesNotMatch(selected[0].env.SERVICE_DATABASE_URL,/ADMIN/);
  assert.match(steps[steps.indexOf(selected[0])-1].run,/serviceControl\(process.env,'create'\)/);
});

test('unbound coordinator needs two absence checks and its own provider identity before one create',async()=>{
  for (const mode of ['ok','admin','wrong-login','wrong-secret','duplicate','lost']) {
    const role='coordinator',pin=servicePin(role),id='c'.repeat(32),old='d'.repeat(32);
    let posts=0,observations=0,authority=0;
    const outputs=[],reports=[];
    const created={id,name:pin.name,origin:{...expectedOrigin,user:pin.user},
      mtls:{sslmode:'verify-full',ca_certificate_id:caId},caching:{disabled:true},origin_connection_limit:5};
    const api={get:async path=>path.startsWith('/mtls_certificates/')?{result:{}}:path==='/hyperdrive/configs/'+id
      ?{result:created}:{result:[{id:old},created],result_info:{page:1,count:2,total_count:2}},
      create:async requested=>{posts++;assert.equal(requested,role);if(mode==='lost')throw Error('lost');return {result:{id}};}};
    const env={GITHUB_RUN_ID:'1',CLOUDFLARE_API_TOKEN:'fixture',PLANETSCALE_API_TOKEN:'fixture',
      LYTHAUS_NEW_CORE_PRODUCTION_ADMIN_DATABASE_URL:'fixture',
      SERVICE_DATABASE_URL:'postgres://'+pin.user+':fixture@'+expectedOrigin.host+'/postgres?sslmode=verify-full'};
    const deps={control:async()=>({role,deadline:Date.now()+60000}),history:async()=>true,reader:async()=>{},
      makeApi:()=>api,authorize:()=>'',tokenPermission:async()=> 'token_metadata',primary:async()=>{},
      providerLogin:async identity=>{
        authority++;
        assert.equal(identity.roleId,fixture.managedRoleId);
        assert.equal(identity.providerName,'lythaus-production-auth-acceptance');
        return mode==='admin'?'pscale_api_llz7lfnin3rf':pin.user.split('.')[0];
      },
      direct:async selected=>{assert.equal(selected,role);return {protectedBoundary:true};},
      adminConnection:()=>({}),measure:async()=>[],
      observe:async()=>({rows:[{id:old}],plan:{proposals:[],coordinatorPlan:{
        name:pin.name,status:++observations===2 && mode==='duplicate'?'RECONCILE_EXISTING_BEFORE_ANY_WRITE':'ABSENT',
        group:'lythaus_auth_acceptance',login:mode==='wrong-login'?'other':pin.user,
        secret:mode==='wrong-secret'?'other':'production/LYTHAUS_NEW_CORE_AUTH_ACCEPTANCE_DATABASE_URL'}}}),
      scan:async()=>({hash:'same'}),writeReport:(_env,s)=>reports.push(s),writeOutput:(_env,s)=>outputs.push(s)};
    if(mode==='ok'){
      await run(env,'create',deps);
      assert.equal(authority,2);assert.equal(observations,2);
      assert.match(reports.join(' '),/UNBOUND_CONNECTOR_VERIFIED/);
      const receipt=JSON.parse(reports.at(-1).split('~~~json\n')[1].split('\n~~~')[0]);
      assert.equal(receipt.attachments,0);
      assert.equal(receipt.user,pin.user);
      assert.equal(receipt.id,id);
      assert.equal(receipt.sslmode,'verify-full');
      assert.equal(receipt.ca,caId);
      assert.equal(receipt.cacheDisabled,true);
      assert.equal(receipt.originConnectionLimit,5);
    } else if(mode==='lost') await assert.rejects(run(env,'create',deps),/create_outcome_unconfirmed_do_not_retry/);
    else await assert.rejects(run(env,'create',deps),/provider_login_changed|service_not_absent|precreate_inventory_changed/);
    assert.equal(posts,['ok','lost'].includes(mode)?1:0);
    assert.equal(outputs.length,posts?0:1);
  }
});
