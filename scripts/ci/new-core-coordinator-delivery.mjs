import {appendFileSync,readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {planetScaleServiceTokenAuthorizationHeader} from '../planetscale/service-token-auth.mjs';
import {assertContext,verifyProductionReviewGate} from './lythaus-new-core-secret-preflight.mjs';
import {githubRead} from './planetscale-native-restore-evidence.mjs';
import {destination,readReviewedProviderLogin,verifyProviderPrimary} from './new-core-managed-production-roles.mjs';
import {branchQualifiedDatabaseTarget} from './planetscale-0021-target-identity.mjs';
import {verifiedOriginIssuers} from './lythaus-new-core-admin-inputs.mjs';
import {TARGET} from './lythaus-new-core-isolation-review.mjs';
import {capacityLogins} from './new-core-physical-capacity-budget.mjs';
import {APPLICATION_SCHEMAS} from './product-integrity-schema-contract.mjs';

// The existing pre-grant query is parameterized by login, branch ID and application schemas.
const sql=readFileSync(new URL('../../database/planetscale/verification/new-core-initial-admin-private-session.sql',import.meta.url),'utf8');
const providerName='lythaus-production-auth-acceptance';
const requireCheck=value=>{if(!value) throw Error('coordinator_delivery_unverified');};

export function deliveryReview(env) {
  assertContext(env);
  requireCheck(env.GITHUB_WORKFLOW_SHA===env.GITHUB_SHA && /^[1-9][0-9]*$/.test(env.GITHUB_RUN_ID)
    && env.GITHUB_WORKFLOW_REF==='AsoraKK/Lythaus/.github/workflows/lythaus-new-core-secret-preflight.yml@refs/heads/main');
  // Reject the isolated, human Admin and all existing service IDs before printing a review.
  capacityLogins({managedRoleId:env.COORDINATOR_ROLE_ID});
  return 'Verify unprivileged new-core coordinator '+env.COORDINATOR_ROLE_ID+' at '+env.GITHUB_SHA+' run '+env.GITHUB_RUN_ID;
}

export async function verifyDelivery(env,mode,{review=verifyProductionReviewGate,read=githubRead,
  fetchImpl=fetch,parse=branchQualifiedDatabaseTarget,verifyPeer=verifiedOriginIssuers,
  createClient=async config=>new (await import('pg')).default.Client(config)}={}) {
  const approvalComment=deliveryReview(env);
  requireCheck(['gate','inspect'].includes(mode) && env.GITHUB_JOB==='inspect-coordinator-delivery'
    && env.REQUESTED_INSPECTION==='coordinator-private-delivery');
  const gate=async()=>{
    await review({env,requireApproval:true,environmentId:18972418184,approvalComment});
    const head=await read(env,'/git/ref/heads/main');
    requireCheck(head?.ref==='refs/heads/main' && head.object?.sha===env.GITHUB_SHA);
  };
  await gate();
  if (mode==='gate') return;
  const pin={providerName,roleId:env.COORDINATOR_ROLE_ID};
  const auth=planetScaleServiceTokenAuthorizationHeader(env.PLANETSCALE_API_TOKEN);
  requireCheck(destination.databaseId==='87dbkhprjh30' && destination.branchId===TARGET.branch);
  await verifyProviderPrimary(destination,auth,fetchImpl);
  const login=await readReviewedProviderLogin(pin,auth,fetchImpl);
  const raw=env.SERVICE_DATABASE_URL, parsed=parse(raw);
  requireCheck(parsed.role===login && parsed.branchId===TARGET.branch && parsed.originFingerprint===TARGET.origin
    && parsed.origin.port===5432 && parsed.sqlDatabaseName==='postgres' && new URL(raw).password);
  const host=parsed.origin.host;
  const client=await createClient({host,port:5432,user:parsed.username,database:'postgres',
    password:decodeURIComponent(new URL(raw).password),ssl:{rejectUnauthorized:true,servername:host},
    options:'-c default_transaction_read_only=on -c search_path=pg_catalog',
    statement_timeout:15000,query_timeout:17000,connectionTimeoutMillis:10000});
  let failed=false;
  client.on('error',()=>{failed=true;});
  try {
    await client.connect();
    verifyPeer(client.connection.stream,host);
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const {rows}=await client.query(sql,[login,TARGET.branch,APPLICATION_SCHEMAS]);
    requireCheck(rows.length===1 && rows[0].primary_session===true && rows[0].clean_login===true
      && rows[0].no_application_authority===true);
    await client.query('ROLLBACK');
  } finally { await client.end(); }
  requireCheck(!failed);
  await gate();
  return {status:'COORDINATOR_DELIVERY_VERIFIED_READ_ONLY',roleId:pin.roleId,branchId:TARGET.branch,
    primary:true,verifiedTLS:true,noApplicationAuthority:true};
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  try {
    const env=process.env, mode=process.argv[2];
    if(mode==='plan') {
      requireCheck(env.GITHUB_JOB==='verify-gate');
      appendFileSync(env.GITHUB_STEP_SUMMARY,'Review production with this exact comment\n\n~~~text\n'+deliveryReview(env)+'\n~~~\n');
    } else {
      const result=await verifyDelivery(env,mode);
      if(result) appendFileSync(env.GITHUB_STEP_SUMMARY,'~~~json\n'+JSON.stringify(result)+'\n~~~\n');
    }
  } catch {
    console.error('coordinator_delivery_unverified');
    process.exitCode=1;
  }
}
