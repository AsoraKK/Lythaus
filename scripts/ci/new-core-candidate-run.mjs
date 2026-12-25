import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { compareAccess, connectionSnapshot } from './new-core-effective-access.mjs';
import { digest,measure } from '../recovery/native-integrity.mjs';
import { pathToFileURL } from 'node:url';
import pg from 'pg';
import { githubRead } from './planetscale-native-restore-evidence.mjs';
import { assertOwnerMainDispatch, verifyProductionReviewGate } from './lythaus-new-core-secret-preflight.mjs';
import { destination, verifyProviderPrimary } from './new-core-managed-production-roles.mjs';
import { planetScaleServiceTokenAuthorizationHeader } from '../planetscale/service-token-auth.mjs';
import { verifiedOriginIssuers } from './lythaus-new-core-admin-inputs.mjs';
import { account } from '../probes/new-core-private/control.mjs';
import { target } from './new-core-admin-ledger.mjs';
import { database } from '../owner-check/run.mjs';
import { requireCheck as check, Refusal } from '../owner-check/provider.mjs';
import { cloudflare, freshKeys, prepare, preflight, reconcileStaged, upload } from './new-core-candidates.mjs';

const workflow='.github/workflows/new-core-private-stage.yml';
const rehearsal=Object.freeze({
  "branch": "xwkb9quljkzd",
  "inventory": "82604bf0da5f2962618b547fad22a35d2b0abc8d01e331d239b0b18dbe6222cb",
  "tables": 102,
  "sequences": 0,
  "migrations": "a8d7f9ec00e5788065dc68d3d705ffe1fb21a8c5e6422d34deeb0d18e4ce0880",
  "schema": "51d184f07ba40120f8d51603cc0006d48235942f3bc6b3f0918fbfd2c79ebdfb",
  "acl": "3d3f4dc1a2146d4cb3d17999a2ced7a50957f8c13671522385d8a840c531dcb4",
  "counters": "f66802f668dca43fa1e7897b7028d8c8143ad89367b44dd17e52731a9700f2e5"
});

export function compareRehearsal(m) {
  const current={branch:m.branch,inventory:m.inventorySha256,tables:m.tables,sequences:m.sequences,
    migrations:m.facts.migrations,schema:m.facts.schema,acl:m.facts.acl,counters:digest(m.facts.counts)};
  return {nativeRun:50636675247,observed:m.snapshotAt,markerDigest:digest(current),
    differences:Object.keys(rehearsal).filter(key=>current[key]!==rehearsal[key]),continuousExclusionProven:false};
}

export async function authorize(env,read=path=>githubRead(env,path),gate=verifyProductionReviewGate) {
  return authorizeStage(env,read,gate,workflow);
}

export async function authorizeForwardStage(env,read=path=>githubRead(env,path),gate=verifyProductionReviewGate) {
  const operation=env.INVENTORY_ONLY==='true'?'Inspect written state':'Stage code only';
  const comment=operation+' '+env.GITHUB_RUN_ID+' '+env.GITHUB_SHA;
  await authorizeStage(env,read,gate,'.github/workflows/new-core-forward-stage.yml',comment);
  const runs=await read('/actions/workflows/ci.yml/runs?branch=main&event=push&head_sha='+env.GITHUB_SHA+'&per_page=1');
  const ci=runs.workflow_runs?.[0];
  check(ci?.head_sha===env.GITHUB_SHA && ci.path==='.github/workflows/ci.yml'
    && ci.repository?.id===1010752912 && ci.head_branch==='main' && ci.event==='push'
    && ci.status==='completed' && ci.conclusion==='success','protected_main_ci');
}

export async function authorizeAdminRelease(env,read=path=>githubRead(env,path),gate=verifyProductionReviewGate) {
  check(env.ADMIN_RELEASE==='true' && env.INVENTORY_ONLY==='false' && env.STAGE_ONLY==='false','admin_dispatch');
  await authorizeStage(env,read,gate,'.github/workflows/new-core-forward-stage.yml',
    'Deploy Admin '+env.GITHUB_RUN_ID+' '+env.GITHUB_SHA,'admin');
  const runs=await read('/actions/runs?head_sha='+env.GITHUB_SHA+'&per_page=100');
  for(const [flow,event] of [['ci','push'],['codeql','push'],['native-secret-scan','push'],
    ['dependency-review','push'],['historical-branch-reconciliation','workflow_dispatch']]) {
    const run=runs.workflow_runs.find(item=>item.path==='.github/workflows/'+flow+'.yml' && item.event===event);
    check(run?.head_sha===env.GITHUB_SHA && run.head_branch==='main' && run.repository?.id===1010752912
      && run.status==='completed' && run.conclusion==='success','admin_check_'+flow);
  }
}

