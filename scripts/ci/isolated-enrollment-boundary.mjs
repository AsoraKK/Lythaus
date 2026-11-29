import { createHash } from 'node:crypto';
import { accessEvidence, TARGET } from './lythaus-new-core-isolation-review.mjs';
import { collectAdminInputs } from './lythaus-new-core-admin-inputs.mjs';
import { checkOrigin, readCa, testAccessChecks } from './lythaus-new-core-isolated-setup.mjs';
import { ACCOUNT, createSetupClient, DRIVE, RECORDED_ROUTE_ID, RECORDED_WORKER_ID,
  ROUTED_BINDING_ID, SCRIPT, ZONE } from './new-core-isolated-cloudflare.mjs';
import { verifyWorkerVersion } from './new-core-isolated-worker.mjs';
import { REPAIR_PINS } from './new-core-isolated-repair-pins.mjs';
import { verifyAnonymousTestGate } from './new-core-test-access-probe.mjs';

const appId = 'edd1c92d-bb85-4cd3-b31b-5971a7b12d13';
const caId = 'a8f4efa8-595d-4a9b-ac9d-2e05f3c60d96';
const servingVersion = '260d15e3-dd61-47db-bbf4-5dd3839141a5';
const deploymentId = '9a2ebdb2-33e2-4c8c-8315-010140aeb6c0';
const sha256 = value => createHash('sha256').update(value).digest('hex');

function requireCheck(condition, code) {
  if (!condition) throw new Error('isolated_enrollment_' + code);
}

export function assertEnrollmentRouting({route, dns, subdomain, deployments}) {
  requireCheck(route?.id === RECORDED_ROUTE_ID && route.pattern === TARGET.hostname + '/*'
    && route.script === TARGET.worker, 'route_changed');
  requireCheck(dns?.length === 1 && dns[0].id === 'f934c861412f949f274856fd0282e328'
    && dns[0].name === TARGET.hostname && dns[0].type === 'A' && dns[0].content === '192.0.2.1'
    && dns[0].proxied === true, 'dns_changed');
  requireCheck(subdomain?.enabled === false && subdomain.previews_enabled === false, 'worker_exposed');
  const current = (Array.isArray(deployments) ? deployments : deployments?.deployments)?.[0];
  requireCheck(current?.id === deploymentId && current.versions?.length === 1
    && current.versions[0].version_id === servingVersion && current.versions[0].percentage === 100,
  'deployment_changed');
}

export function assertEnrollmentAccess({app, policies, issuer, expectedOwner}) {
  requireCheck(Array.isArray(app?.allowed_idps), 'access_providers_changed');
  const idps = [...app.allowed_idps].sort();
  requireCheck(sha256(JSON.stringify(idps)) === '043b9abc9eb99a2f88dc399921c7bf390437f33b724d96ca9549a148493cc0fb',
    'access_providers_changed');
  const checks = testAccessChecks(app, [app], {idps}, appId, true);
  requireCheck(Object.values(checks).every(value => value === true), 'access_app_changed');
  requireCheck(sha256(issuer) === '3f706c248a4d0dc0950dd428a993ab52eddc52ae0e93e42376a9a11b3386bdd8'
    && sha256(app.aud) === '41aefd1d7abc6594af51c0e1e2d7f01b1842d051b0eeb4ab84ae9ab5fc4b0a9e',
  'access_identity_changed');
  const allow = policies.find(policy => policy.decision === 'allow' && policy.precedence === 1);
  requireCheck(allow?.id === '2e797698-f98b-4086-bc70-9df1f7877fe0'
    && allow.updated_at === '2026-11-24T06:21:36Z', 'reviewed_owner_policy_changed');
  const selector = allow?.include?.[0]?.email;
  const owner = expectedOwner || (typeof selector === 'string' ? selector : selector?.email);
  requireCheck(policies.some(p => ['deny','block'].includes(p.decision) && p.precedence === 2)
    && accessEvidence([app], policies, owner).intendedOwnerVerified === true, 'owner_policy_changed');
  return owner;
}

export async function readIsolatedServingBoundary({env,restartAt,managedAdmin,fetchImpl = fetch}) {
  const get = (url, init) => {
    requireCheck(init?.method === 'GET', 'read_only');
    return fetchImpl(url, init);
  };
  const api = createSetupClient({token:env.CLOUDFLARE_API_TOKEN, fetchImpl:get});
  const appPath = `${ACCOUNT}/access/apps/${appId}`;
  const [app, policies, organization, route, dns, subdomain, deployments, drive] = await Promise.all([
    api.request(appPath), api.list(appPath + '/policies'), api.request(ACCOUNT + '/access/organizations'),
    api.request(ZONE + '/workers/routes/' + RECORDED_ROUTE_ID), api.dns(TARGET.hostname),
    api.request(SCRIPT + '/subdomain'), api.request(SCRIPT + '/deployments'), api.request(DRIVE),
  ]);
  const issuer = 'https://' + organization.auth_domain;
  const owner = assertEnrollmentAccess({app, policies, issuer, expectedOwner:env.LYTHAUS_NEW_CORE_OWNER_EMAIL});
  assertEnrollmentRouting({route, dns, subdomain, deployments});
  checkOrigin(drive, caId, managedAdmin);
  requireCheck(Number.isFinite(Date.parse(restartAt)) && drive.restarted_on === restartAt, 'pool_restart_unverified');
  const version = await verifyWorkerVersion({request:api.request, workerId:RECORDED_WORKER_ID,
    versionId:servingVersion, issuer, audience:app.aud, pins:REPAIR_PINS});
  requireCheck(version.parentVersionId === ROUTED_BINDING_ID, 'key_lineage_changed');
  await verifyAnonymousTestGate(issuer, get);
  return {api,drive,owner,get};
}

export async function verifyIsolatedEnrollmentBoundary({env, restartAt, privateCredentialConfirmed, existingPlanConfirmedByOwner,
  ownerSelectorConfirmed, fetchImpl = fetch}) {
  requireCheck(privateCredentialConfirmed === true && existingPlanConfirmedByOwner === true
    && ownerSelectorConfirmed === true, 'owner_review_required');
  const {readManagedRole} = await import('./isolated-credential-provider.mjs');
  requireCheck(/^[a-z0-9]{12}$/.test(env.MANAGED_ROLE_ID ?? ''),'managed_role_required');
  const managedAdmin = await readManagedRole({token:env.PLANETSCALE_API_TOKEN,roleId:env.MANAGED_ROLE_ID,fetchImpl});
  const {api,owner,get} = await readIsolatedServingBoundary({env,restartAt,managedAdmin,fetchImpl});
  let ca;
  const inputs = await collectAdminInputs({env, privateCredentialConfirmed, existingPlanConfirmedByOwner,
    expectedOwner:owner, fetchImpl:get, expectedCaId:caId, managedAdmin, probeMembershipRead:true, onVerifiedCa:value => { ca = value; }});
  requireCheck(inputs.ready && inputs.admin.syntheticMembershipRead === 'no_match'
    && inputs.verifier.bootstrapClean && ca?.id === caId, 'database_or_coverage_unverified');
  await readCa(api, ca, caId);
  return {workerId:RECORDED_WORKER_ID, servingVersion, sourceSha:REPAIR_PINS.sourceSha,
    deploymentId, hyperdrive:TARGET.hyperdrive, branch:TARGET.branch, verifiedTls:true, bootstrapClean:true};
}
