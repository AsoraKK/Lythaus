import assert from 'node:assert/strict';
import test from 'node:test';
import {REPOSITORY} from '../ci/lythaus-new-core-schema-install-control.mjs';
import {assertPrivateIssuerRuntime, classifyPrivateCommandFailure, grantManagedAdminSql, hasOwnerDeliveryCapability, issueManagedAdmin} from '../ci/issue-isolated-managed-admin.mjs';

const input = {runId:'45567890123',controlSha:'a'.repeat(40),baselineRestart:'2026-11-23T10:00:00.000Z'};
const initial = '2026-11-23T19:41:34Z';
const savedAt = '2026-11-29T01:00:00Z';
const id = 'abcd1234pqrs';
const branchId = 'xwkb9quljkzd';
const dbPath = 'organizations/lythaus/databases/lythaus-new-core';
const branchPath = dbPath + '/branches/main';
const rolePath = branchPath + '/roles';
const secretName = 'LYTHAUS_NEW_CORE_ADMIN_DATABASE_URL';
const fixturePassword = 'synthetic/private#only?%';

function fixture() {
  const record = {id,name:'lythaus-isolated-admin',base_username:'pscale_api_' + id,username:'pscale_api_' + id + '.' + branchId,
    database_name:'postgres',branch:{id:branchId,name:'main'},ready:true,default:false,expired:false,with_replication:false,
    ttl:0,expires_at:null,deleted_at:null,disabled_at:null,dropped_at:null,drop_failed:null,inherited_roles:[],
    access_host_url:'aws-eu-central-1-2.pg.psdb.cloud'};
  const state = {created:false,grantCount:0,issues:0,saves:[],reserved:false,updatedAt:initial,events:[]};
  const io = {
    checkCheckout:()=>{},
    preparation:async()=>({...input,operation:'prepare-managed-connection'}),
    githubUser:async()=>({id:211295889,login:REPOSITORY.split('/')[0]}),
    githubGet:async path=>{
      assert.equal(path,'environments/production/secrets/' + secretName);
      return {name:secretName,created_at:initial,updated_at:state.updatedAt};
    },
    checkDelivery:async()=>{},
    psGet:async path=>{
      if (path==='user') return {id:'9sl4mz8x79b2'};
      if (path===dbPath) return {id:'87dbkhprjh30',name:'lythaus-new-core'};
      if (path===branchPath) return {id:branchId,name:'main'};
      if (path===rolePath + '/' + id && state.created) return record;
      assert.equal(path,rolePath);
      const data = [{id:'ma8f0y0y5981',name:'service one'},{id:'8t5mvpfzlrt2',name:'service two'}];
      if (state.created) data.push(record);
      return {current_page:1,total_pages:1,total_count:data.length,next_page:null,prev_page:null,next_page_url:null,prev_page_url:null,data};
    },
    begin:()=>{
      assert.equal(state.reserved,false);
      state.reserved = true;
      return (event,metadata)=>state.events.push({event,metadata});
    },
    issue:async(path,body)=>{
      assert.equal(path,rolePath);
      assert.deepEqual(body,{name:'lythaus-isolated-admin',inherited_roles:[],with_replication:false,ttl:0});
      state.issues++;
      state.created=true;
      return {...record,password:fixturePassword};
    },
    sql:async query=>{
      if (query.startsWith('SELECT')) return {status:'ok',database:'lythaus-new-core',branch:'main',kind:'postgresql',role:'admin',
        row_count:1,rows:[{allowed:true}]};
      assert.match(query,/SET LOCAL ROLE postgres;/);
      assert.match(query,/GRANT lythaus_admin TO "pscale_api_abcd1234pqrs" WITH INHERIT TRUE, SET FALSE, ADMIN FALSE;/);
      assert.doesNotMatch(query,/password|:\/\/|ALTER ROLE/i);
      state.grantCount++;
      return {status:'ok'};
    },
    untilReady:read=>read(),
    qualify:async({raw,managedAdmin,privateCredentialConfirmed})=>{
      assert.equal(managedAdmin.id,id);
      assert.equal(privateCredentialConfirmed,true);
      assert.equal(decodeURIComponent(new URL(raw).password),fixturePassword);
      return {report:{verified:true,receiptFingerprintsMatch:true,syntheticMembershipRead:'no_match',moderationRead:true}};
    },
    save:async raw=>{state.saves.push(raw); state.updatedAt=savedAt;},
    retryDelivery:async()=>false,
  };
  return {io,state,record};
}

