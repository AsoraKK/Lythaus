import assert from 'node:assert/strict';
import { test } from 'node:test';
import { managedAdminPin, managedAdminUsername, qualifyManagedAdmin } from '../ci/isolated-managed-admin-role.mjs';
import { verifyManagedAdminCandidate, verifyIsolatedVerifier } from '../ci/lythaus-new-core-admin-inputs.mjs';
import { TARGET } from '../ci/lythaus-new-core-isolation-review.mjs';

const id = 'abcdefgh2345', username = 'pscale_api_' + id;
function record() {
  return {id, name:'lythaus-isolated-admin', base_username:username, username:username + '.' + TARGET.branch,
    database_name:'postgres', branch:{name:'main',id:TARGET.branch}, ready:true, expired:false, default:false,
    with_replication:false, ttl:null, expires_at:null, deleted_at:null, disabled_at:null, dropped_at:null,
    drop_failed:null, inherited_roles:[]};
}
function catalog() {
  return {primary_matches:true, restricted_candidate:true, restricted_reference:true, reference_acl_scope:true,
    exact_graph:true, no_extra_authority:true, ddl_denied:true, direct_mutations_denied:true,
    bootstrap_only:true, route_access:true, session_matches:true, read_only:true};
}

test('provider pin ties approved ID to exact branch, generated login and active restricted lifecycle', () => {
  const pin = managedAdminPin(record(),id);
  assert.ok(Object.isFrozen(pin)); assert.equal(managedAdminUsername(pin),username);
  assert.throws(() => managedAdminUsername({...pin}), /pin_required/);
  for (const change of [{base_username:'postgres'},{username:username + '.wrong'},{database_name:'other'},
    {branch:{id:TARGET.branch,name:'dev'}},{name:'other'},{expired:true},{ready:false},{default:true},
    {with_replication:true},{inherited_roles:['postgres']},{inherited_roles:['lythaus_admin']},
    {disabled_at:new Date().toISOString()},{ttl:600},{expires_at:'2099-01-01'}]) {
    assert.throws(() => managedAdminPin({...record(),...change},id), /provider_identity_unverified/);
  }
  assert.throws(() => managedAdminPin(record(),'0123456789ab'), /provider_identity_unverified/);
});

test('every catalog invariant is required; operator review and candidate authentication are separate', async () => {
  const pin = managedAdminPin(record(),id), row = catalog();
  const client = {query:async (_sql, params) => {assert.equal(params[0],username); return {rows:[row]};}};
  await qualifyManagedAdmin(client,pin,{session:true});
  for (const key of Object.keys(row)) {
    row[key] = false;
    await assert.rejects(qualifyManagedAdmin(client,pin,{session:true}), /catalog_boundary_failed/);
    if (['session_matches','read_only'].includes(key)) await qualifyManagedAdmin(client,pin);
    row[key] = true;
  }
  await assert.rejects(qualifyManagedAdmin({query:async () => ({rows:[]})},pin));
});

function connection(role, overrides = {}) {
  const pin = managedAdminPin(record(),id), admin = role === username, sql = [];
  const mock = {
    raw:'postgresql://' + role + '.' + TARGET.branch + ':fixture-only@origin.invalid/postgres?sslmode=verify-full',
    managedAdmin:pin, privateCredentialConfirmed:true, parseTarget:() => ({branchId:TARGET.branch,
      originFingerprint:TARGET.origin, origin:{port:5432, host:'origin.invalid'}, sqlDatabaseName:'postgres',role}),
    readIssuers:() => ['issuer'], fingerprintReaders:{
      schemaDefinitionFingerprint:async () => ({sha256:'69769fb59964a84355d5cc24e8f6c1a23595076a3d1d5f39e45add3e58dff90e'}),
      schemaGrantFingerprint:async () => ({sha256:overrides.grants ?? '65ae6c5e98cacafdd1de5fd58703bd5358a65b9f73781881ee35383debbb4513'}),
    },
    createClient:() => ({connection:{stream:{}},connect:async () => {},end:async () => {},query:async (query, params) => {
      sql.push(query);
      if (query.includes('AS restricted_role')) {
        assert.equal(params[0],role);
        return {rows:[{session_matches:true,read_only:true,restricted_role:!admin,ddl_denied:true,direct_inserts_denied:true,
          bootstrap_execute:admin,verifier_execute:!admin}]};
      }
      if (query.includes('AS exact_graph')) return {rows:[{...catalog(),...overrides.catalog}]};
      if (query.includes(' AS clean')) return {rows:[{clean:overrides.clean ?? true}]};
      if (query.includes('FROM moderation.cases') && overrides.failModeration) throw new Error('synthetic denial');
      return {rows:[],rowCount:0};
    }}),
  };
  return {mock,sql};
}

test('direct private login must pass role graph, isolated reads, TLS and canonical fingerprints', async () => {
  const f = connection(username), {report} = await verifyManagedAdminCandidate(f.mock);
  assert.ok(report.verified && report.verifiedTls && report.receiptFingerprintsMatch && report.moderationRead);
  assert.equal(report.syntheticMembershipRead,'no_match');
  assert.ok(f.sql.some(query => query.includes('FROM moderation.cases') && query.includes('LIMIT 0')));
  for (const change of [{grants:'drift'},{failModeration:true},{catalog:{exact_graph:false}}]) {
    await assert.rejects(verifyManagedAdminCandidate(connection(username,change).mock));
  }
  await assert.rejects(verifyManagedAdminCandidate({...f.mock,privateCredentialConfirmed:false}), /custody_unconfirmed/);
  await assert.rejects(verifyManagedAdminCandidate({...f.mock,readIssuers:() => {throw new Error('untrusted');}}));
  await assert.rejects(verifyManagedAdminCandidate(connection('lythaus_admin').mock), /role_mismatch/);
});

test('verifier-only preflight reads canonical state without receiving an Admin credential', async () => {
  assert.ok((await verifyIsolatedVerifier(connection('lythaus_verifier').mock)).report.bootstrapClean);
  await assert.rejects(verifyIsolatedVerifier(connection('lythaus_verifier',{clean:false}).mock), /bootstrap_state_changed/);
  await assert.rejects(verifyIsolatedVerifier(connection('lythaus_verifier',{grants:'drift'}).mock), /schema_or_grants_changed/);
});
