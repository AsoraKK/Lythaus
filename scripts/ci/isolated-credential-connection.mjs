import { appendFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { credentialCheck as check, credentialGate, switchArtifact } from './isolated-credential-gate.mjs';
import { checkTokenPermission, isolatedConnectorWriter, readManagedRole } from './isolated-credential-provider.mjs';
import { readIsolatedServingBoundary } from './isolated-enrollment-boundary.mjs';
import { verifyIsolatedVerifier, verifyManagedAdminCandidate, selectCa } from './lythaus-new-core-admin-inputs.mjs';
import { checkOrigin, readCa } from './lythaus-new-core-isolated-setup.mjs';
import { ACCOUNT, DRIVE } from './new-core-isolated-cloudflare.mjs';
import { TARGET } from './lythaus-new-core-isolation-review.mjs';

const caId = 'a8f4efa8-595d-4a9b-ac9d-2e05f3c60d96';
async function matchCa(api,issuers) {
  const ca = await selectCa(async route => ({result:await api.request(ACCOUNT + '/' + route)}),issuers,caId);
  check(ca.id === caId && await readCa(api,ca,caId) === caId,'origin_ca_changed');
}
function preserved(config) {
  const {modified_on,restarted_on,origin,...rest} = config;
  const {user,username,password,...target} = origin;
  return {...rest,origin:target};
}
export async function switchConnector({approved,old,managedAdmin,password,writer,read,record}) {
  checkOrigin(old,caId);
  check(old.restarted_on === approved.baselineRestart,'restart_changed');
  function assertTarget(observed) {
    checkOrigin(observed,caId,managedAdmin);
    check(isDeepStrictEqual(preserved(observed),preserved(old)),'connector_configuration_changed');
  }
  const fresh = await read();
  check(isDeepStrictEqual(fresh,old),'connector_changed_before_switch');
  await record('origin_patch_requested');
  assertTarget(await writer.patch(password));
  password = undefined;
  const changed = await read();
  assertTarget(changed);
  check(changed.restarted_on === old.restarted_on,'restart_changed_after_patch');
  await record('pool_restart_requested');
  const restarted = await writer.restart();
  assertTarget(restarted);
  const final = await read();
  assertTarget(final);
  check(typeof final.restarted_on === 'string' && final.restarted_on === restarted.restarted_on &&
    Date.parse(final.restarted_on) > Date.parse(old.restarted_on),'pool_restart_unverified');
  return final.restarted_on;
}
async function run(env,phase) {
  const approved = await credentialGate();
  const {op,controlSha,runId,roleId,baselineRestart} = approved;
  const preparing = op === 'prepare-managed-connection';
  check(preparing ? phase === 'prepare' : ['qualify','switch'].includes(phase), 'phase_invalid');
  check(env.SECRET_DESTINATION_PRESENT === 'true','github_secret_destination_missing');
  const managedAdmin = await readManagedRole({token:env.PLANETSCALE_API_TOKEN,roleId:preparing ? undefined : roleId});
  const {api,drive} = await readIsolatedServingBoundary({env,restartAt:baselineRestart});
  const verifier = await verifyIsolatedVerifier({raw:env.LYTHAUS_NEW_CORE_VERIFIER_DATABASE_URL});
  await matchCa(api,verifier.issuers);
  const writeCapability = await checkTokenPermission(env.CLOUDFLARE_API_TOKEN);
  const receipt = {schema:'isolated-credential-v1',operation:op,runId,controlSha,baselineRestart,writeCapability,
    databaseId:'87dbkhprjh30',branchId:TARGET.branch,hyperdriveId:TARGET.hyperdrive,bootstrapClean:true};
  let artifact = 'isolated-preparation-' + runId;
  if (!preparing) {
    const raw = env.LYTHAUS_NEW_CORE_ADMIN_DATABASE_URL;
    const qualified = await verifyManagedAdminCandidate({raw,managedAdmin,privateCredentialConfirmed:true});
    await matchCa(api,qualified.issuers);
    if (phase === 'qualify') {
      console.log(JSON.stringify({directLoginVerified:true,effectivePrivilegesVerified:true,bootstrapClean:true,
        runId,controlSha,roleId,hyperdriveId:TARGET.hyperdrive,baselineRestart}));
      return;
    }
    await credentialGate();
    const writer = isolatedConnectorWriter({token:env.CLOUDFLARE_API_TOKEN,managedAdmin});
    const record = async phase => {
      const intent = JSON.stringify({phase,runId,controlSha,roleId,baselineRestart,hyperdriveId:TARGET.hyperdrive});
      await appendFile(env.GITHUB_STEP_SUMMARY,'\n`' + intent + '`\n');
      console.log(intent);
    };
    const restartAt = await switchConnector({approved,old:drive,managedAdmin,writer,
      password:decodeURIComponent(new URL(raw).password),read:() => api.request(DRIVE),record});
    Object.assign(receipt,{roleId,prepareRun:approved.prior,restartAt});
    artifact = switchArtifact(runId,roleId,restartAt);
  }
  await writeFile(join(env.RUNNER_TEMP,'isolated-credential.json'),JSON.stringify(receipt) + '\n',{flag:'wx',mode:0o600});
  await appendFile(env.GITHUB_OUTPUT,'artifact=' + artifact + '\n');
  console.log(JSON.stringify(receipt));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { await run(process.env,process.argv[2]); }
  catch (error) { console.error(/^isolated_credential_[a-z_]+$/.test(error?.message) ? error.message : 'isolated_credential_operation_unverified'); process.exitCode=1; }
}
