import {createHash} from 'node:crypto';
import {appendFileSync,readFileSync} from 'node:fs';
import {isDeepStrictEqual} from 'node:util';
import {pathToFileURL} from 'node:url';
import {githubRead} from './planetscale-native-restore-evidence.mjs';
import {verifyExistingGate} from './lythaus-new-core-secret-preflight.mjs';
import {withReadOnlyMigrationOwner} from './new-core-managed-production-roles.mjs';

const packetSha256='ab5029692042c25c4ba59ae75c2d2d11fab8182263cf1bbf695c4b0ce3c2f66f';
const read=path=>readFileSync(new URL('../../database/planetscale/'+path,import.meta.url),'utf8').replaceAll('\r\n','\n');
const expected={installed:11,grantable:11,already_granted:0,can_grant_usage:true,trust_usage:true,
  editorial_access:false,scoped_membership:true,receiving_logins:1,accessible_tables:0,
  callable_routines:0,accessible_sequences:0,standalone_types:0};

export async function readGetGrantForecast(client) {
  const bytes=read('proposals/new-core-runtime-news-rewards-reads.sql.proposal');
  if(createHash('sha256').update(bytes).digest('hex')!==packetSha256) throw Error('proposal_changed');
  const {rows}=await client.query(read('verification/new-core-runtime-get-grantor-forecast.sql'));
  if(rows.length!==1 || !isDeepStrictEqual(rows[0],expected)) throw Error('runtime_get_preconditions_changed');
  return {status:'RUNTIME_GET_GRANTOR_VERIFIED_READ_ONLY',packetSha256,schemaUsage:1,columnSelects:11};
}

export async function forecast(env,{gate=verifyExistingGate,readGitHub=githubRead,session=withReadOnlyMigrationOwner}={}) {
  if(env.REQUESTED_INSPECTION!=='runtime-get-grantor-forecast' || env.GITHUB_JOB!=='inspect-runtime-get-grantor'
    || env.GITHUB_WORKFLOW_SHA!==env.GITHUB_SHA
    || env.GITHUB_WORKFLOW_REF!=='AsoraKK/Lythaus/.github/workflows/lythaus-new-core-secret-preflight.yml@refs/heads/main') {
    throw Error('unexpected_dispatch');
  }
  await gate({env,requireApproval:true});
  const current=await readGitHub(env,'/git/ref/heads/main');
  if(current?.ref!=='refs/heads/main' || current.object?.sha!==env.GITHUB_SHA) throw Error('protected_main_changed');
  return session(env,readGetGrantForecast);
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  try {
    const receipt=await forecast(process.env);
    appendFileSync(process.env.GITHUB_STEP_SUMMARY,
      receipt.status+'\n\nReviewed proposal SHA-256 `'+receipt.packetSha256+'`. One schema USAGE and eleven column SELECTs remain pending.\n');
  } catch(error) {
    console.error(['proposal_changed','runtime_get_preconditions_changed','unexpected_dispatch','protected_main_changed'].includes(error?.message)
      ? error.message : 'runtime_get_forecast_unverified');
    process.exitCode=1;
  }
}
