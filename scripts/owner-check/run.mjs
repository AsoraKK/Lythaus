import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import pg from 'pg';
import { githubRead } from '../ci/planetscale-native-restore-evidence.mjs';
import { assertOwnerMainDispatch,verifyProductionReviewGate } from '../ci/lythaus-new-core-secret-preflight.mjs';
import { destination,verifyProviderPrimary } from '../ci/new-core-managed-production-roles.mjs';
import { planetScaleServiceTokenAuthorizationHeader } from '../planetscale/service-token-auth.mjs';
import { verifiedOriginIssuers } from '../ci/lythaus-new-core-admin-inputs.mjs';
import { canonicalReleaseSchemaContract } from '../ci/product-integrity-schema-contract.mjs';
import { target, recipient } from '../ci/new-core-admin-ledger.mjs';
import { client, deploy, hash, requireCheck, Refusal } from './provider.mjs';

const workflow='.github/workflows/new-core-private-admin.yml';
const ensure = value=>requireCheck(value,'approval_or_source');

export async function review(env,read=p=>githubRead(env,p),gate=verifyProductionReviewGate) {
  assertOwnerMainDispatch(env);
  const id=Number(env.GITHUB_RUN_ID),plan=env.GITHUB_JOB==='plan';
  ensure(Number.isSafeInteger(id) && id>0 && (plan || env.GITHUB_JOB==='apply')
    && env.GITHUB_WORKFLOW_REF===env.GITHUB_REPOSITORY+'/'+workflow+'@refs/heads/main'
    && env.GITHUB_WORKFLOW_SHA===env.GITHUB_SHA && /^[a-f0-9]{64}$/.test(env.MODULE_SHA)
    && (plan || env.MODULE_SHA===env.REVIEWED_MODULE_SHA));
  const comment='Approve isolated read-only Admin and Privacy stage and activation at '+env.GITHUB_SHA+' run '+id+' build '+env.MODULE_SHA;
  const [ref,run,approval]=await Promise.all([read('/git/ref/heads/main'),read('/actions/runs/'+id),
    gate({env,environmentId:18972418184,requireApproval:!plan,approvalComment:comment})]);
  const age=Date.now()-Date.parse(run.created_at);
  ensure(ref.ref==='refs/heads/main' && ref.object.sha===env.GITHUB_SHA && run.id===id
    && run.head_sha===env.GITHUB_SHA && run.head_branch==='main' && run.path===workflow
    && run.event==='workflow_dispatch' && run.repository.id===1010752912
    && run.actor.id===211295889 && run.triggering_actor.id===211295889 && run.run_attempt===1
    && run.status==='in_progress' && age>=0 && age<1740000
    && approval.existing_owner_review_gate_verified && (plan || approval.owner_approval_recorded));
  return comment;
}

let stage = 'review';
export async function database(raw) {
  stage = 'admin_target';
  const parsed = target(raw,'after');
  const expected = canonicalReleaseSchemaContract({committedOnly:true}).migrations;
  const {SUBJECT_DIAGNOSTIC_SQL} = await import('../../apps/lythaus-admin-api/src/solo-recovery/subject-diagnostic.ts');
  const {casesSql} = await import('../../apps/lythaus-admin-api/src/owner-cases.ts');
  const db = new pg.Client({host:parsed.origin.host,port:5432,database:'postgres',user:parsed.username,
    password:decodeURIComponent(new URL(raw).password),ssl:{rejectUnauthorized:true,servername:parsed.origin.host},
    options:'-c search_path=pg_catalog -c row_security=off -c default_transaction_read_only=on',
    statement_timeout:5000,query_timeout:10000,connectionTimeoutMillis:10000});
  let disconnected=false;
  db.on('error',()=>{disconnected=true;});
  try {
    stage = 'admin_tls';
    await db.connect();
    verifiedOriginIssuers(db.connection.stream,parsed.origin.host);
    stage = 'admin_ledger';
    await recipient(db,true,expected);
    stage = 'closed_administrator';
    await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const members = await db.query(SUBJECT_DIAGNOSTIC_SQL);
    const row = members.rows[0];
    requireCheck(members.rowCount===1 && row.role==='administrator' && row.active===true && row.revoked===false
      && row.principal_status==='locked' && row.principal_deleted===false && row.bootstrap_principal===true
      && /^[a-f0-9]{64}$/.test(row.binding_checksum),'administrator_state');
    stage = 'moderation_cases';
    await db.query(casesSql);
    await db.query('ROLLBACK');
  } finally { await db.end(); }
  requireCheck(!disconnected,'admin_disconnect');
  return 'ADMIN_PRIMARY_LEDGER_MEMBERSHIP_CASES_VERIFIED_READ_ONLY';
}

async function run(env,mode) {
  const comment = await review(env);
  if (env.GITHUB_JOB==='plan' && mode==='plan') return comment;
  ensure(env.GITHUB_JOB==='apply');
  const bytes = await readFile('node_modules/.owner-check-'+env.MODULE_SHA+'.js');
  requireCheck(hash(bytes)===env.MODULE_SHA,'bundle');
  if (mode==='review') return 'REVIEW_AND_BUILD_VERIFIED';
  const primary = async()=>{
    stage = 'provider_primary';
    await verifyProviderPrimary(destination,planetScaleServiceTokenAuthorizationHeader(env.PLANETSCALE_API_TOKEN),fetch);
  };
  await primary();
  if (mode==='database') return database(env.ADMIN_DATABASE_URL);
  ensure(mode==='deploy');
  stage = 'isolation';
  return deploy(client(env.CLOUDFLARE_API_TOKEN),{
    sha:env.GITHUB_SHA,runId:env.GITHUB_RUN_ID,owner:env.LYTHAUS_NEW_CORE_OWNER_EMAIL,bytes,
  },async()=>{
    await primary();
    stage = 'final_review';
    await review(env);
    stage = 'isolation';
  });
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  try { console.log(await run(process.env,process.argv[2])); }
  catch (error) {
    const state = /^[0-9A-Z]{5}$/.test(error?.code) ? ' SQLSTATE '+error.code : '';
    console.error('Private Admin stopped at '+(error instanceof Refusal ? error.message : stage)+state);
    process.exitCode=1;
  }
}
