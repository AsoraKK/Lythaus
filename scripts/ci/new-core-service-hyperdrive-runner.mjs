import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { githubRead } from './planetscale-native-restore-evidence.mjs';
import { planetScaleServiceTokenAuthorizationHeader } from '../planetscale/service-token-auth.mjs';
import { branchQualifiedDatabaseTarget } from './planetscale-0021-target-identity.mjs';
import { readReviewedProviderLogin, verifyProviderPrimary } from './new-core-managed-production-roles.mjs';
import { transition } from './new-core-unbound-source.mjs';
import { checkTokenPermission } from './isolated-credential-provider.mjs';
import { TARGET } from './lythaus-new-core-isolation-review.mjs';
import { attachments, caId, check } from './new-core-admin-hyperdrive-inventory.mjs';
import { reportFailure } from './new-core-service-diagnostics.mjs';
import { capacity, connection } from './new-core-admin-hyperdrive.mjs';
import { serviceControl } from './new-core-service-hyperdrive-control.mjs';
import { serviceCloudflare, servicePin, createServiceOnce } from './new-core-service-hyperdrive-create.mjs';
import { checkServiceHistory } from './new-core-service-hyperdrive-history.mjs';
import { observeServicePlan } from './new-core-service-hyperdrive-inventory.mjs';
import { qualifyServiceDirect } from './new-core-service-hyperdrive-direct.mjs';
import { coordinatorServicePin } from './new-core-service-session-coordinator.mjs';

const writer = {id:'d10ca2767946882ebaaa04790addd86e',permission:'721b2f51fba74871bd361de65aeb7e03'};
const report = (env,s) => appendFileSync(env.GITHUB_STEP_SUMMARY,s+'\n\n');
const ids = rows => rows.map(row=>row.id).sort();

export async function run(env,mode,dependencies = {}) {
  const {control=serviceControl,history=checkServiceHistory,reader=githubRead,makeApi=serviceCloudflare,
    authorize=planetScaleServiceTokenAuthorizationHeader,tokenPermission=checkTokenPermission,
    primary=verifyProviderPrimary,providerLogin=readReviewedProviderLogin,direct=qualifyServiceDirect,
    parse=branchQualifiedDatabaseTarget,adminConnection=connection,measure=capacity,observe=observeServicePlan,
    scan=attachments,create=createServiceOnce,writeReport=report,writeOutput=(e,s)=>appendFileSync(e.GITHUB_OUTPUT,s)} = dependencies;
  const stage = dependencies.stage ?? (()=>{});
  stage('github_source_and_approval');
  const gate = await control(env,mode);
  const read = path => reader(env,path);
  stage('github_history');
  await history(gate.role,env.GITHUB_RUN_ID,read);
  if (mode === 'plan') {
    writeReport(env,'Review deployments → production → Comment; paste this complete line before approval:');
    writeReport(env,'~~~text\n'+gate.comment+'\n~~~');
    writeReport(env,'Window closes '+new Date(gate.deadline).toISOString()+'.');
    return;
  }
  let attempted = false;
  try {
    stage('secret_presence');
    check(env.CLOUDFLARE_API_TOKEN,'missing_cloudflare_token');
    check(env.PLANETSCALE_API_TOKEN,'missing_planetscale_token');
    check(env.SERVICE_DATABASE_URL,'missing_service_credential');
    check(env.LYTHAUS_NEW_CORE_PRODUCTION_ADMIN_DATABASE_URL,'missing_admin_credential');
    stage('service_pin');
    const pin = servicePin(gate.role), token = env.CLOUDFLARE_API_TOKEN;
    const api = makeApi(token,gate.role);
    stage('planetscale_authorization');
    const auth = authorize(env.PLANETSCALE_API_TOKEN);
    const {destination} = transition;
    const rolePin = gate.role==='coordinator'?coordinatorServicePin():destination.managedProductionRoles['lythaus_'+gate.role];
    const absent = plan => {
      const proposal = gate.role==='coordinator'?plan.coordinatorPlan:plan.proposals.find(p=>p.name===pin.name);
      return proposal?.name===pin.name && proposal.status==='ABSENT'
        && (gate.role!=='coordinator' || (proposal.login===pin.user && proposal.group===rolePin.group
          && proposal.secret==='production/LYTHAUS_NEW_CORE_AUTH_ACCEPTANCE_DATABASE_URL'));
    };
    const authority = async () => {
      stage('cloudflare_token');
      check(await tokenPermission(token,fetch,writer) === 'token_metadata','writer_policy_unverified');
      stage('planetscale_primary');
      await primary(destination,auth,fetch);
      stage('planetscale_managed_login');
      check(await providerLogin(rolePin,auth,fetch) === pin.user.split('.')[0],'provider_login_changed');
    };
    await authority();
    stage('credential_target');
    const parsed = parse(env.SERVICE_DATABASE_URL);
    const password = decodeURIComponent(new URL(env.SERVICE_DATABASE_URL).password);
    check(password && parsed.username === pin.user && parsed.branchId === TARGET.branch
      && parsed.originFingerprint === TARGET.origin && parsed.sqlDatabaseName === 'postgres','service_credential_target_changed');
    stage('direct_qualification');
    writeReport(env,'Direct service qualification: '+JSON.stringify(await direct(gate.role,env.SERVICE_DATABASE_URL,{stage})));
    stage('cloudflare_certificate');
    const cert = (await api.get('/mtls_certificates/'+caId)).result;
    stage('admin_credential_target');
    const admin = adminConnection(env.LYTHAUS_NEW_CORE_PRODUCTION_ADMIN_DATABASE_URL,cert);
    stage('cloudflare_inventory');
    const initial = await observe(api);
    check(absent(initial.plan),'service_not_absent');
    const before = ids(initial.rows), baseline = await scan(api);
    stage('connection_capacity');
    const samples = await measure(admin);
    writeReport(env,'Primary capacity samples: '+JSON.stringify(samples));
    stage('creation_context');
    const verified = await create({role:gate.role,api,password,before,baseline,scan,stage,
      report:s=>writeReport(env,s),onAttempt:()=>{attempted=true;stage('connector_create');},recheck:async()=>{
        await authority();
        stage('github_boundary_review');
        await Promise.all([control(env,mode),history(gate.role,env.GITHUB_RUN_ID,read)]);
        stage('boundary_inventory');
        const current = await observe(api);
        check(absent(current.plan)
          && JSON.stringify(ids(current.rows)) === JSON.stringify(before),'precreate_inventory_changed');
        stage('boundary_capacity');
        writeReport(env,'Boundary capacity samples: '+JSON.stringify(await measure(admin)));
        stage('boundary_attachments_and_window');
        check((await scan(api)).hash === baseline.hash && Date.now() < gate.deadline,'precreate_surface_or_window_changed');
      }});
    stage('verification_receipt');
    writeReport(env,'UNBOUND_CONNECTOR_VERIFIED\n\n~~~json\n'+JSON.stringify(verified,null,2)+'\n~~~');
  } catch (error) {
    if (!attempted) writeOutput(env,'preflight_only=true\n');
    throw error;
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let current = 'startup';
  run(process.env,process.argv[2],{stage:name=>{current=name;}}).catch(error=>reportFailure(current,error));
}
