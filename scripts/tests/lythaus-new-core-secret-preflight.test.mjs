import assert from 'node:assert/strict';
import './new-core-managed-production-roles.test.mjs';
import './new-core-production-admin-stage-2.test.mjs';
import './new-core-runtime-get-apply.test.mjs';
import './new-core-runtime-redemption.test.mjs';
import './new-core-admin-hyperdrive.test.mjs';
import fs from 'node:fs';
import test from 'node:test';
import YAML from 'yaml';
import { inspectServiceLogin } from '../ci/new-core-service-login-check.mjs';
import { inventory, inspectCoordinatorCatalog } from '../ci/new-core-coordinator-inventory.mjs';
import { SCHEMA_SHA, INPUTS, assertContext, verifyExistingGate,
  inspectSqlInput, inspectExistingSecrets } from '../ci/lythaus-new-core-secret-preflight.mjs';

const url = (role) => `postgresql://${role}.xwkb9quljkzd:synthetic-private-password@fixture.psdb.cloud/postgres?sslmode=verify-full`;
const repository = new URL('https://github.com/AsoraKK/Lythaus/').pathname.slice(1, -1);
const ownerLogin = repository.split('/')[0];
function context() {
  return { GITHUB_ACTIONS:'true', GITHUB_EVENT_NAME:'workflow_dispatch', GITHUB_REPOSITORY:repository,
    GITHUB_REPOSITORY_ID:'1010752912', GITHUB_REF:'refs/heads/main', GITHUB_REF_PROTECTED:'true',
    GITHUB_RUN_ATTEMPT:'1', GITHUB_ACTOR:ownerLogin, GITHUB_ACTOR_ID:'211295889', GITHUB_TRIGGERING_ACTOR:ownerLogin,
    GITHUB_SHA:'a'.repeat(40), REQUESTED_CONTROL_SHA:'a'.repeat(40), REQUESTED_SCHEMA_SHA:SCHEMA_SHA,
    REQUESTED_TARGET:'lythaus/lythaus-new-core/main', CONFIRM_READ_ONLY:'true', GITHUB_RUN_ID:'12345', GH_TOKEN:'synthetic-private-token' };
}
test('coordinator inspection binds both review checks to owner, production and the same protected head',async()=>{
  const env={...context(),GITHUB_JOB:'inspect-coordinator-owner',REQUESTED_INSPECTION:'coordinator-owner-inventory',
    GITHUB_WORKFLOW_SHA:context().GITHUB_SHA,
    GITHUB_WORKFLOW_REF:'AsoraKK/Lythaus/.github/workflows/lythaus-new-core-secret-preflight.yml@refs/heads/main'};
  const observed={status:'COORDINATOR_CATALOG_CHECKED_READ_ONLY',ordinarySlots:22,failed:[]};
  for(const fault of ['gate','inspect','visible','invalid','missing','wrong-job','unreviewed','stale','moved','rerun','wrong-mode','wrong-choice']){
    let opened=0,checks=0;
    const opts={...env};
    if(!['gate','missing'].includes(fault)) opts.COORDINATOR_SECRET_VISIBLE=fault==='visible'?'true':fault==='invalid'?'private-sentinel':'false';
    if(fault==='wrong-job') opts.GITHUB_JOB='inspect-runtime-get-grantor';
    if(fault==='rerun') opts.GITHUB_RUN_ATTEMPT='2';
    if(fault==='wrong-choice') opts.REQUESTED_INSPECTION='runtime-get-grantor-forecast';
    const run=()=>inventory(opts,fault==='gate'?'gate':fault==='wrong-mode'?'apply':'inspect',{
      review:async args=>{
        assert.equal(args.requireApproval,true);
        assert.equal(args.environmentId,18972418184);
        if(fault==='unreviewed') throw Error('denied');
        checks++;
      },
      read:async(e,suffix)=>{
        assert.equal(suffix,'/git/ref/heads/main');
        return {ref:'refs/heads/main',object:{sha:fault==='stale' || (fault==='moved' && opened)?'b'.repeat(40):e.GITHUB_SHA}};
      },
      session:async(e,inspect)=>{opened++;assert.equal(inspect,inspectCoordinatorCatalog);return observed;},
    });
    if(fault==='gate') {assert.equal(await run(),undefined);assert.equal(checks,1);}
    else if(fault==='inspect') {assert.deepEqual(await run(),{...observed,coordinatorSecretVisible:false});assert.equal(checks,2);}
    else if(fault==='visible') {
      assert.deepEqual(await run(),{status:'COORDINATOR_RECONCILIATION_REQUIRED',coordinatorSecretVisible:true,
        ordinarySlots:22,failed:['existing_coordinator_secret']});
    }
    else if(['invalid','missing'].includes(fault)) await assert.rejects(run,/^Error: visibility_unverified$/);
    else await assert.rejects(run);
    assert.equal(opened,['moved','inspect','visible'].includes(fault)?1:0);
  }
});
test('invalid or additional catalog data never reaches the coordinator summary',async()=>{
  const check=rows=>inspectCoordinatorCatalog({query:async sql=>{
    assert.match(sql,/^-- Catalog only/);
    assert.equal(sql.split(';').length,2);
    assert.doesNotMatch(sql,/\b(?:FROM|JOIN)\s+(?:identity|system)\./i);
    return {rows};
  }});
  for(const bad of [[],[{}],[{},{}],[{ordinary_slots:1.5}]]) await assert.rejects(check(bad),/invalid_inventory/);
  const result=await check([{ordinary_slots:22,group_absent:'sensitive',unrelated:'sensitive'}]);
  assert.equal(result.status,'COORDINATOR_RECONCILIATION_REQUIRED');
  assert.equal(result.failed.length,8);
  assert.doesNotMatch(JSON.stringify(result),/sensitive|unrelated/);
});
function githubFixture() {
  const gate = { id:77, name:'production', can_admins_bypass:true,
    protection_rules:[{type:'required_reviewers',prevent_self_review:false,reviewers:[{type:'User',reviewer:{id:211295889}}]}, {type:'branch_policy'}],
    deployment_branch_policy:{protected_branches:false,custom_branch_policies:true} };
  const policies = {total_count:1,branch_policies:[{name:'main',type:'branch'}]};
  const approvals = [{state:'approved',user:{id:211295889},environments:[{id:77}]}];
  const calls=[];
  return {gate,policies,approvals,calls,fetchImpl:async (address,init)=>{
    calls.push({address,method:init.method});
    return Response.json(address.includes('/approvals') ? approvals : address.includes('deployment-branch-policies') ? policies : gate);
  }};
}
test('Runtime GET readback rejects a different login, workflow, main revision or missing production review before opening SQL',async()=>{
  const env={...context(),GITHUB_JOB:'inspect-runtime-get-readback',REQUESTED_INSPECTION:'runtime-get-readback',
    GITHUB_WORKFLOW_SHA:'a'.repeat(40),GITHUB_WORKFLOW_REF:repository+'/.github/workflows/lythaus-new-core-secret-preflight.yml@refs/heads/main'};
  const github=githubFixture();
  const calls=[];
  const deps={fetchImpl:async(address,init)=>{
    calls.push(address);
    if (address.endsWith('/git/ref/heads/main')) return Response.json({ref:'refs/heads/main',object:{sha:'b'.repeat(40)}});
    return github.fetchImpl(address,init);
  },createClient(){assert.fail('Runtime connection opened before admission');}};
  await assert.rejects(inspectServiceLogin('lythaus_jobs',env,deps),/job_context/);
  await assert.rejects(inspectServiceLogin('lythaus_runtime',{...env,GITHUB_WORKFLOW_SHA:'b'.repeat(40)},deps),/job_context/);
  await assert.rejects(inspectServiceLogin('lythaus_runtime',{...env,REQUESTED_INSPECTION:'runtime-get-grantor-forecast'},deps),/job_context/);
  assert.equal(calls.length,0);
  await assert.rejects(inspectServiceLogin('lythaus_runtime',env,deps),/protected_main_changed/);
  await assert.rejects(inspectServiceLogin('lythaus_runtime',{...env,GITHUB_JOB:'inspect-runtime-get-grantor',
    REQUESTED_INSPECTION:'runtime-get-grantor-forecast'},deps),/protected_main_changed/);
  assert.ok(calls.every(address=>address.startsWith('https://api.github.com/')));
  github.approvals.length=0;
  await assert.rejects(inspectServiceLogin('lythaus_runtime',env,deps),/owner_review_not_recorded/);
});
test('service credentials require owner review, matching provider identity, hostname-verified TLS and read-only SQL',async()=>{
  const host='aws-eu-central-1-2.pg.psdb.cloud', branch='xwkb9quljkzd', id='hmrt4jathnoj';
  const username='pscale_api_'+id+'.'+branch;
  const env={...context(),GITHUB_JOB:'inspect-service-logins',REQUESTED_INSPECTION:'production-service-logins',
    GITHUB_WORKFLOW_REF:repository+'/.github/workflows/lythaus-new-core-secret-preflight.yml@refs/heads/main',
    PLANETSCALE_API_TOKEN:'fixture:id',SERVICE_DATABASE_URL:'postgresql://'+username+':fixture@'+host+'/postgres?sslmode=verify-full'};
  const record={id,name:'lythaus-production-jobs',base_username:'pscale_api_'+id,username,database_name:'postgres',
    branch:{name:'main',id:branch},ready:true,default:false,expired:false,with_replication:false,ttl:0,inherited_roles:[],
    expires_at:null,disabled_at:null,dropped_at:null,drop_failed:null,deleted_at:null};
  const gate=githubFixture(), seen=[];
  const deps={fetchImpl:async (address,init)=>{
    if(address.startsWith('https://api.github.com/')) return gate.fetchImpl(address,init);
    assert.equal(init.method,'GET');
    if(address.endsWith('/roles/'+id))return Response.json(record);
    if(address.endsWith('/branches/main'))return Response.json({name:'main',id:branch,ready:true,production:true});
    assert.ok(address.endsWith('/lythaus-new-core'));
    return Response.json({id:'87dbkhprjh30',name:'lythaus-new-core',kind:'postgresql'});
  },createClient(config){
    assert.equal(config.user,username);
    assert.deepEqual(config.ssl,{rejectUnauthorized:true,servername:host});
    assert.match(config.options,/default_transaction_read_only=on/);
    return {on(){},connection:{stream:{}},async connect(){seen.push('connect')},async end(){seen.push('end')},
      async query(sql){seen.push(sql.startsWith('SELECT')?'catalog':sql);return {rows:[]}}};
  },verifyPeer(stream,name){assert.equal(name,host);seen.push('tls')}};
  await assert.rejects(inspectServiceLogin('lythaus_jobs',env,deps),/login_or_group/);
  assert.deepEqual(seen,['connect','tls','BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY','catalog','end']);
  seen.length=0;
  await assert.rejects(inspectServiceLogin('lythaus_jobs',{...env,SERVICE_DATABASE_URL:env.SERVICE_DATABASE_URL.replace(id,'ewk14m4mlqyx')},deps),/origin/);
  record.branch.id='wrong';
  await assert.rejects(inspectServiceLogin('lythaus_jobs',env,deps));
  gate.approvals.length=0;
  await assert.rejects(inspectServiceLogin('lythaus_jobs',env,deps),/owner_review_not_recorded/);
  assert.deepEqual(seen,[]);
});
function sqlFixture({ fail=false, readOnly=true, identityChange={} }={}) {
  const calls=[];
  let config;
  const client={ async connect(){ if(fail) throw new Error('provider echoed '+url('lythaus_migrations')); }, async end(){},
    async query(sql,params){ calls.push(sql); return {rows:sql.includes('FROM pg_roles') ? [{database_matches:true,role_matches:true,version_matches:true,
      read_only:readOnly,safe_role:true,login_valid:true,connect_allowed:true,create_allowed:params[0]==='lythaus_migrations',create_grant_option:false}] : [{absent:true}]}; } };
  const modules={
    branchQualifiedDatabaseTarget(raw){ return {branchId:'xwkb9quljkzd',sqlDatabaseName:'postgres',
      role:new URL(raw).username.split('.')[0],originFingerprint:'30458dae9a257fc30c567ae95f44975fc766233fb11fc15d2542399bbdcd3558',origin:{port:5432},...identityChange}; },
    adminDatabaseConnectionConfig(raw){ return {connectionString:raw,ssl:{rejectUnauthorized:true}}; },
    NEW_CORE_ROLE_LABELS:['lythaus_runtime','lythaus_admin','lythaus_jobs','lythaus_privacy','lythaus_migrations','lythaus_verifier'],
    NEW_CORE_SQL_CREATOR_SHA256:'a'.repeat(64),
    async assertSchemaOnlyBaseline(c){ await c.query('SELECT 1'); },
    async assertNewCoreEmptyCatalog(c){ await c.query('SELECT 1'); },
    async verifyNewCoreRoleMemberships(c){ await c.query('SELECT 1'); },
    planetScaleServiceTokenAuthorizationHeader(value){ if(!value?.includes(':')) throw new Error('invalid '+value); },
    async inspectNewCorePlanetScaleRoles(){ return {httpStatus:200,databaseMatch:true,branchMatch:true,inventoryMatches:true}; },
  };
  return {modules,calls,createClient(value){config=value;return client;},get config(){return config;}};
}

