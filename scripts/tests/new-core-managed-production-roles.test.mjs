import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { inspectManagedProductionRoles } from '../ci/new-core-managed-production-roles.mjs';
import { TARGET } from '../ci/lythaus-new-core-isolation-review.mjs';
import { branchQualifiedDatabaseTarget } from '../ci/planetscale-0021-target-identity.mjs';

const labels = ['lythaus_admin','lythaus_privacy','lythaus_runtime','lythaus_jobs'];
const secrets = ['PRODUCTION_ADMIN','PRIVACY','RUNTIME','JOBS'].map(name => 'LYTHAUS_NEW_CORE_' + name + '_DATABASE_URL');
function fixture() {
  const env = {PLANETSCALE_API_TOKEN:'fixture:fake'};
  const records = new Map();
  const target = {database:'lythaus-new-core',databaseId:'87dbkhprjh30',branchId:TARGET.branch,originSha256:TARGET.origin,
    productionAdminDiagnostic:{managedRoleId:'a00000000000'},managedProductionRoles:{}};
  const probe = {requests:0, connections:0, reads:0, peer:true, receipt:true, inventory:{}, contract:{}, target:true};
  const database = {id:target.databaseId,name:target.database,kind:'postgresql'};
  const branch = {id:TARGET.branch,name:'main',production:true,ready:true};
  for (const [index,label] of labels.entries()) {
    const roleId = 'a0000000000' + index;
    const pin = {roleId,providerName:'fixture-' + label,graphSha256:'1'.repeat(64),grantSha256:'2'.repeat(64)};
    const login = 'pscale_api_' + roleId;
    target.managedProductionRoles[label] = pin;
    records.set(roleId,{id:roleId,name:pin.providerName,base_username:login,username:login + '.' + TARGET.branch,
      database_name:'postgres',branch,ready:true,default:false,expired:false,with_replication:false,ttl:0,
      inherited_roles:[],expires_at:null,disabled_at:null,dropped_at:null,drop_failed:null,deleted_at:null});
    env[secrets[index]] = 'postgresql://' + login + '.' + TARGET.branch + ':synthetic@fixture.invalid/postgres?sslmode=verify-full';
  }
  const deps = { target, fetchImpl:async (url,options) => {
    assert.equal(options.method,'GET'); assert.equal(options.redirect,'error'); probe.requests++;
    const suffix = url.split('/databases/lythaus-new-core')[1];
    const body = suffix === '' ? database : suffix === '/branches/main' ? branch : records.get(suffix.split('/').at(-1));
    return {status:body ? 200 : 404,url,json:async () => body};
  }, parseTarget:raw => ({...branchQualifiedDatabaseTarget(raw),originFingerprint:probe.target ? TARGET.origin : 'wrong'}),
  verifyPeer: () => assert.equal(probe.peer,true), matchesReceipt: async () => probe.receipt, createClient: async config => {
    assert.equal(config.ssl.rejectUnauthorized,true);
    const login = new URL(config.connectionString).username.split('.')[0];
    const label = labels.find(name => 'pscale_api_' + target.managedProductionRoles[name].roleId === login);
    probe.connections++;
    return {on(){}, async connect(){}, async end(){}, connection:{stream:{}}, async query(sql) {
      if (sql.includes('candidate_login_sha256')) return {rows:[{role_class:label,candidate_login_sha256:createHash('sha256').update(login).digest('hex'),
        class_parent_edges:'0',class_owned_objects:'0',candidate_assumable_roles:'0',candidate_owned_objects:'0',candidate_direct_acl_dependencies:'0',
        candidate_default_acls:'0',role_settings:'0',user_mappings:'0',class_present:true,class_restricted:true,candidate_restricted:true,
        inherit_only_edge:true,candidate_parent_edges:'1',representative_read:true,membership_insert_or_update:false,audit_update:false,
        bootstrap_execute:false,membership_delete:label==='lythaus_privacy',audit_delete:label==='lythaus_privacy',
        credential_hash_read:['lythaus_jobs','lythaus_runtime'].includes(label),legal_hold_table_read:label==='lythaus_privacy',...probe.inventory}]};
      if (sql.includes('AS graph_sha256')) return {rows:[{primary_session:true,candidate_boundary:true,class_boundary:true,
        grant_sha256:'2'.repeat(64),graph_sha256:'1'.repeat(64),...probe.contract}]};
      if (sql.endsWith('LIMIT 0')) { probe.reads++; return {rowCount:0}; }
      assert.ok(['BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY','ROLLBACK'].includes(sql)); return {rows:[]};
    }};
  }};
  return {env,deps,target,probe,records,branch,database};
}

test('exact provider, TLS, session, grant and class checks precede all five zero-row reads',async () => {
  const f = fixture();
  assert.deepEqual(await inspectManagedProductionRoles(f.env,f.deps),{passed:true,inputs:Object.fromEntries(labels.map(role=>[role,true]))});
  assert.equal(f.probe.requests,6); assert.equal(f.probe.connections,4); assert.equal(f.probe.reads,5);
});
test('incomplete, swapped, duplicate and reserved pins stop before contacting a provider',async () => {
  for (const change of [f=>{f.target.databaseId='wrong';},f=>{f.target.managedProductionRoles.lythaus_runtime=null;},
    f=>{f.target.managedProductionRoles.lythaus_admin=f.target.managedProductionRoles.lythaus_jobs;},
    f=>{f.target.managedProductionRoles.lythaus_jobs.roleId='1rggg2c6gwtc';},f=>{f.target.managedProductionRoles.lythaus_jobs.grantSha256=null;},
    f=>{f.target.productionAdminDiagnostic.managedRoleId='a00000000002';}]) {
    const f=fixture(); change(f); assert.equal((await inspectManagedProductionRoles(f.env,f.deps)).passed,false); assert.equal(f.probe.requests,0);
  }
});
test('displaced primary, SQL URLs, TLS, provider roles, fingerprints and authority drift cannot qualify',async () => {
  for (const change of [f=>{f.branch.id='wrong';},f=>{f.database.id='wrong';},f=>{f.records.values().next().value.inherited_roles=['admin'];},
    f=>{f.records.values().next().value.expired=true;},f=>{f.records.values().next().value.name='lythaus-isolated-admin';},
    f=>{f.env[secrets[0]]=f.env[secrets[3]];},f=>{f.env[secrets[0]]=f.env[secrets[0]].replace('verify-full','disable');},
    f=>{f.probe.peer=false;},f=>{f.probe.target=false;},f=>{f.probe.receipt=false;},
    ...['class_owned_objects','candidate_assumable_roles','candidate_direct_acl_dependencies','candidate_owned_objects','role_settings','user_mappings']
      .map(key=>f=>{f.probe.inventory[key]='1';}),
    ...['bootstrap_execute','membership_insert_or_update','membership_delete','audit_delete','audit_update','credential_hash_read'].map(key=>f=>{f.probe.inventory[key]=true;}),
    ...['primary_session','candidate_boundary','class_boundary'].map(key=>f=>{f.probe.contract[key]=false;}),
    ...['grant_sha256','graph_sha256'].map(key=>f=>{f.probe.contract[key]='0'.repeat(64);})]) {
    const f=fixture(); change(f); const report=await inspectManagedProductionRoles(f.env,f.deps);
    assert.deepEqual(report,{passed:false,inputs:{}}); assert.equal(f.probe.reads,0);
  }
});