async function authorizeStage(env,read,gate,workflow,approvalComment,job='stage') {
  assertOwnerMainDispatch(env);
  const id=Number(env.GITHUB_RUN_ID);
  check(env.GITHUB_JOB===job && env.GITHUB_WORKFLOW_REF===env.GITHUB_REPOSITORY+'/'+workflow+'@refs/heads/main'
    && env.GITHUB_WORKFLOW_SHA===env.GITHUB_SHA && Number.isSafeInteger(id) && id>0,'source');
  const [main,run,approval]=await Promise.all([read('/git/ref/heads/main'),read('/actions/runs/'+id),
    gate({env,environmentId:18972418184,requireApproval:true,...(approvalComment?{approvalComment}:{})})]);
  const age=Date.now()-Date.parse(run.created_at);
  check(main.ref==='refs/heads/main' && main.object.sha===env.GITHUB_SHA && run.id===id
    && run.head_sha===env.GITHUB_SHA && run.head_branch==='main' && run.path===workflow
    && run.event==='workflow_dispatch' && run.repository.id===1010752912
    && run.actor.id===211295889 && run.triggering_actor.id===211295889 && run.run_attempt===1
    && run.status==='in_progress' && age>=0 && age<1740000
    && approval.existing_owner_review_gate_verified && approval.owner_approval_recorded,'approval_or_source');
}

export const emptySql=`SELECT current_user=session_user AND current_user='lythaus_migrations'
  AND current_database()='postgres' AND NOT pg_is_in_recovery()
  AND 'xwkb9quljkzd'=ANY(regexp_split_to_array(current_setting('cluster_name'),'[^a-z0-9]+'))
  AND current_setting('transaction_read_only')='on'
  AND (SELECT count(*) FROM identity.users)=1
  AND (SELECT count(*) FROM identity.admin_memberships)=1
  AND NOT EXISTS (SELECT FROM identity.provider_links)
  AND NOT EXISTS (SELECT FROM identity.contact_emails)
  AND NOT EXISTS (SELECT FROM identity.email_credentials)
  AND NOT EXISTS (SELECT FROM identity.refresh_token_families)
  AND NOT EXISTS (SELECT FROM identity.auth_sessions)
  AND NOT EXISTS (SELECT FROM identity.email_verification_tokens)
  AND NOT EXISTS (SELECT FROM identity.password_reset_tokens)
  AND NOT EXISTS (SELECT FROM marketing.waitlist_signups)
  AND NOT EXISTS (SELECT FROM system.transactional_email_outbox)
  AND NOT EXISTS (SELECT FROM system.production_auth_acceptance_runs)
  AND NOT EXISTS (SELECT FROM system.production_auth_acceptance_events)
  AND NOT EXISTS (SELECT FROM system.outbox_events)
  AS empty_and_qualified`;

async function baseline(env) {
  const raw=env.LEDGER_DATABASE_URL;
  const parsed=target(raw,'apply');
  const db=new pg.Client({host:parsed.origin.host,port:5432,database:'postgres',user:parsed.username,
    password:decodeURIComponent(new URL(raw).password),ssl:{rejectUnauthorized:true,servername:parsed.origin.host},
    options:'-c search_path=pg_catalog -c row_security=off -c default_transaction_read_only=on',
    statement_timeout:5000,query_timeout:10000,connectionTimeoutMillis:10000});
  let disconnected=false;
  db.on('error',()=>{disconnected=true;});
  try {
    await db.connect();
    verifiedOriginIssuers(db.connection.stream,parsed.origin.host);
    await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const r=await db.query(emptySql);
    check(r.rowCount===1 && r.rows[0].empty_and_qualified===true,'credential_dependencies');
    const report=await compareAccess(db);
    console.log(JSON.stringify({primarySample:await connectionSnapshot(db),continuousExclusionProven:false}));
    const {entries,matrixSha256,rolesMissing,missing,drift,safety}=report;
    console.log(JSON.stringify({entries,matrixSha256,rolesMissing,missing,
      drift:drift.map(([role,kind,object,action,direction])=>[role,kind,digest(object),action,direction]),
      safety:safety.map(({service,kind,object,op})=>[service,kind,digest(object),op])}));
    check(!report.rolesMissing.length && !report.missing.length && !report.drift.length && !report.safety.length,
      'effective_access_drift');
    await db.query('ROLLBACK');
  } finally { await db.end(); }
  check(!disconnected,'disconnect');
}

