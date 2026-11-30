import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, mock, test } from 'node:test';
import { TARGET } from '../ci/lythaus-new-core-isolation-review.mjs';
import { switchConnector } from '../ci/isolated-credential-connection.mjs';
import { checkTokenPermission, isolatedConnectorWriter, readManagedRole } from '../ci/isolated-credential-provider.mjs';
import { managedAdminPin } from '../ci/isolated-managed-admin-role.mjs';

const generalOrigin = {scheme:'postgres',host:'fixture.invalid',port:5432,database:'postgres'};
const rawHash = crypto.createHash.bind(crypto);
const fixtureSha = rawHash('sha256').update(JSON.stringify(generalOrigin)).digest('hex');
mock.method(crypto,'createHash',(...args) => {
  const hash = rawHash(...args), digest = hash.digest.bind(hash);
  hash.digest = encoding => { const value = digest(encoding); return value === fixtureSha ? TARGET.origin : value; };
  return hash;
});
after(() => mock.restoreAll());
const roleId = 'fixture00001';
const username = 'pscale_api_' + roleId;
const record = {id:roleId,name:'lythaus-isolated-admin',base_username:username,username:username + '.' + TARGET.branch,
  database_name:'postgres',branch:{id:TARGET.branch,name:'main'},ready:true,default:false,expired:false,with_replication:false,
  ttl:0,expires_at:null,deleted_at:null,disabled_at:null,dropped_at:null,drop_failed:null,inherited_roles:[]};
const managedAdmin = managedAdminPin(record,roleId);
const baselineRestart = '2026-11-24T07:00:00Z', restartAt = '2026-11-29T01:10:03.077Z';
const url = 'https://api.cloudflare.com/client/v4/accounts/' + TARGET.account + '/hyperdrive/configs/' + TARGET.hyperdrive;

function simulate({fault} = {}) {
  const original = {id:TARGET.hyperdrive,name:'isolated',caching:{disabled:true},restarted_on:baselineRestart,
    origin:{...generalOrigin,user:'lythaus_admin.' + TARGET.branch},mtls:{sslmode:'verify-full',ca_certificate_id:'a8f4efa8-595d-4a9b-ac9d-2e05f3c60d96'}};
  const live = structuredClone(original), calls = [];
  const writer = isolatedConnectorWriter({token:'fixture-token',managedAdmin,fetchImpl:async (path,init) => {
    calls.push(init.method);
    assert.equal(init.redirect,'error');
    if (init.method === 'PATCH') {
      assert.equal(path,url);
      const body = JSON.parse(init.body);
      assert.deepEqual(body,{origin:{user:record.username,password:'fixture-only'}});
      live.origin.user = body.origin.user;
      if (fault === 'lost-patch') throw new Error('fixture_lost');
      if (fault === 'changed') live.caching.disabled = false;
    } else {
      assert.equal(path,url + '/restart');
      assert.equal(init.method,'POST');
      assert.equal(init.body,undefined);
      live.restarted_on = restartAt;
      if (fault === 'lost-restart') throw new Error('fixture_lost');
    }
    return Response.json({success:true,result:live});
  }});
  const run = () => switchConnector({approved:{baselineRestart},old:original,managedAdmin,password:'fixture-only',
    writer,read:async () => structuredClone(live),record:async event => { calls.push(event); }});
  return {run,calls,live,writer};
}
test('updates only the two origin fields and restarts once after independent readback', async () => {
  const f = simulate();
  assert.equal(await f.run(),restartAt);
  assert.deepEqual(f.calls,['origin_patch_requested','PATCH','pool_restart_requested','POST']);
  await assert.rejects(f.run, /changed_before_switch/);
  await assert.rejects(() => f.writer.restart(), /write_order/);
});
test('stops before a subsequent write when an acknowledgment is lost or the connector drifts', async () => {
  for (const fault of ['changed','lost-patch','lost-restart']) {
    const f = simulate({fault});
    await assert.rejects(f.run);
    assert.equal(f.calls.filter(x => x === 'PATCH').length,1);
    assert.equal(f.calls.filter(x => x === 'POST').length,fault === 'lost-restart' ? 1 : 0);
    await assert.rejects(f.run);
    assert.equal(f.calls.filter(x => x === 'PATCH').length,1);
  }
});
test('distinguishes permission evidence, unavailable token policy metadata and explicit denials', async () => {
  const tokenId = 'a'.repeat(32);
  const allow = {effect:'allow',permission_groups:[{name:'Hyperdrive Write'}],resources:{['com.cloudflare.api.account.' + TARGET.account]:'*'}};
  function fixture(policies,status='active') {
    return async (path,init) => {
      assert.equal(init.method,'GET');
      assert.ok(path.endsWith('/tokens/verify') || path.endsWith('/tokens/' + tokenId));
      if (!policies) return new Response(null,{status:403});
      return Response.json({success:true,result:path.endsWith('/verify') ? {id:tokenId,status} : {id:tokenId,status,policies}});
    };
  }
  assert.equal(await checkTokenPermission('fixture',fixture([allow])),'token_metadata');
  assert.equal(await checkTokenPermission('fixture',fixture()),'owner_attested');
  for (const policies of [[allow,{...allow,effect:'deny'}],[allow,{effect:'deny'}],[{...allow,permission_groups:[{name:'Hyperdrive Read'}]}]])
    await assert.rejects(() => checkTokenPermission('fixture',fixture(policies)),/token_policy_denies|token_hyperdrive_write_missing/);
  await assert.rejects(() => checkTokenPermission('fixture',fixture([],'expired')),/token_inactive/);
});
test('reads only the isolated database and branch, refusing a duplicate managed role before issuance', async () => {
  const base = 'https://api.planetscale.com/v1/organizations/lythaus/databases/lythaus-new-core';
  let roles = [];
  const fetchImpl = async (path,init) => {
    assert.equal(init.method,'GET');
    assert.equal(init.redirect,'error');
    assert.equal(init.headers.authorization,'fixture-id:fixture-token');
    if (path === base) return Response.json({id:'87dbkhprjh30',name:'lythaus-new-core',kind:'postgresql'});
    if (path === base + '/branches/main') return Response.json({id:TARGET.branch,name:'main',kind:'postgresql',deleted_at:null});
    if (path === base + '/branches/main/roles/' + roleId) return Response.json(record);
    assert.equal(path,base + '/branches/main/roles?page=1&per_page=100');
    return Response.json({current_page:1,total_count:roles.length,next_page:null,data:roles});
  };
  const options = {token:'fixture-id:fixture-token',fetchImpl};
  await readManagedRole(options);
  roles = [record];
  await assert.rejects(() => readManagedRole(options), /existing_managed_role/);
  assert.deepEqual(await readManagedRole({...options,roleId}),managedAdmin);
});
