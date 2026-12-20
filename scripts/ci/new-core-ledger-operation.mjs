import { createHash } from 'node:crypto';
import pg from 'pg';
import { githubRead } from './planetscale-native-restore-evidence.mjs';
import { assertOwnerMainDispatch,verifyProductionReviewGate } from './lythaus-new-core-secret-preflight.mjs';
import { TARGET } from './lythaus-new-core-isolation-review.mjs';
import { destination,verifyProviderPrimary } from './new-core-managed-production-roles.mjs';
import { planetScaleServiceTokenAuthorizationHeader } from '../planetscale/service-token-auth.mjs';
import { verifiedOriginIssuers } from './lythaus-new-core-admin-inputs.mjs';
import { branchQualifiedDatabaseTarget } from './planetscale-0021-target-identity.mjs';
import { canonicalReleaseSchemaContract } from './product-integrity-schema-contract.mjs';

export function ledgerOperation({workflow,login,grantee,checkSql,transactionSql,recipient,label,approvalScope}) {
  const grantor='lythaus_migrations';
  const packet=createHash('sha256').update(transactionSql).digest('hex');
  function ensure(value) { if (!value) throw Error('ledger_refused'); }
  const scope=approvalScope ?? 'GRANT SELECT (version, checksum) ON system.schema_migrations';
  const statement=(sha,id)=>'Approve one '+scope+' TO '+grantee+' on lythaus-new-core/main xwkb9quljkzd at '+sha+' run '+id+' packet '+packet;

  async function review(env,read=p=>githubRead(env,p),gate=verifyProductionReviewGate) {
    assertOwnerMainDispatch(env);
    const id=Number(env.GITHUB_RUN_ID),plan=env.GITHUB_JOB==='plan';
    ensure(Number.isSafeInteger(id) && id>0 && (plan || env.GITHUB_JOB==='apply')
      && env.GITHUB_WORKFLOW_REF===env.GITHUB_REPOSITORY+'/'+workflow+'@refs/heads/main'
      && env.GITHUB_WORKFLOW_SHA===env.GITHUB_SHA && env.REQUESTED_PACKET===packet);
    const comment=statement(env.GITHUB_SHA,id);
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

  function target(raw,mode) {
    const parsed=branchQualifiedDatabaseTarget(raw);
    ensure(['before','apply','after'].includes(mode) && parsed.role===(mode==='apply'?grantor:login)
      && parsed.branchId===TARGET.branch && parsed.originFingerprint===TARGET.origin
      && parsed.origin.port===5432 && parsed.sqlDatabaseName==='postgres' && new URL(raw).password
      && destination.databaseId==='87dbkhprjh30' && destination.branchId==='xwkb9quljkzd');
    return parsed;
  }

  async function grant(client,recheck) {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const result=await client.query(checkSql);
    if(result.rows.length!==1 || result.rows[0].state!=='READY') throw Error('owner_precheck');
    await client.query('COMMIT');
    await recheck();
    const reply=await client.query(transactionSql);
    ensure(Array.isArray(reply) && reply.at(-1)?.command==='COMMIT');
    return 'GRANT_SUBMITTED';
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

  async function main() {
    try { console.log(await run(process.env,process.argv[2])); }
    catch(error) {
      const state=['42501','55P03','57014','40001','P0001','28P01'].includes(error?.code)?error.code:'withheld';
      const reason=['identity_or_acl','inventory','views','expected_denial','ledger_mismatch','owner_precheck'].includes(error?.message)
        ? ' '+error.message : '';
      console.error(label+(approvalScope?' stopped at ':' ledger stopped at ')+stage+reason+' SQLSTATE '+state);
      process.exitCode=1;
    }
  }
  return Object.freeze({review,target,grant,packet,main,statement});
}