test('only first-attempt owner dispatch on exact protected main control source is accepted',()=>{
  assert.doesNotThrow(()=>assertContext(context()));
  for(const change of [{GITHUB_EVENT_NAME:'push'},{GITHUB_REF:'refs/heads/codex/new-core-provisioning'},
    {GITHUB_RUN_ATTEMPT:'2'},{GITHUB_ACTOR_ID:'99'},{REQUESTED_SCHEMA_SHA:'b'.repeat(40)},
    {REQUESTED_CONTROL_SHA:'b'.repeat(40)},{CONFIRM_READ_ONLY:'false'},{RUNNER_DEBUG:'1'}]) {
    assert.throws(()=>assertContext({...context(),...change}));
  }
});
test('existing owner self-review gate is verified with GET only and without changing settings',async()=>{
  const f=githubFixture();
  const result=await verifyExistingGate({env:context(),fetchImpl:f.fetchImpl,requireApproval:true});
  assert.equal(result.owner_approval_recorded,true);
  assert.equal(result.self_review_prevention_enabled,false);
  assert.equal(f.calls.length,3);
  assert.ok(f.calls.every(c=>c.method==='GET'));
});
test('changed self-review protection or missing recorded owner approval stops the route',async()=>{
  const f=githubFixture();f.gate.protection_rules[0].prevent_self_review=true;
  await assert.rejects(verifyExistingGate({env:context(),fetchImpl:f.fetchImpl}),/existing_gate_changed/);
  const missing=githubFixture();missing.approvals.length=0;
  await assert.rejects(verifyExistingGate({env:context(),fetchImpl:missing.fetchImpl,requireApproval:true}),/owner_review_not_recorded/);
});
test('a branch-policy change blocks without provider-secret inspection',async()=>{
  const f=githubFixture();f.policies.branch_policies[0].name='*';
  await assert.rejects(verifyExistingGate({env:context(),fetchImpl:f.fetchImpl}),/existing_branch_gate_changed/);
});
test('missing secrets are reported as inaccessible without credential recovery',async()=>{
  const f=sqlFixture();const result=await inspectExistingSecrets({env:{},...f});
  assert.equal(result.status,'READ_ONLY_PREFLIGHT_BLOCKED');
  assert.ok(INPUTS.every(name=>result.inputs[name].accessible===false));
  assert.equal(f.calls.length,0);
});
test('old branch, wrong origin and admin URLs are rejected before a connection',async()=>{
  for(const identityChange of [{branchId:'oldbranch'},{originFingerprint:'b'.repeat(64)},{role:'postgres'}]) {
    const f=sqlFixture({identityChange});
    const result=await inspectSqlInput(url('lythaus_migrations'),'lythaus_migrations',f.modules,f.createClient);
    assert.equal(result.target_valid,false);assert.equal(f.config,undefined);
  }
});
test('the migration login is forced read-only from connection startup and reads only catalog guards',async()=>{
  const f=sqlFixture();const result=await inspectSqlInput(url('lythaus_migrations'),'lythaus_migrations',f.modules,f.createClient);
  assert.ok(Object.values(result).every(v=>v===true));
  assert.match(f.config.options,/default_transaction_read_only=on/);
  assert.equal(f.config.ssl.rejectUnauthorized,true);
  assert.ok(f.calls.every(sql=>/^SELECT\b/.test(sql)));
});
test('the verifier uses its own login and a database without the migration ledger',async()=>{
  const f=sqlFixture();const result=await inspectSqlInput(url('lythaus_verifier'),'lythaus_verifier',f.modules,f.createClient);
  assert.ok(Object.values(result).every(v=>v===true));
  assert.ok(f.calls.some(sql=>sql.includes('schema_migrations')));
});
test('failure to enforce read-only mode prevents baseline queries',async()=>{
  const f=sqlFixture({readOnly:false});const result=await inspectSqlInput(url('lythaus_migrations'),'lythaus_migrations',f.modules,f.createClient);
  assert.equal(result.read_only_enforced,false);assert.equal(result.baseline_valid,false);assert.equal(f.calls.length,1);
});
test('driver failures containing raw URLs and passwords produce fixed booleans only',async()=>{
  const f=sqlFixture({fail:true});const result=await inspectSqlInput(url('lythaus_migrations'),'lythaus_migrations',f.modules,f.createClient);
  assert.equal(result.authentication_valid,false);
  const serialized=JSON.stringify(result);assert.ok(Object.values(result).every(v=>typeof v==='boolean'));
  assert.doesNotMatch(serialized,/synthetic|fixture\.psdb|postgresql:|password|provider echoed/);
});
test('a successful combined report contains no input values or SQL identities',async()=>{
  const f=sqlFixture();const env={ [INPUTS[0]]:url('lythaus_migrations'),[INPUTS[1]]:url('lythaus_verifier'),[INPUTS[2]]:'synthetic-id:synthetic-value'};
  const result=await inspectExistingSecrets({env,...f});
  assert.equal(result.status,'READ_ONLY_PREFLIGHT_PASS');
  const serialized=JSON.stringify(result);for(const secret of Object.values(env)) assert.equal(serialized.includes(secret),false);
  assert.doesNotMatch(serialized,/psdb\.cloud|synthetic-private-password|synthetic-value/);
});
test('workflow is dispatch-only, gated, limited to read permissions and injects only the three named inputs',()=>{
  const text=fs.readFileSync('.github/workflows/lythaus-new-core-secret-preflight.yml','utf8');
  const workflow=YAML.parse(text);
  assert.deepEqual(Object.keys(workflow.on),['workflow_dispatch']);
  assert.deepEqual(workflow.permissions,{contents:'read',actions:'read'});
  assert.equal(workflow.jobs['inspect-existing-inputs'].needs,'verify-gate');
  assert.equal(workflow.jobs['inspect-existing-inputs'].environment.name,'production');
  const secretRefs = job => [...JSON.stringify(job).matchAll(/secrets\.([A-Z0-9_]+)/g)].map(match=>match[1]);
  const original = workflow.jobs['inspect-existing-inputs'];
  const delivery = workflow.jobs['inspect-initial-production-admin'];
  assert.deepEqual(Object.keys(workflow.jobs),['verify-gate','inspect-existing-inputs','inspect-service-logins','inspect-runtime-get-grantor','inspect-runtime-get-readback','inspect-coordinator-owner','inspect-initial-production-admin']);
  assert.deepEqual(workflow.on.workflow_dispatch.inputs.inspection.options,
    ['schema-preflight','initial-production-admin-delivery','initial-production-admin-forecast','initial-production-admin-migration-grantor','post-stage-3-direct-admin','production-service-logins','runtime-get-grantor-forecast','runtime-get-readback','coordinator-owner-inventory']);
  const coordinator=workflow.jobs['inspect-coordinator-owner'];
  assert.equal(coordinator.if,"inputs.inspection == 'coordinator-owner-inventory'");
  assert.equal(coordinator.needs,'verify-gate');
  assert.equal(coordinator.environment,'production');
  assert.equal(coordinator.steps[0].with['persist-credentials'],false);
  assert.equal(coordinator.steps.at(-2).run,'node scripts/ci/new-core-coordinator-inventory.mjs gate');
  assert.equal(coordinator.steps.at(-1).run,'node scripts/ci/new-core-coordinator-inventory.mjs inspect');
  assert.deepEqual(coordinator.steps.filter(step=>secretRefs(step).length),[coordinator.steps.at(-1)]);
  assert.deepEqual(secretRefs(coordinator),['PLANETSCALE_API_TOKEN','LYTHAUS_NEW_CORE_MIGRATION_DATABASE_URL',
    'LYTHAUS_NEW_CORE_AUTH_ACCEPTANCE_DATABASE_URL']);
  assert.equal(coordinator.steps.at(-1).env.COORDINATOR_SECRET_VISIBLE,
    "${{ secrets.LYTHAUS_NEW_CORE_AUTH_ACCEPTANCE_DATABASE_URL != '' }}");
  const forecast=workflow.jobs['inspect-runtime-get-grantor'];
  assert.equal(forecast.if,"inputs.inspection == 'runtime-get-grantor-forecast'");
  assert.equal(forecast.needs,'verify-gate');
  assert.equal(forecast.environment,'production');
  const forecastSteps=forecast.steps.filter(step=>secretRefs(step).length);
  assert.deepEqual(forecastSteps.map(secretRefs),[['PLANETSCALE_API_TOKEN','LYTHAUS_NEW_CORE_MIGRATION_DATABASE_URL'],
    ['PLANETSCALE_API_TOKEN','LYTHAUS_NEW_CORE_RUNTIME_DATABASE_URL']]);
  assert.equal(forecastSteps[1].run,'node scripts/ci/new-core-service-login-check.mjs lythaus_runtime');
  assert.equal(forecastSteps[1]['continue-on-error'],undefined);
  assert.equal(forecastSteps[1].if,undefined);
  const review=forecast.steps.findIndex(step=>step.run?.includes('requireApproval:true'));
  const inspection=forecast.steps.findIndex(step=>secretRefs(step).length);
  assert.ok(review>=0 && inspection>review);
  assert.equal(forecast.steps[inspection].run,'node scripts/ci/new-core-runtime-get-grantor.mjs');
  const getReadback=workflow.jobs['inspect-runtime-get-readback'];
  assert.equal(getReadback.if,"inputs.inspection == 'runtime-get-readback'");
  assert.equal(getReadback.environment,'production');
  assert.equal(getReadback.needs,'verify-gate');
  assert.deepEqual(secretRefs(getReadback),['PLANETSCALE_API_TOKEN','LYTHAUS_NEW_CORE_RUNTIME_DATABASE_URL']);
  assert.equal(getReadback.steps[review].run,forecast.steps[review].run);
  assert.equal(getReadback.steps[inspection].run,'node scripts/ci/new-core-service-login-check.mjs lythaus_runtime');
  assert.deepEqual(secretRefs(getReadback.steps[inspection]),secretRefs(getReadback));
  const serviceJob=workflow.jobs['inspect-service-logins'];
  assert.equal(serviceJob.environment,'production');
  assert.equal(serviceJob.needs,'verify-gate');
  assert.equal(serviceJob.if,"inputs.inspection == 'production-service-logins'");
  const scopedSteps=serviceJob.steps.filter(step=>secretRefs(step).length);
  assert.deepEqual(scopedSteps.map(step=>step.id),['runtime','jobs','privacy']);
  for (const step of scopedSteps) {
    assert.deepEqual(secretRefs(step),['PLANETSCALE_API_TOKEN','LYTHAUS_NEW_CORE_'+step.id.toUpperCase()+'_DATABASE_URL']);
    assert.equal(step.run,'node scripts/ci/new-core-service-login-check.mjs lythaus_'+step.id);
    assert.equal(step['continue-on-error'],true);
  }
  const serviceReview=serviceJob.steps.findIndex(step=>step.run?.includes('requireApproval:true'));
  assert.ok(serviceReview>=0 && serviceReview<serviceJob.steps.indexOf(scopedSteps[0]));
  assert.equal(serviceJob.steps.at(-1).if,"steps.runtime.outcome != 'success' || steps.jobs.outcome != 'success' || steps.privacy.outcome != 'success'");
  assert.equal(serviceJob.steps.at(-1).run,'exit 1');
  assert.deepEqual(secretRefs(original),[...INPUTS]);
  assert.deepEqual(secretRefs(workflow.jobs['verify-gate']),[]);
  assert.equal(delivery.if,"inputs.inspection == 'initial-production-admin-delivery' || inputs.inspection == 'initial-production-admin-forecast' || inputs.inspection == 'initial-production-admin-migration-grantor' || inputs.inspection == 'post-stage-3-direct-admin'");
  assert.equal(delivery.needs,'verify-gate');
  assert.equal(delivery.environment,'production');
  assert.deepEqual(delivery.permissions,{contents:'read',actions:'read','pull-requests':'read'});
  const authority=delivery.steps.find(step=>step.name==='Verify the existing migration grantor without applying privileges');
  const admin=delivery.steps.find(step=>step.id==='inspect');
  assert.equal(authority.if,"inputs.inspection == 'initial-production-admin-migration-grantor'");
  assert.equal(admin.if,"inputs.inspection != 'initial-production-admin-migration-grantor'");
  assert.deepEqual(secretRefs(admin),['PLANETSCALE_API_TOKEN','LYTHAUS_NEW_CORE_PRODUCTION_ADMIN_DATABASE_URL']);
  assert.deepEqual(secretRefs(authority),['PLANETSCALE_API_TOKEN','LYTHAUS_NEW_CORE_MIGRATION_DATABASE_URL']);
  assert.deepEqual(delivery.steps.filter(step=>secretRefs(step).length),[admin,authority]);
  assert.equal(delivery.steps.find(step => step.name?.startsWith('Reviewed initial Admin after SHA-256')).if,
    "inputs.inspection == 'initial-production-admin-forecast' && success()");
  assert.equal(delivery.steps.find(step=>secretRefs(step).length)?.id,'inspect');
  const reviewStep = delivery.steps.findIndex(step=>step.run?.includes('requireApproval: true'));
  assert.ok(reviewStep >= 0 && reviewStep < delivery.steps.findIndex(step=>step.id==='inspect'));
  assert.ok(reviewStep < delivery.steps.indexOf(authority));
  assert.doesNotMatch(text,/--apply-live|--provision|upload-artifact|secrets: inherit|environment_writer|PROVISIONER_DATABASE_URL/i);
});
