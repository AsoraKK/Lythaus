import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { assertContext, verifyProductionReviewGate } from './lythaus-new-core-secret-preflight.mjs';
import { githubRead } from './planetscale-native-restore-evidence.mjs';
import { withReadOnlyMigrationOwner } from './new-core-managed-production-roles.mjs';

const sql = readFileSync(new URL('../../database/planetscale/verification/new-core-coordinator-inventory.sql',import.meta.url),'utf8');
const conditions = {owned_sources:7, grantable_ledgers:2, audit_insert:true, view_authority:true,
  no_public_source_grants:true, private_view_defaults:true, group_absent:true, names_free:true};

export async function inspectCoordinatorCatalog(client) {
  const {rows} = await client.query(sql);
  const slots = rows[0]?.ordinary_slots;
  if (rows.length!==1 || !Number.isSafeInteger(slots) || slots<0) throw Error('invalid_inventory');
  const failed = Object.keys(conditions).filter(key=>rows[0][key]!==conditions[key]);
  return {status:failed.length?'COORDINATOR_RECONCILIATION_REQUIRED':'COORDINATOR_CATALOG_CHECKED_READ_ONLY',
    ordinarySlots:slots,failed};
}

export async function inventory(env,mode,{review=verifyProductionReviewGate,read=githubRead,
  session=withReadOnlyMigrationOwner}={}) {
  assertContext(env);
  if (!['gate','inspect'].includes(mode) || env.GITHUB_JOB!=='inspect-coordinator-owner'
    || env.REQUESTED_INSPECTION!=='coordinator-owner-inventory' || env.GITHUB_WORKFLOW_SHA!==env.GITHUB_SHA
    || env.GITHUB_WORKFLOW_REF!=='AsoraKK/Lythaus/.github/workflows/lythaus-new-core-secret-preflight.yml@refs/heads/main') {
    throw Error('wrong_dispatch');
  }
  const gate=async()=>{
    await review({env,requireApproval:true,environmentId:18972418184});
    const head=await read(env,'/git/ref/heads/main');
    if (head?.ref!=='refs/heads/main' || head.object?.sha!==env.GITHUB_SHA) throw Error('main_changed');
  };
  await gate();
  if (mode==='gate') return;
  // Actions resolves this to a boolean. A false result cannot prove the name
  // is free or that the private operator is able to save a credential.
  if (!['false','true'].includes(env.COORDINATOR_SECRET_VISIBLE)) throw Error('visibility_unverified');
  const coordinatorSecretVisible=env.COORDINATOR_SECRET_VISIBLE==='true';
  const result=await session(env,inspectCoordinatorCatalog);
  await gate();
  const failed=coordinatorSecretVisible?[...result.failed,'existing_coordinator_secret']:result.failed;
  return {...result,coordinatorSecretVisible,failed,
    status:failed.length?'COORDINATOR_RECONCILIATION_REQUIRED':result.status};
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  try {
    const receipt=await inventory(process.env,process.argv[2]);
    if (receipt) {
      appendFileSync(process.env.GITHUB_STEP_SUMMARY,'~~~json\n'+JSON.stringify(receipt)+'\n~~~\n');
      if (receipt.failed.length) process.exitCode=1;
    }
  } catch {
    console.error('coordinator_catalog_unverified');
    process.exitCode=1;
  }
}