test('qualifies one fixed new role before the single private delivery', async()=>{
  const {io,state}=fixture();
  assert.deepEqual(await issueManagedAdmin(input,io),{roleId:id,updatedAt:savedAt,qualified:true});
  assert.deepEqual(state.events.map(e=>e.event),['issue_intent','issued','grant_intent','grant_ack','qualified','save_intent','save_ack','saved']);
  assert.equal(state.grantCount,1);
  assert.equal(state.issues,1);
  assert.equal(state.saves.length,1);
  assert.doesNotMatch(JSON.stringify(state.events),/synthetic|password|postgresql:\/\//i);
  assert.throws(()=>grantManagedAdminSql({id,username:'postgres'}));
});

test('private delivery requires affirmative owner OAuth scope and exact repository admin permission',()=>{
  const repository={id:1010752912,full_name:REPOSITORY,permissions:{admin:true}};
  assert.equal(hasOwnerDeliveryCapability('X-OAuth-Scopes: read:org, repo, workflow',repository),true);
  for (const headers of ['','X-OAuth-Scopes: public_repo','X-Accepted-OAuth-Scopes: repo','X-OAuth-Scopes: repo:status']) {
    assert.equal(hasOwnerDeliveryCapability(headers,repository),false);
  }
  assert.equal(hasOwnerDeliveryCapability('X-OAuth-Scopes: repo',{...repository,permissions:{admin:false}}),false);
});

test('issuer refuses preloading, inspection, TLS diagnostics, disk reports and credential-unsafe execution',()=>{
  const clean = {env:{PATH:'/fixture'},execArgv:[],inspector:undefined,report:{}};
  assert.doesNotThrow(()=>assertPrivateIssuerRuntime(clean));
  for (const key of ['NODE_OPTIONS','Node_Debug','NODE_DEBUG_NATIVE','CI','SSLKEYLOGFILE','NODE_V8_COVERAGE','OPENSSL_CONF',
    'NODE_EXTRA_CA_CERTS','NODE_REDIRECT_WARNINGS','NODE_TLS_REJECT_UNAUTHORIZED','NODE_REPORT_DIRECTORY','GH_DEBUG','DEBUG']) {
    assert.throws(()=>assertPrivateIssuerRuntime({...clean,env:{[key]:'fixture'}}),/private_runtime_required/);
  }
  for (const extra of [{execArgv:['--import','fixture']},{execArgv:['--heapsnapshot-signal=SIGUSR2']},{inspector:'enabled'},
    {report:{reportOnFatalError:true}}, {report:{reportOnSignal:true}}, {report:{reportOnUncaughtException:true}}]) {
    assert.throws(()=>assertPrivateIssuerRuntime({...clean,...extra}),/private_runtime_required/);
  }
});

test('preparation, operator, secret and complete role inventory must agree before issuance', async()=>{
  for (const tamper of [
    ({io})=>{io.preparation=async()=>({...input,runId:'98765',operation:'prepare-managed-connection'});},
    ({io})=>{io.githubUser=async()=>({id:1,login:REPOSITORY.split('/')[0]});},
    ({state})=>{state.updatedAt=savedAt;},
    ({state})=>{state.created=true;},
    ({io})=>{const get=io.psGet;io.psGet=async path=>path===rolePath?{...await get(path),next_page:2}:get(path);},
    ({io})=>{io.sql=async()=>({status:'ok',rows:[{allowed:false}]});},
    ({io})=>{io.checkDelivery=async()=>{throw Error('mock private sink unavailable');};},
  ]) {
    const f=fixture();
    tamper(f);
    await assert.rejects(issueManagedAdmin(input,f.io));
    assert.equal(f.state.issues,0);
    assert.equal(f.state.reserved,false);
  }
});

test('an uncertain creation stops at the reserved intent without a second issuance', async()=>{
  const {io,state}=fixture();
  io.issue=async()=>{state.issues++;throw Error('mock lost acknowledgement');};
  await assert.rejects(issueManagedAdmin(input,io));
  await assert.rejects(issueManagedAdmin(input,io));
  assert.equal(state.issues,1);
  assert.deepEqual(state.events.map(e=>e.event),['issue_intent']);
});

test('readback drift and failed qualification prevent delivery; an uncertain grant is never replayed', async()=>{
  for (const kind of ['metadata','origin','qualification','grant']) {
    const {io,state,record}=fixture();
    if (kind==='metadata') record.with_replication=true;
    if (kind==='origin') record.access_host_url='other.example.invalid';
    if (kind==='qualification') io.qualify=async()=>({report:{verified:true,syntheticMembershipRead:'no_match'}});
    if (kind==='grant') {
      const sql=io.sql;
      io.sql=async q=>{const r=await sql(q); if (!q.startsWith('SELECT')) throw Error('ack lost'); return r;};
      io.qualify=async()=>{throw Error('grant not proven');};
    }
    await assert.rejects(issueManagedAdmin(input,io));
    assert.equal(state.saves.length,0);
    assert.equal(state.grantCount,['qualification','grant'].includes(kind)?1:0);
  }
});

test('ambiguous secret delivery preserves the candidate and requires explicit retry against an unchanged destination',async()=>{
  for (const changed of [true,false]) {
    const {io,state}=fixture();
    let confirmations=0;
    io.retryDelivery=async()=>{confirmations++;return true;};
    io.save=async raw=>{
      state.saves.push(raw);
      if (changed || state.saves.length===2) state.updatedAt=savedAt;
      if (state.saves.length===1) throw Error('save acknowledgement unknown');
    };
    if (changed) {
      await assert.rejects(issueManagedAdmin(input,io),/confirm_protected_delivery/);
      assert.deepEqual(state.events.at(-1),{event:'save_metadata_changed_unconfirmed',metadata:{id,updatedAt:savedAt}});
    }
    else await issueManagedAdmin(input,io);
    assert.equal(confirmations,changed?0:1);
    assert.equal(state.saves.length,changed?1:2);
    assert.equal(new Set(state.saves).size,1);
    assert.equal(state.issues,1);
    assert.equal(state.grantCount,1);
  }
});

test('a definitive private delivery denial ends writes without a retry or raw error details',async()=>{
  const {io,state}=fixture();
  for (const error of ['gh: HTTP 403: access denied','HTTP/2.0 401 Unauthorized','denied (HTTP 422)']) {
    assert.equal(classifyPrivateCommandFailure(error),'definite_provider_refusal');
  }
  assert.equal(classifyPrivateCommandFailure('socket closed'),'private_command_failed');
  io.save=async raw=>{
    state.saves.push(raw);
    const error=new Error('private response');
    error.code='definite_provider_refusal';
    throw error;
  };
  io.retryDelivery=async()=>assert.fail('a definitive denial must not be retried');
  await assert.rejects(issueManagedAdmin(input,io),{message:'isolated_issue_delivery_refused'});
  assert.equal(state.events.at(-1).event,'save_refused');
  assert.equal(state.saves.length,1);
});
