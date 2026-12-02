import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { inspectNewCoreDiagnosticTarget } from '../ci/new-core-admin-diagnostic-target.mjs';

const plan = JSON.parse(readFileSync(new URL('../../infrastructure/cloudflare/production-database-transition.json', import.meta.url)));
const hash = value => createHash('sha256').update(value).digest('hex');
const worker = 'lythaus-admin-api-development';
const versionId = plan.rollback.servingVersionsAtInspection[worker];
const id = '123456abcdef';
const branchId = plan.destination.branchId;
const username = 'pscale_api_' + id;
const driveId = 'a'.repeat(32);
const ca = 'b'.repeat(32);
const environment = {PLANETSCALE_API_TOKEN:'fixture-id:fixture-token', CLOUDFLARE_API_TOKEN:'synthetic'};

function fixture() {
  const destination = structuredClone(plan.destination);
  destination.connectors.lythaus_admin = driveId;
  const origin = {scheme:'postgres', host:'fixture.psdb.cloud', port:5432, database:'postgres'};
  destination.originSha256 = hash(JSON.stringify(origin));
  Object.assign(destination.productionAdminDiagnostic, {managedRoleId:id, caCertificateId:ca, uiAudienceSha256:hash('synthetic-ui')});
  destination.managedProductionRoles = {lythaus_admin:{roleId:id,providerName:'production-admin'}};
  const db = {id:plan.destination.databaseId, name:plan.destination.database, kind:'postgresql'};
  const branch = {id:branchId, name:'main', ready:true, production:true};
  const role = {id, branch, name:'production-admin', base_username:username, username:username + '.' + branchId,
    database_name:'postgres', ready:true, default:false, expired:false, ttl:null, expires_at:null, disabled_at:null,
    dropped_at:null, drop_failed:null, deleted_at:null, with_replication:false, inherited_roles:[]};
  const drive = {id:driveId, origin:{...origin, user:role.username}, mtls:{sslmode:'verify-full', ca_certificate_id:ca}, caching:{disabled:true}};
  const service = {id:'c8cf659212be4915a78ec7f861e8ad81', name:worker};
  const serving = {version_id:versionId, percentage:100};
  const bindings = [{name:'ACCESS_SUBJECT_HMAC_KEY',type:'secret_text'},
    {name:'DB_ADMIN_FRESH',type:'hyperdrive',id:plan.rollback.connectors.lythaus_admin},
    {name:'DB_PRIVACY_FRESH',type:'hyperdrive',id:plan.rollback.connectors.lythaus_privacy}];
  const version = {id:versionId, metadata:{created_on:'2026-11-25T12:00:00Z'},
    annotations:{'workers/tag':'2961ad91f9ad62ff3276f87195b0a7a821b559e1'}, resources:{bindings}};
  const routes = [{id:'fdd1069c3f0c44828a94c509e85692a6',pattern:'admin.lythaus.co/api/admin/*',script:worker},
    {id:'e5df5ef89cf54e00bd9f86bc61729672',pattern:'admin.lythaus.co/api/admin/production-auth-acceptance/*',script:'lythaus-auth-acceptance-coordinator-development'}];
  const app = {id:'2d440b64-6cde-48d7-b3cb-132129ee036f',name:'Lythaus Admin UI',type:'self_hosted',domain:'admin.lythaus.co',aud:'synthetic-ui'};
  const resources = new Map([['/databases/lythaus-new-core',db],['/branches/main',branch],['/roles/'+id,role],
    ['/configs/'+driveId,drive],['/workers/'+service.id,service],['/deployments',{deployments:[{versions:[serving]}]}],
    ['/versions/'+versionId,version],['/workers/routes',routes],['/apps/'+app.id,app]]);
  const requests = [];
  const fetchImpl = async (url, init) => {
    assert.equal(init.method,'GET');
    assert.equal(init.redirect,'error');
    requests.push(String(url));
    for (const [suffix, item] of resources) {
      if (String(url).endsWith(suffix)) return Response.json(String(url).startsWith('https://api.cloudflare.com/')
        ? {success:true,result:item} : item);
    }
    assert.fail('unexpected provider path');
  };
  return {input:{destination, environment, fetchImpl}, db, branch, role, drive, service, serving, version, bindings, routes, app, requests};
}

test('new-core production comparison checks both providers and pins a single generated login', async () => {
  const f = fixture();
  assert.deepEqual(await inspectNewCoreDiagnosticTarget(f.input), {branchId, role:username,
    originFingerprint:f.input.destination.originSha256,uiAudience:'synthetic-ui',uiIssuerSha256:plan.destination.productionAdminDiagnostic.uiIssuerSha256});
  assert.equal(new Set(f.requests).size,9);
});

test('unreviewed, rollback, shared and isolated connectors fail before provider access', async () => {
  for (const change of [
    d => { d.connectors.lythaus_admin = null; }, d => { d.connectors.lythaus_admin = plan.destination.isolatedAdminConnector; },
    d => { d.connectors.lythaus_admin = plan.rollback.connectors.lythaus_admin; }, d => { d.connectors.lythaus_jobs = driveId; },
    d => { d.productionAdminDiagnostic.managedRoleId = null; }, d => { d.productionAdminDiagnostic.caCertificateId = null; },
    d => { d.managedProductionRoles.lythaus_admin.roleId = 'abcdefghijkl'; },
    d => { d.managedProductionRoles.lythaus_admin.roleId = d.productionAdminDiagnostic.managedRoleId = '1rggg2c6gwtc'; },
    d => { d.managedProductionRoles.lythaus_admin.providerName = 'lythaus-isolated-admin'; },
  ]) {
    const f = fixture();
    change(f.input.destination);
    await assert.rejects(inspectNewCoreDiagnosticTarget(f.input),/new_core_reviewed_pins_required/);
    assert.deepEqual(f.requests,[]);
  }
});

test('provider drift rejects the target, generated role, TLS, parent, routes or application', async () => {
  for (const change of [
    f => { f.db.id = plan.rollback.databaseId; }, f => { f.branch.ready = false; },
    f => { f.role.default = true; }, f => { f.role.inherited_roles = ['postgres']; },
    f => { f.role.name = 'lythaus-isolated-admin'; }, f => { f.role.base_username = 'another'; },
    f => { f.role.name = 'another-production-name'; },
    f => { f.drive.mtls.ca_certificate_id = 'other'; }, f => { f.drive.origin.host = 'other.psdb.cloud'; },
    f => { f.drive.origin.user = 'postgres.'+branchId; }, f => { f.drive.caching.disabled = false; },
    f => { f.service.name = 'another-worker'; }, f => { f.version.annotations['workers/tag'] = 'e'.repeat(40); },
    f => { f.bindings.shift(); }, f => { f.bindings[1].id = driveId; },
    f => { f.routes[0].script = 'another'; }, f => { f.routes.push({...f.routes[0],pattern:'admin.lythaus.co/api/admin/recovery/*'}); },
    f => { f.app.aud = 'different'; }, f => { f.input.destination.productionAdminDiagnostic.uiIssuerSha256 = hash('https://wrong.cloudflareaccess.com'); },
  ]) {
    const f = fixture();
    change(f);
    await assert.rejects(inspectNewCoreDiagnosticTarget(f.input),/subject_diagnostic_new_core_/);
  }
});
