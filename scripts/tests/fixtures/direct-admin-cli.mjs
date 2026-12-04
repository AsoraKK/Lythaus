import assert from 'node:assert/strict';
import { mock } from 'node:test';
import { TARGET } from '../../ci/lythaus-new-core-isolation-review.mjs';
import { APPLICATION_SCHEMAS } from '../../ci/product-integrity-schema-contract.mjs';

// Supply synthetic external evidence while exercising the real CLI and SQL renderer.
async function mockChecks(file, replacements) {
  const url = new URL('../../ci/' + file,import.meta.url);
  mock.module(url,{namedExports:{...await import(url.href),...replacements}});
}

await mockChecks('lythaus-new-core-secret-preflight.mjs',{verifyExistingGate:async () => true});
await mockChecks('new-core-initial-admin-overlay.mjs',{verifyPrivateCustody:async () => true});
// The protected workflow checks out the pinned historical readers separately.
const fixtureFingerprint = db => db.query(
  'SELECT kind, object_name, definition FROM fixture_catalog WHERE schema_name = ANY($1)',[APPLICATION_SCHEMAS]);
await mockChecks('lythaus-new-core-admin-inputs.mjs',{
  verifiedOriginIssuers:() => [],
  loadVerifiedSchemaReaders:async () => ({schemaDefinitionFingerprint:fixtureFingerprint,schemaGrantFingerprint:fixtureFingerprint}),
});
const {branchQualifiedDatabaseTarget} = await import('../../ci/planetscale-0021-target-identity.mjs');
await mockChecks('planetscale-0021-target-identity.mjs',{
  branchQualifiedDatabaseTarget:raw => ({...branchQualifiedDatabaseTarget(raw),originFingerprint:TARGET.origin}),
});

const branch = {id:TARGET.branch,name:'main',production:true,ready:true};
const login = 'pscale_api_llz7lfnin3rf';
const records = new Map([
  ['', {id:'87dbkhprjh30',name:'lythaus-new-core',kind:'postgresql'}],
  ['/branches/main', branch],
  ['/branches/main/roles/llz7lfnin3rf', {id:'llz7lfnin3rf',name:'lythaus-production-admin',base_username:login,
    username:login+'.'+branch.id,database_name:'postgres',branch,ready:true,default:false,expired:false,
    with_replication:false,ttl:0,inherited_roles:[],expires_at:null,disabled_at:null,dropped_at:null,drop_failed:null,deleted_at:null}],
]);
globalThis.fetch = async (url, options) => {
  const prefix = 'https://api.planetscale.com/v1/organizations/lythaus/databases/lythaus-new-core';
  assert.equal(options.method,'GET');
  assert.ok(url.startsWith(prefix) && records.has(url.slice(prefix.length)));
  return {status:200,url,json:async () => records.get(url.slice(prefix.length))};
};

const flags = ['target','staged_fingerprints','roles','membership','exact_column_access',
  'privilege_boundary','authenticated_session','membership_read'];
const queries = [];
class FixtureClient {
  connection = {stream:{}};
  on() {}
  async connect() {}
  async query(sql) {
    if (sql.startsWith('WITH acl AS')) {
      assert.ok(flags.every(flag => sql.includes('AS '+flag)));
      assert.ok(!sql.includes('$1'));
      queries.push('catalog');
      return {rows:[Object.fromEntries(flags.map(name => [name,true]))]};
    }
    if (sql.includes('FROM moderation.cases')) {
      queries.push('moderation');
      return {rows:[{readable:true}]};
    }
    queries.push(sql);
    return {rows:[]};
  }
  async end() {
    assert.deepEqual(queries,['BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY','catalog','moderation','ROLLBACK']);
  }
}
mock.module(import.meta.resolve('pg'),{defaultExport:{Client:FixtureClient}});
