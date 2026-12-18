import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import pg from 'pg';
import { githubRead } from './planetscale-native-restore-evidence.mjs';
import { assertOwnerMainDispatch,verifyProductionReviewGate } from './lythaus-new-core-secret-preflight.mjs';
import { TARGET } from './lythaus-new-core-isolation-review.mjs';
import { destination,verifyProviderPrimary } from './new-core-managed-production-roles.mjs';
import { planetScaleServiceTokenAuthorizationHeader } from '../planetscale/service-token-auth.mjs';
import { verifiedOriginIssuers } from './lythaus-new-core-admin-inputs.mjs';
import { branchQualifiedDatabaseTarget } from './planetscale-0021-target-identity.mjs';
import { canonicalReleaseSchemaContract } from './product-integrity-schema-contract.mjs';
import { checkSql,transactionSql } from './new-core-admin-ledger-sql.mjs';

const workflow='.github/workflows/new-core-admin-ledger.yml';
const admin='pscale_api_llz7lfnin3rf';
const grantor='lythaus_migrations';
export const packet=createHash('sha256').update(transactionSql).digest('hex');
function ensure(value) { if (!value) throw Error('ledger_refused'); }

export async function review(env,read=p=>githubRead(env,p),gate=verifyProductionReviewGate) {
  assertOwnerMainDispatch(env);
  const id=Number(env.GITHUB_RUN_ID),plan=env.GITHUB_JOB==='plan';
  ensure(Number.isSafeInteger(id) && id>0 && (plan || env.GITHUB_JOB==='apply')
    && env.GITHUB_WORKFLOW_REF===env.GITHUB_REPOSITORY+'/'+workflow+'@refs/heads/main'
    && env.GITHUB_WORKFLOW_SHA===env.GITHUB_SHA && env.REQUESTED_PACKET===packet);
  const comment='Approve one GRANT SELECT (version, checksum) ON system.schema_migrations TO lythaus_production_admin on lythaus-new-core/main xwkb9quljkzd at '+env.GITHUB_SHA+' run '+id+' packet '+packet;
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

export function target(raw,mode) {
  const parsed=branchQualifiedDatabaseTarget(raw);
  ensure(['before','apply','after'].includes(mode) && parsed.role===(mode==='apply'?grantor:admin)
    && parsed.branchId===TARGET.branch && parsed.originFingerprint===TARGET.origin
    && parsed.origin.port===5432 && parsed.sqlDatabaseName==='postgres' && new URL(raw).password
    && destination.databaseId==='87dbkhprjh30' && destination.branchId==='xwkb9quljkzd');
  return parsed;
}

export async function grant(client,recheck) {
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const result=await client.query(checkSql);
  ensure(result.rows.length===1 && result.rows[0].state==='READY');
  await client.query('COMMIT');
  await recheck();
  const reply=await client.query(transactionSql);
  ensure(Array.isArray(reply) && reply.at(-1)?.command==='COMMIT');
  return 'GRANT_SUBMITTED';
}

export async function recipient(client,after,expected) {
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const result=await client.query(`SELECT current_user=session_user AND current_user=$1
    AND current_database()='postgres' AND NOT pg_is_in_recovery()
    AND $2=ANY(regexp_split_to_array(current_setting('cluster_name'),'[^a-z0-9]+'))
    AND current_setting('transaction_read_only')='on' AND pg_has_role(current_user,'lythaus_production_admin','USAGE')
    AND NOT pg_has_role(current_user,'lythaus_production_admin','SET')
    AND NOT has_table_privilege(current_user,'system.schema_migrations','SELECT')
    AND NOT has_any_column_privilege(current_user,'system.schema_migrations','INSERT, UPDATE')
    AND NOT has_table_privilege(current_user,'system.schema_migrations','DELETE, TRUNCATE')
    AND NOT EXISTS (SELECT FROM pg_attribute WHERE attrelid='system.schema_migrations'::regclass
      AND attnum>0 AND NOT attisdropped AND (has_column_privilege(current_user,attrelid,attnum,'SELECT')
        IS DISTINCT FROM ($3::boolean AND attname IN ('version','checksum'))
        OR has_column_privilege(current_user,attrelid,attnum,'SELECT WITH GRANT OPTION'))) AS ok`,[admin,TARGET.branch,after]);
  ensure(result.rows[0]?.ok===true);
  if (after) {
    const rows=(await client.query('SELECT version,checksum FROM system.schema_migrations ORDER BY version')).rows;
    ensure(rows.length===22 && rows.length===expected.length && rows.every((r,i)=>
      r.version===expected[i].version && r.checksum===expected[i].checksum));
  } else {
    let denied=false;
    try { await client.query('SELECT version,checksum FROM system.schema_migrations LIMIT 0'); }
    catch (error) { denied=error.code==='42501'; }
    ensure(denied);
  }
  await client.query('ROLLBACK');
  return after?'ADMIN_LEDGER_VERIFIED':'ADMIN_LEDGER_DENIAL_VERIFIED';
}

let stage='review';
async function run(env,mode) {
  const comment=await review(env);
  if(mode==='plan' && env.GITHUB_JOB==='plan') return comment;
  ensure(env.GITHUB_JOB==='apply');
  if(mode==='review') return 'REVIEW_VERIFIED';
  stage='target';
  const raw=env.LEDGER_DATABASE_URL;
  const parsed=target(raw,mode);
  const expected=canonicalReleaseSchemaContract({committedOnly:true}).migrations;
  ensure(expected.length===22);
  const provider=()=>verifyProviderPrimary(destination,planetScaleServiceTokenAuthorizationHeader(env.PLANETSCALE_API_TOKEN),fetch);
  stage='provider';
  await provider();
  stage='connect';
  const client=new pg.Client({host:parsed.origin.host,port:5432,database:'postgres',user:parsed.username,
    password:decodeURIComponent(new URL(raw).password),ssl:{rejectUnauthorized:true,servername:parsed.origin.host},
    options:'-c search_path=pg_catalog -c row_security=off'+(mode==='apply'?'':' -c default_transaction_read_only=on'),
    statement_timeout:15000,query_timeout:20000,connectionTimeoutMillis:10000});
  let disconnected=false;
  client.on('error',()=>{disconnected=true;});
  try {
    await client.connect();
    stage='tls';
    verifiedOriginIssuers(client.connection.stream,parsed.origin.host);
    stage=mode;
    const status=mode==='apply'?await grant(client,async()=>{
      stage='final_review';
      await provider();
      await review(env);
      ensure(!disconnected);
      stage='transaction_reconcile_before_retry';
    }):await recipient(client,mode==='after',expected);
    ensure(!disconnected);
    return status;
  } finally {
    await client.end().catch(()=>{process.exitCode=1;console.error('ledger_close_failed');});
  }
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  try { console.log(await run(process.env,process.argv[2])); }
  catch(error) {
    const state=['42501','55P03','57014','40001','P0001','28P01'].includes(error?.code)?error.code:'withheld';
    console.error('Admin ledger stopped at '+stage+' SQLSTATE '+state);
    process.exitCode=1;
  }
}