export async function widgetRead(api) {
  const path='/accounts/'+account+'/challenges/widgets';
  const widgets=await api('turnstile_inventory',path+'?per_page=1000&filter=name%3ALythaus+Website+Waitlist');
  const matches=widgets.filter(x=>x.name==='Lythaus Website Waitlist');
  check(matches.length===1 && /^[A-Za-z0-9_-]{20,64}$/.test(matches[0].sitekey),'turnstile_identity');
  const widget=await api('turnstile_read',path+'/'+matches[0].sitekey);
  check(widget.sitekey===matches[0].sitekey,'turnstile_drift');
  return widget;
}

let stage='protected_review';
async function run(env,mode) {
  await authorize(env);
  if (mode==='review') return;
  stage='primary';
  await verifyProviderPrimary(destination,planetScaleServiceTokenAuthorizationHeader(env.PLANETSCALE_API_TOKEN),fetch);
  if (mode==='database') {
    stage='owner_ledger';
    await database(env.ADMIN_DATABASE_URL);
    stage='credential_dependencies';
    await baseline(env);
    stage='rehearsal_continuity';
    const marker=await measure(env.LEDGER_DATABASE_URL,'xwkb9quljkzd','lythaus_migrations',true);
    const probe=compareRehearsal(marker);
    console.log(JSON.stringify({...probe,currentAcl:marker.facts.acl,beforeDecisionRead:marker.facts.beforeDecisionRead}));
    check(probe.differences.length===1 && probe.differences[0]==='acl'
      && marker.facts.beforeDecisionRead===rehearsal.acl,'unreconciled_drift');
    console.log('Primary, migrations, enrolled administrator and empty key dependencies verified read-only.');
    return;
  }
  check(mode==='upload','unknown_mode');
  stage='fence';
  const api=cloudflare(env.CLOUDFLARE_API_TOKEN);
  const previous=await reconcileStaged(api);
  const access=await preflight(api,env.LYTHAUS_NEW_CORE_OWNER_EMAIL,previous,true);
  const widget=await widgetRead(api);
  stage='mailbox_providers';
  const {observeOwnerMailboxProviders,MailboxObservationError}=await import('../../apps/lythaus-auth-acceptance-coordinator/src/mailbox-provider.ts');
  const observed=await observeOwnerMailboxProviders(env.CODEX_TEST_EMAIL,env.CODEX_TEST_SECONDARY_EMAIL).catch(error=>{
    if(error instanceof MailboxObservationError
      && /^(?:unsupported_pair|same_(?:domain|provider)|(?:primary|secondary)_(?:missing|invalid|dns_(?:timeout|transport|http|redirect|json|answer)|mx_unrecognized))$/.test(error.category))
      throw new Refusal('mailbox_'+error.category);
    throw error;
  });
  const mailPins=[env.CODEX_TEST_EMAIL,env.CODEX_TEST_SECONDARY_EMAIL].map(address=>
    createHash('sha256').update('lythaus:owner-mail:v1:'+env.GITHUB_SHA+':'+address.toLowerCase()).digest('hex'));
  const proof={sha:env.GITHUB_SHA,run:env.GITHUB_RUN_ID,observed,mailPins};
  const mailboxProofDigest=createHash('sha256').update(JSON.stringify(proof)+'\n').digest('hex');
  console.log(JSON.stringify({mailboxProofDigest,observed}));
  stage='application_keys';
  const keys=await freshKeys(env,widget);
  const modules=JSON.parse(readFileSync('node_modules/.restricted-candidates.json','utf8'));
  const ownerPin=createHash('sha256').update('lythaus:owner-panel:v1:'+env.GITHUB_SHA+':'+env.LYTHAUS_NEW_CORE_OWNER_EMAIL.toLowerCase()).digest('hex');
  const items=prepare({modules,sha:env.GITHUB_SHA,runId:env.GITHUB_RUN_ID,access,sitekey:widget.sitekey,keys,ownerPin,mailboxProofDigest});
  stage='versions_only';
  await upload(api,items,async created=>{
    await authorize(env);
    const next=await preflight(api,env.LYTHAUS_NEW_CORE_OWNER_EMAIL,{...previous,...created},true);
    check(JSON.stringify(next)===JSON.stringify(access),'access_drift');
  },row=>console.log(JSON.stringify(row)));
  console.log('Four versions stored outside deployments. No activation or live rotation attested.');
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  try { await run(process.env,process.argv[2]); }
  catch (error) {
    const state=/^[0-9A-Z]{5}$/.test(error?.code)?' SQLSTATE '+error.code:'';
    console.error('Staging stopped at '+(error instanceof Refusal?error.message:stage)+state);
    process.exitCode=1;
  }
}
