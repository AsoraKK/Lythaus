import assert from 'node:assert/strict';
import './new-core-managed-production-roles.test.mjs';
import './new-core-production-admin-stage-2.test.mjs';
import './new-core-runtime-get-apply.test.mjs';
import './new-core-runtime-redemption.test.mjs';
import './new-core-admin-hyperdrive.test.mjs';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import test from 'node:test';
import YAML from 'yaml';
import { inspectServiceLogin, inspectSession, runServiceLoginCheck } from '../ci/new-core-service-login-check.mjs';
import { receipt as coordinatorForecast } from '../ci/new-core-coordinator-view-control.mjs';
import { inventory, inspectCoordinatorCatalog } from '../ci/new-core-coordinator-inventory.mjs';
import { deliveryReview, verifyDelivery } from '../ci/new-core-coordinator-delivery.mjs';
import { forecastReview,reviewForecast } from '../ci/new-core-coordinator-view-review.mjs';
import { branchQualifiedDatabaseTarget } from '../ci/planetscale-0021-target-identity.mjs';
import { TARGET } from '../ci/lythaus-new-core-isolation-review.mjs';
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
test('coordinator view forecast requires one exact production decision and unchanged main and provider',async t=>{
  const env={...context(),GITHUB_JOB:'inspect-coordinator-views',REQUESTED_INSPECTION:'coordinator-view-forecast',
    GITHUB_WORKFLOW_SHA:context().GITHUB_SHA,PLANETSCALE_API_TOKEN:'synthetic:token',
    GITHUB_WORKFLOW_REF:'AsoraKK/Lythaus/.github/workflows/lythaus-new-core-secret-preflight.yml@refs/heads/main'};
  const comment='Forecast new-core coordinator views read-only at '+env.GITHUB_SHA+' run '+env.GITHUB_RUN_ID;
  assert.equal(forecastReview(env),comment);
  const id='zz9u4vjqr8j6';
  const http=t.mock.method(globalThis,'fetch',async()=>{throw Error('unexpected_request');});
  for(const fault of ['ok','gate','unapproved','moved','after','provider','replaced','network',
    'session','catalog','inventory','attempt','job','source','mode']){
    const input={...env};
    let reads=0,checks=0,opened=0,providers=0;
    if(fault==='attempt') input.GITHUB_RUN_ATTEMPT='2';
    if(fault==='job') input.GITHUB_JOB='inspect-coordinator-owner';
    if(fault==='source') input.GITHUB_WORKFLOW_SHA='b'.repeat(40);
    const {role}=deliveryFixture(id);
    http.mock.mockImplementation(async(url,options)=>{
      providers++;
      assert.equal(url,'https://api.planetscale.com/v1/organizations/lythaus/databases/lythaus-new-core/branches/main/roles/'+id);
      assert.equal(options.method,'GET');
      assert.equal(options.redirect,'error');
      assert.equal(options.headers.Authorization,input.PLANETSCALE_API_TOKEN);
      if(fault==='network') throw Error('synthetic-sensitive-network-error');
      if(fault==='provider'||(fault==='replaced'&&providers===2)) role.inherited_roles=['postgres'];
      return {status:200,url,json:async()=>role};
    });
    const check=()=>reviewForecast(input,fault==='gate'?'gate':fault==='mode'?'apply':'inspect',{
      review:async args=>{
        assert.equal(args.approvalComment,comment);
        assert.equal(args.environmentId,18972418184);
        assert.equal(args.requireApproval,true);
        checks++;
        if(fault==='unapproved') throw Error('unapproved');
      },
      read:async()=>{
        reads++;
        const drift=fault==='moved'||(fault==='after'&&reads===2);
        return {ref:'refs/heads/main',object:{sha:drift?'b'.repeat(40):input.GITHUB_SHA}};
      },
      session:async(_env,inspect)=>{
        assert.equal(providers,1);
        opened++;
        if(fault==='session') throw Error('synthetic-sensitive-session-error');
        if(fault==='catalog') return inspect({query:async()=>{throw Error('synthetic-sensitive-catalog-error');}});
        if(fault==='inventory') return inspect({query:async()=>({rows:[]})});
        return 'synthetic';
      }
    });
    if(fault==='ok'){
      assert.equal(await check(),'synthetic');
      assert.deepEqual([checks,reads,providers,opened],[2,2,2,1]);
    } else if(fault==='gate'){
      assert.equal(await check(),undefined);
      assert.deepEqual([checks,reads,providers,opened],[1,1,0,0]);
    } else {
      const stage={unapproved:'review_before',moved:'review_before',after:'review_after',
        network:'provider_before',provider:'provider_before',replaced:'provider_after',
        session:'migration_session',catalog:'catalog',inventory:'inventory'}[fault];
      await assert.rejects(check(),error=>!stage||error.message===stage);
      const before=['provider','network'].includes(fault),after=['after','replaced'].includes(fault);
      assert.equal(opened,after||['session','catalog','inventory'].includes(fault)?1:0);
      assert.equal(providers,after?2:before?1:opened);
    }
  }
});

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
function deliveryFixture(roleId='fixture00001') {
  const login='pscale_api_'+roleId,username=login+'.'+TARGET.branch;
  const env={...context(),GITHUB_JOB:'inspect-coordinator-delivery',REQUESTED_INSPECTION:'coordinator-private-delivery',
    COORDINATOR_ROLE_ID:roleId,GITHUB_WORKFLOW_SHA:context().GITHUB_SHA,PLANETSCALE_API_TOKEN:'fixture:fake',
    SERVICE_DATABASE_URL:'postgresql://'+username+':fixture@fixture.invalid/postgres?sslmode=verify-full',
    GITHUB_WORKFLOW_REF:'AsoraKK/Lythaus/.github/workflows/lythaus-new-core-secret-preflight.yml@refs/heads/main'};
  const branch={id:TARGET.branch,name:'main',production:true,ready:true};
  const role={branch,id:roleId,name:'lythaus-production-auth-acceptance',base_username:login,username,
    database_name:'postgres',ready:true,default:false,expired:false,with_replication:false,ttl:0,
    inherited_roles:[],expires_at:null,disabled_at:null,dropped_at:null,drop_failed:null,deleted_at:null};
  const seen=[],catalog={primary_session:true,clean_login:true,no_application_authority:true};
  const deps={
    review:async args=>{
      assert.equal(args.approvalComment,'Verify unprivileged new-core coordinator fixture00001 at '+env.GITHUB_SHA+' run 12345');
      assert.equal(args.environmentId,18972418184);
      assert.equal(args.requireApproval,true);
      seen.push('review');
    },
    read:async(e,path)=>{assert.equal(path,'/git/ref/heads/main');return {ref:'refs/heads/main',object:{sha:e.GITHUB_SHA}};},
    fetchImpl:async(url,options)=>{
      assert.equal(options.method,'GET');assert.equal(options.redirect,'error');
      const response=new Map([['',{id:'87dbkhprjh30',name:'lythaus-new-core',kind:'postgresql'}],
        ['/branches/main',branch],['/branches/main/roles/'+roleId,role]]);
      const value=response.get(url.split('/databases/lythaus-new-core')[1]);
      assert.ok(value);seen.push('get');
      return {status:200,url,json:async()=>value};
    },
    parse:raw=>({...branchQualifiedDatabaseTarget(raw),originFingerprint:TARGET.origin}),
    verifyPeer:(stream,host)=>{assert.equal(host,'fixture.invalid');seen.push('tls');},
    createClient:async config=>{
      assert.equal(config.user,username);assert.equal(config.database,'postgres');
      assert.equal(config.ssl.rejectUnauthorized,true);assert.equal(config.ssl.servername,config.host);
      assert.match(config.options,/default_transaction_read_only=on/);
      let lost;
      return {connection:{stream:{}},on(event,handler){lost=handler;},async connect(){seen.push('connect');},
        async end(){seen.push('end');if(catalog.lost) lost();},async query(sql,args){
          if(sql.includes('AS no_application_authority')){
            assert.deepEqual(args.slice(0,2),[login,TARGET.branch]);
            assert.ok(args[2].includes('identity') && args[2].includes('system'));
            seen.push('catalog');return {rows:[catalog]};
          }
          seen.push(sql);
        }};
    },
  };
  return {env,role,deps,seen,catalog};
}
test('the coordinator delivery check requires a separate owner review, scoped login and read-only primary',async()=>{
  const {env,deps,seen}=deliveryFixture();
  assert.equal(await verifyDelivery(env,'gate',deps),undefined);
  assert.deepEqual(seen,['review']);
  seen.length=0;
  const result=await verifyDelivery(env,'inspect',deps);
  assert.deepEqual(seen,['review','get','get','get','connect','tls','BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY',
    'catalog','ROLLBACK','end','review']);
  assert.deepEqual(result,{status:'COORDINATOR_DELIVERY_VERIFIED_READ_ONLY',roleId:env.COORDINATOR_ROLE_ID,
    branchId:TARGET.branch,primary:true,verifiedTLS:true,noApplicationAuthority:true});
});
test('reject existing pools, changed destination, extra rights and incomplete readback',async()=>{
  for(const id of ['','invalid!','1rggg2c6gwtc','llz7lfnin3rf','ewk14m4mlqyx','hmrt4jathnoj','vh7k6gc2ep8n']){
    assert.throws(()=>deliveryReview({...deliveryFixture().env,COORDINATOR_ROLE_ID:id}));
  }
  for(const drift of [
    f=>f.env.REQUESTED_INSPECTION='coordinator-owner-inventory',f=>f.env.GITHUB_JOB='inspect-coordinator-owner',
    f=>f.env.GITHUB_RUN_ATTEMPT='2',f=>f.env.CONFIRM_READ_ONLY='false',f=>f.env.GITHUB_WORKFLOW_SHA='b'.repeat(40),
    f=>f.deps.review=async()=>{throw Error('not approved');},f=>f.deps.read=async()=>({ref:'refs/heads/main',object:{sha:'moved'}}),
    f=>f.role.inherited_roles=['postgres'],f=>f.role.with_replication=true,f=>f.role.default=true,
    f=>f.role.name='lythaus-production-admin',f=>f.role.branch.id='other',f=>f.role.expired=true,
    f=>f.env.SERVICE_DATABASE_URL=f.env.SERVICE_DATABASE_URL.replace('verify-full','require'),
    f=>f.env.SERVICE_DATABASE_URL=f.env.SERVICE_DATABASE_URL.replace('fixture00001','llz7lfnin3rf'),
    f=>f.env.SERVICE_DATABASE_URL=f.env.SERVICE_DATABASE_URL.replace(TARGET.branch,'vqa2g2xc9wsl'),
    f=>f.deps.parse=branchQualifiedDatabaseTarget,
  ]){
    const f=deliveryFixture();drift(f);
    await assert.rejects(()=>verifyDelivery(f.env,'inspect',f.deps));
    assert.ok(!f.seen.includes('connect'));
  }
  for(const drift of [f=>f.deps.verifyPeer=()=>{throw Error('TLS');},f=>f.catalog.primary_session=false,
    f=>f.catalog.clean_login=false,f=>f.catalog.no_application_authority=false,f=>f.catalog.lost=true]){
    const f=deliveryFixture();drift(f);
    await assert.rejects(()=>verifyDelivery(f.env,'inspect',f.deps));
    assert.equal(f.seen.at(-1),'end');
  }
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
function serviceLoginFixture(role='jobs') {
  const host='aws-eu-central-1-2.pg.psdb.cloud', branch='xwkb9quljkzd';
  const id={jobs:'hmrt4jathnoj',runtime:'ewk14m4mlqyx',privacy:'vh7k6gc2ep8n'}[role];
  const username='pscale_api_'+id+'.'+branch;
  const env={...context(),GITHUB_JOB:'inspect-service-logins',REQUESTED_INSPECTION:'production-service-logins',
    GITHUB_WORKFLOW_REF:repository+'/.github/workflows/lythaus-new-core-secret-preflight.yml@refs/heads/main',
    PLANETSCALE_API_TOKEN:'fixture:id',SERVICE_DATABASE_URL:'postgresql://'+username+':fixture@'+host+'/postgres?sslmode=verify-full'};
  const record={id,name:'lythaus-production-'+role,base_username:'pscale_api_'+id,username,database_name:'postgres',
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
  return {env,gate,record,seen,deps,id};
}
test('service credentials require owner review, matching provider identity, hostname-verified TLS and read-only SQL',async()=>{
  const {env,gate,record,seen,deps,id}=serviceLoginFixture();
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
test('service preflight exits nonzero with only a fixed stage, even for hostile provider and database errors',async t=>{
  const pin=JSON.parse(fs.readFileSync('database/planetscale/verification/new-core-production-service-memberships.json'))
    .find(row=>row.group==='lythaus_jobs');
  const logged=[];
  for(const method of ['error','log']) t.mock.method(console,method,(...args)=>logged.push(args));
  for(const stage of ['job_context','owner_review','provider_token_format','provider_primary','provider_role',
    'service_target','postgres_connect_and_authenticate','tls_peer','read_only_transaction','identity_and_membership',
    'session_catalog','session_boundary','graph_fingerprint','acl_fingerprint',
    'acl_fingerprint_reviewed_changes','acl_fingerprint_unexplained','permission_catalog']){
    const {env,gate,record,deps,seen}=serviceLoginFixture();
    const fail=()=>{throw Error('acl_fingerprint\n::error::'+env.SERVICE_DATABASE_URL+' '+env.PLANETSCALE_API_TOKEN);};
    if(stage==='job_context')env.GITHUB_JOB='other';
    if(stage==='owner_review')gate.approvals.length=0;
    if(stage==='provider_token_format')env.PLANETSCALE_API_TOKEN='invalid';
    if(stage==='provider_primary')deps.fetchImpl=async(address,init)=>{
      if(address.startsWith('https://api.github.com/'))return gate.fetchImpl(address,init);
      fail();
    };
    if(stage==='provider_role')record.name='unexpected';
    if(stage==='service_target')env.SERVICE_DATABASE_URL='invalid';
    if(stage==='tls_peer')deps.verifyPeer=fail;
    const create=deps.createClient;
    deps.createClient=config=>{
      const client=create(config);
      if(stage==='postgres_connect_and_authenticate')client.connect=fail;
      let query=0;
      client.query=async()=>{
        if(++query===1)return stage==='read_only_transaction'?fail():{};
        if(query===2)return {rows:[{verified:stage!=='identity_and_membership'}]};
        if(query===3 && stage!=='session_catalog')return {rows:[{
          primary_session:true,candidate_boundary:true,class_boundary:stage!=='session_boundary',
          graph_sha256:stage==='graph_fingerprint'?'unexpected':pin.forecastGraphSha256,
          grant_sha256:stage==='acl_fingerprint_unexplained'?'unexpected':
            stage.startsWith('acl_fingerprint')?coordinatorForecast.roles.jobs.projected:pin.classAclSha256,
        }]};
        if(query===4 && stage==='acl_fingerprint_reviewed_changes')return {rows:[{
          primary_session:true,candidate_boundary:true,class_boundary:true,
          graph_sha256:pin.forecastGraphSha256,grant_sha256:coordinatorForecast.roles.jobs.projected,
          packet_entries:12,distinct_entries:12,original_acl_sha256:pin.classAclSha256,
        }]};
        fail();
      };
      return client;
    };
    assert.equal(await runServiceLoginCheck('lythaus_jobs',env,deps),1);
    assert.deepEqual(logged.splice(0),[['Service qualification stopped at '+stage+'.']]);
    if(seen.length)assert.equal(seen.at(-1),'end');
  }
});
test('reviewed ACL changes explain a mismatch without qualifying any service',async()=>{
  const pins=JSON.parse(fs.readFileSync('database/planetscale/verification/new-core-production-service-memberships.json'));
  for(const pin of pins) {
    const role=pin.group.slice('lythaus_'.length);
    const prior=coordinatorForecast.roles[role];
    const runtime=role==='runtime';
    const current=runtime?'a'.repeat(64):prior.projected;
    const expected=runtime?[[12,prior.projected],[24,prior.before],[41,pin.classAclSha256]]:[[12,pin.classAclSha256]];
    const boundary={primary_session:true,candidate_boundary:true,class_boundary:true,
      graph_sha256:pin.forecastGraphSha256,grant_sha256:current};
    for(const changes of [null,{packet_entries:11},{distinct_entries:11},{original_acl_sha256:'extra'},
      {graph_sha256:'different'},{grant_sha256:'changed'},{candidate_boundary:false}]) {
      const stages=[];
      let calls=0;
      const client={async query(sql,params) {
        if(calls++===0)return {rows:[{verified:true}]};
        if(calls===2)return {rows:[boundary]};
        const [length,original]=expected[calls-3];
        const entries=JSON.parse(params[3]);
        assert.match(sql,/FROM effective_acl/);
        assert.equal(entries.length,length);
        assert.equal(new Set(entries.map(row=>JSON.stringify(row))).size,length);
        return {rows:[{...boundary,packet_entries:length,distinct_entries:length,
          original_acl_sha256:original,...(calls===expected.length+2?changes:{})}]};
      }};
      await assert.rejects(inspectSession(client,pin,label=>stages.push(label)),/session_or_fingerprint/);
      assert.equal(calls,expected.length+2);
      assert.equal(stages.at(-1),changes?'acl_fingerprint_unexplained':'acl_fingerprint_reviewed_changes');
      assert.ok(!stages.includes('permission_catalog'));
    }
  }
});
test('current access audit requires owner approval, the original workflow and live main before SQL',async()=>{
  for(const fault of ['approval','main','job','workflow','inspection']) {
    const {env,deps,seen,gate}=serviceLoginFixture();
    env.REQUESTED_INSPECTION='production-service-access-audit';
    env.GITHUB_WORKFLOW_SHA=env.GITHUB_SHA;
    if(fault==='approval')gate.approvals.length=0;
    if(fault==='job')env.GITHUB_JOB='inspect-runtime-get-readback';
    if(fault==='workflow')env.GITHUB_WORKFLOW_SHA='b'.repeat(40);
    if(fault==='inspection')env.REQUESTED_INSPECTION='unknown';
    await assert.rejects(inspectServiceLogin('lythaus_jobs',env,deps),
      fault==='approval'?/owner_review_not_recorded/:fault==='main'?/protected_main_changed/:/job_context/);
    assert.deepEqual(seen,[]);
  }
});

test('access audit reports only aggregates after reviewed changes, read probes and rollback',async t=>{
  const dir=fs.mkdtempSync(tmpdir()+'/lythaus-access-');
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const pins=JSON.parse(fs.readFileSync('database/planetscale/verification/new-core-production-service-memberships.json'));
  const logs=[];
  for(const method of ['error','log'])t.mock.method(console,method,message=>logs.push(message));
  for(const pin of pins) {
    const role=pin.group.slice('lythaus_'.length);
    const prior=coordinatorForecast.roles[role];
    for(const fault of ['ok','history','protected','delete','truncate','incomplete','rollback',
      ...(role==='jobs'?['monthly','flag']:role==='runtime'?['ledger']:[])]) {
      const {env,deps,seen}=serviceLoginFixture(role);
      env.REQUESTED_INSPECTION='production-service-access-audit';
      env.GITHUB_WORKFLOW_SHA=env.GITHUB_SHA;
      env.GITHUB_STEP_SUMMARY=dir+'/'+role+'-'+fault;
      const fetch=deps.fetchImpl,create=deps.createClient;
      deps.fetchImpl=(address,init)=>address.endsWith('/git/ref/heads/main')
        ?Response.json({ref:'refs/heads/main',object:{sha:env.GITHUB_SHA}}):fetch(address,init);
      const boundary={primary_session:true,candidate_boundary:true,class_boundary:true,
        graph_sha256:pin.forecastGraphSha256,grant_sha256:role==='runtime'?'a'.repeat(64):prior.projected};
      const untrusted='untrusted-name\n::error::'+env.SERVICE_DATABASE_URL;
      const stmt=[];
      deps.createClient=config=>{
        const client=create(config);
        client.query=async(sql,args)=>{
          stmt.push(sql);
          if(sql==='ROLLBACK' && fault==='rollback')throw Error(untrusted);
          if(/^(BEGIN|ROLLBACK|SAVEPOINT|RELEASE)/.test(sql))return {};
          if(sql.includes('AS identity_matches'))return {rows:[{verified:true}]};
          if(sql.includes('FROM effective_acl')) {
            if(args.length===3)return {rows:[boundary],rowCount:1};
            const length=JSON.parse(args[3]).length;
            return {rows:[{...boundary,packet_entries:length,distinct_entries:length,
              original_acl_sha256:fault==='history'?'extra':role!=='runtime'?pin.classAclSha256:
                length===12?prior.projected:length===24?prior.before:pin.classAclSha256}]};
          }
          if(sql.includes('WITH relations AS'))return {rows:[
            ...Array.from({length:8},(_,i)=>({category:'protected data',expected:false,actual:i===0 && fault==='protected'})),
            ...['credential boundary','hold boundary'].map(category=>({category,expected:false,actual:false})),
            {category:'reviewed grant',kind:'table',object:untrusted,privilege:'DELETE',expected:true,actual:true},
            {category:'deletion inventory',object:untrusted,privilege:'DELETE',expected:false,actual:fault!=='delete'},
            ...fault==='incomplete'?[]:[{category:'deletion inventory',object:untrusted,privilege:'TRUNCATE',expected:false,actual:fault==='truncate'}],
          ]};
          if(sql.includes('AS installed'))return {rows:[{installed:fault==='monthly',absent:fault!=='monthly'}]};
          if(sql.includes('jsonb_to_recordset')) {
            const rows=JSON.parse(args[0]).map(()=>({category:'product',expected:true,actual:true}));
            return {rows,rowCount:rows.length};
          }
          if(sql.endsWith('LIMIT 0')) {
            if((sql.includes('feature_flags') && fault!=='flag') || (role==='privacy' && sql.includes('password_hash'))
              || (fault==='ledger' && sql.includes('trust.reputation_events')))throw Object.assign(Error(untrusted),{code:'42501'});
            return {rows:[],rowCount:0};
          }
          throw Error(untrusted);
        };
        return client;
      };
      assert.equal(await runServiceLoginCheck(pin.group,env,deps),fault==='ok'?0:1,role+' '+fault+' '+logs[0]);
      assert.equal(seen.at(-1),'end');
      assert.equal(stmt[0],'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const [line]=logs.splice(0);
      assert.doesNotMatch(line,/untrusted|fixture|postgresql|::error::/);
      if(['history','rollback','monthly','incomplete'].includes(fault)) {
        assert.match(line,/^Service access audit stopped at (reviewed_acl_history|read_only_rollback|monthly_jobs_permissions|access_audit)\.$/);
        if(fault==='history')assert.ok(!stmt.some(s=>s.includes('WITH relations AS')));
        assert.ok(!fs.existsSync(env.GITHUB_STEP_SUMMARY));
        continue;
      }
      assert.equal(stmt.at(-1),'ROLLBACK');
      const result=JSON.parse(line);
      assert.equal(result.accessMatches,fault==='ok');
      assert.equal(result.releaseAuthorized,false);
      assert.equal(result.auditOnly,true);
      assert.equal(result.groupDeletesMatch,fault!=='delete');
      assert.equal(result.boundaryFailures,['protected','truncate'].includes(fault)?1:0);
      if(role==='jobs')assert.deepEqual(result.monthly,{schemaInstalled:false,flagReadsAllowed:fault==='flag'?3:0,flagReadsChecked:3});
      const summary=fs.readFileSync(env.GITHUB_STEP_SUMMARY,'utf8');
      assert.ok(summary.includes(line));
      assert.doesNotMatch(summary,/untrusted|fixture|postgresql|::error::/);
    }
  }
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
  assert.deepEqual(Object.keys(workflow.jobs),['verify-gate','inspect-existing-inputs','inspect-service-logins','inspect-runtime-get-grantor','inspect-runtime-get-readback','inspect-coordinator-owner','inspect-coordinator-views','inspect-coordinator-delivery','inspect-initial-production-admin']);
  assert.deepEqual(workflow.on.workflow_dispatch.inputs.inspection.options,
    ['schema-preflight','initial-production-admin-delivery','initial-production-admin-forecast','initial-production-admin-migration-grantor','post-stage-3-direct-admin','production-service-logins','production-service-access-audit','runtime-get-grantor-forecast','runtime-get-readback','coordinator-owner-inventory','coordinator-view-forecast','coordinator-private-delivery']);
  const views=workflow.jobs['inspect-coordinator-views'];
  assert.equal(views.if,"inputs.inspection == 'coordinator-view-forecast'");
  assert.equal(views.needs,'verify-gate');
  assert.equal(views.environment,'production');
  assert.equal(views.steps[0].with['persist-credentials'],false);
  assert.equal(views.steps.at(-2).run,'node scripts/ci/new-core-coordinator-view-review.mjs gate');
  assert.equal(views.steps.at(-1).run,'node scripts/ci/new-core-coordinator-view-review.mjs inspect');
  assert.equal(workflow.jobs['verify-gate'].steps.at(-2).run,'node scripts/ci/new-core-coordinator-view-review.mjs plan');
  assert.deepEqual(views.steps.filter(step=>secretRefs(step).length),[views.steps.at(-1)]);
  assert.deepEqual(secretRefs(views),['PLANETSCALE_API_TOKEN','LYTHAUS_NEW_CORE_MIGRATION_DATABASE_URL']);
  const privateCheck=workflow.jobs['inspect-coordinator-delivery'];
  assert.equal(privateCheck.if,"inputs.inspection == 'coordinator-private-delivery'");
  assert.equal(privateCheck.needs,'verify-gate');
  assert.equal(privateCheck.environment,'production');
  assert.equal(privateCheck.steps[0].with['persist-credentials'],false);
  assert.equal(privateCheck.steps.at(-2).run,'node scripts/ci/new-core-coordinator-delivery.mjs gate');
  assert.equal(privateCheck.steps.at(-1).run,'node scripts/ci/new-core-coordinator-delivery.mjs inspect');
  assert.equal(workflow.jobs['verify-gate'].steps.at(-1).run,'node scripts/ci/new-core-coordinator-delivery.mjs plan');
  assert.deepEqual(privateCheck.steps.filter(step=>secretRefs(step).length),[privateCheck.steps.at(-1)]);
  assert.deepEqual(secretRefs(privateCheck),['PLANETSCALE_API_TOKEN','LYTHAUS_NEW_CORE_AUTH_ACCEPTANCE_DATABASE_URL']);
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
  assert.equal(serviceJob.if,"inputs.inspection == 'production-service-logins' || inputs.inspection == 'production-service-access-audit'");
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
  assert.equal(serviceJob.steps.at(-1)['continue-on-error'],undefined);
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
