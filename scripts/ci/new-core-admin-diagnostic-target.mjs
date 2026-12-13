import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createReadOnlyClient, databaseBindings, hyperdriveEvidence, TARGET } from './lythaus-new-core-isolation-review.mjs';
import { parseProductionDeploymentState } from './resolve-production-version-state.mjs';
import { planetScaleServiceTokenAuthorizationHeader } from '../planetscale/service-token-auth.mjs';

const plan = JSON.parse(readFileSync(new URL('../../infrastructure/cloudflare/production-database-transition.json', import.meta.url)));
const worker = 'lythaus-admin-api-development';
const immutable = 'c8cf659212be4915a78ec7f861e8ad81';
const parent = plan.rollback.servingVersionsAtInspection[worker];
const parentSource = '2961ad91f9ad62ff3276f87195b0a7a821b559e1';
const route = 'fdd1069c3f0c44828a94c509e85692a6';
const uiApp = '2d440b64-6cde-48d7-b3cb-132129ee036f';
const requireTarget = (match, reason) => { if (!match) throw Error('subject_diagnostic_' + reason); };

// Only the read-only inspection entry point selects this mode. It never stages or activates a version.
export async function inspectNewCoreDiagnosticTarget({environment, fetchImpl = fetch, destination = plan.destination}) {
  const driveId = destination.connectors.lythaus_admin;
  const { managedRoleId, caCertificateId } = destination.productionAdminDiagnostic;
  const productionRole = destination.managedProductionRoles?.lythaus_admin;
  requireTarget(/^[a-f0-9]{32}$/.test(driveId) && driveId !== TARGET.hyperdrive
    && !Object.values(plan.rollback.connectors).includes(driveId)
    && Object.values(destination.connectors).filter(id => id === driveId).length === 1
    && /^[a-z0-9]{12}$/.test(managedRoleId ?? '') && managedRoleId !== '1rggg2c6gwtc'
    && productionRole?.roleId === managedRoleId && typeof productionRole.providerName === 'string'
    && productionRole.providerName.trim().length > 0 && productionRole.providerName !== 'lythaus-isolated-admin'
    && /^[a-f0-9]{32}$|^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(caCertificateId ?? ''),
  'new_core_reviewed_pins_required');
  const expectedUser = 'pscale_api_' + managedRoleId;
  const qualifiedUser = expectedUser + '.' + TARGET.branch;
  const ps = 'https://api.planetscale.com/v1/organizations/lythaus/databases/lythaus-new-core';
  const psAuthorization = planetScaleServiceTokenAuthorizationHeader(environment.PLANETSCALE_API_TOKEN ?? '');
  async function psRead(suffix) {
    const response = await fetchImpl(ps + suffix, {method:'GET', redirect:'error', cache:'no-store',
      headers:{Authorization:psAuthorization, Accept:'application/json'}, signal:AbortSignal.timeout(15_000)});
    requireTarget(response.status === 200 && !response.redirected, 'new_core_planetscale_unverified');
    return response.json();
  }
  const account = '/accounts/' + TARGET.account;
  const script = account + '/workers/scripts/' + worker;
  const paths = [account + '/hyperdrive/configs/' + driveId, account + '/workers/workers/' + immutable,
    script + '/deployments', script + '/versions/' + parent, '/zones/' + TARGET.zone + '/workers/routes',
    account + '/access/apps/' + uiApp];
  const cf = createReadOnlyClient(environment.CLOUDFLARE_API_TOKEN, fetchImpl, false, new Set(paths));
  const [database, branch, providerRole, drive, service, deployments, version, routes, app] = await Promise.all([
    psRead(''), psRead('/branches/main'), psRead('/branches/main/roles/' + managedRoleId),
    ...paths.map(async path => (await cf.get(path)).result),
  ]);
  requireTarget(database?.id === '87dbkhprjh30' && database.name === 'lythaus-new-core' && database.kind === 'postgresql'
    && branch?.id === TARGET.branch && branch.name === 'main' && branch.ready === true && branch.production === true,
  'new_core_database_mismatch');
  requireTarget(providerRole?.id === managedRoleId && providerRole.branch?.id === TARGET.branch
    && providerRole.branch.name === 'main' && providerRole.base_username === expectedUser && providerRole.username === qualifiedUser
    && providerRole.name === productionRole.providerName
    && providerRole.database_name === 'postgres' && providerRole.ready === true && providerRole.default === false
    && providerRole.expired === false && (providerRole.ttl === null || providerRole.ttl === 0)
    && ['expires_at','disabled_at','dropped_at','drop_failed','deleted_at'].every(k => providerRole[k] === null)
    && providerRole.with_replication === false && Array.isArray(providerRole.inherited_roles) && !providerRole.inherited_roles.length,
  'new_core_role_mismatch');
  const metadata = hyperdriveEvidence(drive, undefined, {branch:TARGET.branch, origin:destination.originSha256, hyperdrive:driveId});
  requireTarget(metadata.idMatches && metadata.originMatches && metadata.branchMatches && metadata.logicalDatabaseMatches
    && metadata.cacheDisabled && metadata.verifyFullAndCaConfigured && drive.mtls.ca_certificate_id === caCertificateId
    && (drive.origin.user ?? drive.origin.username) === qualifiedUser
    && (drive.origin.username === undefined || drive.origin.username === qualifiedUser), 'new_core_connector_mismatch');
  const active = parseProductionDeploymentState(deployments?.deployments?.[0], [version]).serving;
  const bindings = version?.resources?.bindings;
  requireTarget(service?.id === immutable && service.name === worker && active.length === 1 && active[0].versionId === parent
    && active[0].percentage === 100 && active[0].sourceSha === parentSource && version?.id === parent && version.annotations?.['workers/tag'] === parentSource
    && Array.isArray(bindings) && bindings.filter(b => b.name === 'ACCESS_SUBJECT_HMAC_KEY' && b.type === 'secret_text').length === 1
    && !bindings.some(b => b.name === 'DB_ADMIN_NEW_CORE_DIAGNOSTIC')
    && JSON.stringify(databaseBindings({bindings})) === JSON.stringify([
      {name:'DB_ADMIN_FRESH', id:plan.rollback.connectors.lythaus_admin},
      {name:'DB_PRIVACY_FRESH', id:plan.rollback.connectors.lythaus_privacy},
    ]), 'new_core_predecessor_mismatch');
  const productionAdminRoutes = Array.isArray(routes) ? routes.filter(r => r.pattern?.startsWith('admin.lythaus.co/api/admin/')) : [];
  requireTarget(productionAdminRoutes.length === 2
    && productionAdminRoutes.some(r => r.id === route && r.pattern === 'admin.lythaus.co/api/admin/*' && r.script === worker)
    && productionAdminRoutes.some(r => r.id === 'e5df5ef89cf54e00bd9f86bc61729672' && r.pattern === 'admin.lythaus.co/api/admin/production-auth-acceptance/*'
      && r.script === 'lythaus-auth-acceptance-coordinator-development')
    && app?.id === uiApp && app.name === 'Lythaus Admin UI' && app.type === 'self_hosted' && app.domain === 'admin.lythaus.co'
    && typeof app.aud === 'string' && createHash('sha256').update(app.aud).digest('hex') === destination.productionAdminDiagnostic.uiAudienceSha256,
  'new_core_route_or_access_mismatch');
  const uiIssuerSha256 = destination.productionAdminDiagnostic.uiIssuerSha256;
  requireTarget(/^[a-f0-9]{64}$/.test(uiIssuerSha256) && uiIssuerSha256 === destination.ownerAccess.issuerSha256,
    'new_core_issuer_mismatch');
  return {branchId:TARGET.branch, role:expectedUser, originFingerprint:destination.originSha256, uiAudience:app.aud, uiIssuerSha256};
}
