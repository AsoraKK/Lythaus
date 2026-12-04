import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { planetScaleServiceTokenAuthorizationHeader } from '../planetscale/service-token-auth.mjs';
import { TARGET } from './lythaus-new-core-isolation-review.mjs';
import { verifiedOriginIssuers } from './lythaus-new-core-admin-inputs.mjs';
import { assertOwnerMainDispatch, verifyProductionReviewGate } from './lythaus-new-core-secret-preflight.mjs';
import { adminDatabaseConnectionConfig, branchQualifiedDatabaseTarget } from './planetscale-0021-target-identity.mjs';
import { githubRead } from './planetscale-native-restore-evidence.mjs';
import { APPLICATION_SCHEMAS } from './product-integrity-schema-contract.mjs';
import {
  globalInventorySql, initialAdditions, initialAdminColumns, readStagedAdminCatalog,
  verifyForecastSource, verifyPrivateCustody,
} from './new-core-initial-admin-overlay.mjs';
import { destination, reviewedPin, verifyProviderPrimary } from './new-core-managed-production-roles.mjs';

const workflow = '.github/workflows/new-core-production-admin-stage-2.yml';
const preflight = '.github/workflows/lythaus-new-core-secret-preflight.yml';
const stage1Acl = '4aa673663ea1f299cca6a1c232eab2ae6d6874feab1bb9b1ad0641ef01025ee1';
const stage1Control = '24a311b389938ed90966368d519a99cc0de3dbb8';
const grantorRun = '47213485902';
const grantorJob = '144636827559';
const owner = 'lythaus_migrations';
const approver = 211295889;
const environmentId = 18972418184;
const windowMs = 30 * 60 * 1000;
const group = initialAdminColumns.group;
const groupRows = initialAdditions({databaseGrantor:'postgres',schemaGrantor:owner,columnGrantor:owner});
const candidateSql = readFileSync(new URL('../../database/planetscale/verification/new-core-initial-admin-private-session.sql',import.meta.url),'utf8');

class StageError extends Error {}
function requireStage(condition, code) {
  if (!condition) throw new StageError(code);
}

function reviewedRun(run, id, path, sha) {
  return String(run?.id) === id && run.repository?.id === 1010752912 && run.path === path
    && run.event === 'workflow_dispatch' && run.head_branch === 'main' && run.head_sha === sha
    && run.run_attempt === 1 && run.actor?.id === approver && run.triggering_actor?.id === approver;
}

function withinWindow(createdAt, now) {
  const start = Date.parse(createdAt);
  return Number.isFinite(start) && now >= start && now < start + windowMs;
}

export async function verifyStage2Control(env, mode, {
  read = suffix => githubRead(env,suffix), verifyGate = verifyProductionReviewGate, now = Date.now,
} = {}) {
  assertOwnerMainDispatch(env);
  requireStage(['plan','apply'].includes(mode) && env.CONFIRM_STAGE_2 === 'true'
    && env.REQUESTED_STAGE_1_ACL === stage1Acl && /^[1-9][0-9]*$/.test(env.GITHUB_RUN_ID ?? '')
    && env.GITHUB_RUN_ID !== grantorRun && env.GITHUB_WORKFLOW_SHA === env.GITHUB_SHA
    && env.GITHUB_WORKFLOW_REF === env.GITHUB_REPOSITORY+'/'+workflow+'@refs/heads/main'
    && env.GITHUB_JOB === (mode === 'plan' ? 'verify-control' : 'stage-grants'), 'stage2_wrong_context');

  const comment = 'Approve Lythaus new-core Stage 2 '+env.GITHUB_SHA+' run '+env.GITHUB_RUN_ID+' after '+stage1Acl;
  const [ref,run,prior,job,approvals,gate] = await Promise.all([
    read('/git/ref/heads/main'),
    read('/actions/runs/'+env.GITHUB_RUN_ID),
    read('/actions/runs/'+grantorRun),
    read('/actions/jobs/'+grantorJob),
    read('/actions/runs/'+grantorRun+'/approvals'),
    verifyGate({env,environmentId,requireApproval:mode === 'apply',approvalComment:comment}),
  ]);
  requireStage(ref?.ref === 'refs/heads/main' && ref.object?.sha === env.GITHUB_SHA
    && reviewedRun(run,env.GITHUB_RUN_ID,workflow,env.GITHUB_SHA) && run.status === 'in_progress'
    && withinWindow(run.created_at,now()), 'stage2_source_or_window_changed');
  requireStage(reviewedRun(prior,grantorRun,preflight,stage1Control)
    && prior.status === 'completed' && prior.conclusion === 'success'
    && String(job?.id) === grantorJob && String(job.run_id) === grantorRun && job.run_attempt === 1
    && job.head_sha === stage1Control && job.status === 'completed' && job.conclusion === 'success'
    && job.name === 'Inspect initial production Admin (initial-production-admin-migration-grantor)'
    && job.steps?.some(step => step.name === 'Verify the existing migration grantor without applying privileges' && step.conclusion === 'success')
    && Array.isArray(approvals) && approvals.some(review => review.state === 'approved' && review.user?.id === approver
      && review.environments?.some(environment => environment.id === environmentId && environment.name === 'production'))
    && gate?.existing_owner_review_gate_verified === true && (mode === 'plan' || gate.owner_approval_recorded === true),
  'stage2_review_evidence_missing');
  return {comment,withinWindow:() => withinWindow(run.created_at,now())};
}

const scopeSql = `SELECT current_database()='postgres' AND NOT pg_is_in_recovery()
  AND current_setting('server_version_num')::int/10000=17
  AND current_user=session_user AND current_user=$1
  AND $2=ANY(regexp_split_to_array(current_setting('cluster_name'),'[^a-z0-9]+'))
  AND current_setting('transaction_read_only')='off'
  AND current_setting('transaction_isolation')='repeatable read'
  AND current_schemas(false)=ARRAY['pg_catalog']::name[]
  AND rolcanlogin AND rolvaliduntil='infinity'::timestamptz
  AND NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls OR rolinherit)
  AND NOT EXISTS (SELECT FROM pg_auth_members WHERE member=r.oid)
  AND NOT pg_has_role(current_user,'postgres','SET')
  AND (SELECT count(*) FROM pg_namespace WHERE nspname=ANY($3::text[]) AND nspowner=r.oid)=cardinality($3::text[])
  AND (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE c.relkind IN ('r','p') AND c.relowner=r.oid AND n.nspname||'.'||c.relname=ANY($4::text[]))=cardinality($4::text[])
  AND (SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname=current_database())='postgres'
  AS scoped FROM pg_roles r WHERE rolname=current_user`;

const graphSql = `SELECT NOT (rolcanlogin OR rolinherit OR rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls)
  AND (SELECT count(*) FROM pg_auth_members WHERE roleid=r.oid OR member=r.oid)=1
  AND EXISTS (SELECT FROM pg_auth_members WHERE roleid=r.oid AND member='postgres'::regrole
    AND admin_option AND NOT inherit_option AND NOT set_option)
  AND NOT EXISTS (SELECT FROM pg_shdepend WHERE refclassid='pg_authid'::regclass AND refobjid=r.oid AND deptype='o')
  AND NOT EXISTS (SELECT FROM pg_db_role_setting WHERE setrole=r.oid)
  AS exact FROM pg_roles r WHERE rolname=$1`;

export const enrollmentSql = `SELECT
  (SELECT count(*) FROM identity.admin_memberships)=1
  AND (SELECT count(*) FROM system.audit_events WHERE action='identity.first_admin_bootstrapped')=1
  AND (SELECT count(*) FROM system.feature_flags WHERE flag_key='identity.first_admin_bootstrap_consumed' AND enabled)=1
  AND EXISTS (SELECT FROM identity.admin_memberships m JOIN identity.users u ON u.id=m.user_id
    WHERE m.role='administrator' AND m.active AND m.revoked_at IS NULL AND octet_length(m.access_subject_hmac)=32
      AND u.status='locked' AND u.deleted_at IS NULL
      AND NOT EXISTS (SELECT FROM identity.email_credentials WHERE user_id=u.id)
      AND NOT EXISTS (SELECT FROM identity.provider_links WHERE user_id=u.id)
      AND EXISTS (SELECT FROM system.audit_events WHERE action='identity.first_admin_bootstrapped'
        AND actor_id=u.id AND target_type='admin_membership' AND target_id=u.id))
  AS preserved`;

function ident(name) {
  requireStage(/^[a-z][a-z0-9_]*$/.test(name),'stage2_invalid_identifier');
  return '"'+name+'"';
}

const grants = [
  ...initialAdminColumns.schemas.map(schema => 'GRANT USAGE ON SCHEMA '+ident(schema)+' TO '+ident(group)),
  ...Object.entries(initialAdminColumns.initialAdminOnly).flatMap(([table,permissions]) => {
    const parts = table.split('.');
    requireStage(parts.length === 2 && initialAdminColumns.schemas.includes(parts[0]),'stage2_invalid_table');
    return Object.entries(permissions).map(([privilege,columns]) => {
      requireStage(['SELECT','INSERT','UPDATE'].includes(privilege),'stage2_invalid_privilege');
      return 'GRANT '+privilege+' ('+columns.map(ident).join(', ')+') ON '+parts.map(ident).join('.')+' TO '+ident(group);
    });
  }),
];
const aclItems = rows => rows.map(row => JSON.stringify(row)).sort().join('\n');
const firstRow = async (client,sql,params) => (await client.query(sql,params)).rows[0];

async function verifyCatalog(client, proposal, stage1Fingerprint, username, after, readCatalog) {
  const candidate = await firstRow(client,candidateSql,[username,TARGET.branch,APPLICATION_SCHEMAS]);
  requireStage(candidate?.clean_login === true && candidate.no_application_authority === true,'stage2_candidate_has_authority');
  requireStage((await firstRow(client,graphSql,[group]))?.exact === true,'stage2_role_graph_changed');
  requireStage((await firstRow(client,enrollmentSql))?.preserved === true,'stage2_enrollment_invariant_changed');
  const acl = await firstRow(client,globalInventorySql,[JSON.stringify(after ? [] : groupRows.slice(1))]);
  const fingerprint = await readCatalog(client);
  const expected = after ? proposal.after : proposal.before;
  requireStage(acl?.full_sha256 === (after ? expected.globalAclSha256 : stage1Fingerprint)
    && acl.projected_sha256 === proposal.before.globalAclSha256
    && Array.isArray(acl.additions) && aclItems(acl.additions) === aclItems(after ? groupRows : groupRows.slice(0,1))
    && fingerprint.definitionSha256 === expected.definitionSha256 && fingerprint.rawGrantSha256 === expected.rawGrantSha256
    && (after || acl.forecast_sha256 === proposal.after.globalAclSha256), after ? 'stage2_after_mismatch' : 'stage2_before_mismatch');
}

export async function stageMigrationGrants(env, control, {
  fetchImpl = fetch, createClient = async config => new (await import('pg')).default.Client(config),
  verifyPeer = verifiedOriginIssuers, verifyCustody = verifyPrivateCustody, verifyForecast = verifyForecastSource,
  readCatalog = readStagedAdminCatalog,
} = {}) {
  const pin = reviewedPin(destination);
  const identity = {roleId:pin.roleId,databaseId:destination.databaseId,branchId:destination.branchId};
  const proposal = destination.initialAdminOverlayProposal;
  const auth = planetScaleServiceTokenAuthorizationHeader(env.PLANETSCALE_API_TOKEN);
  const raw = env.LYTHAUS_NEW_CORE_MIGRATION_DATABASE_URL;
  const parsed = branchQualifiedDatabaseTarget(raw);
  requireStage(Boolean(new URL(raw).password) && parsed.role === owner && parsed.branchId === TARGET.branch
    && parsed.sqlDatabaseName === 'postgres' && parsed.originFingerprint === TARGET.origin && parsed.origin.port === 5432,
  'stage2_wrong_migration_target');
  requireStage(await verifyCustody(env,destination.initialAdminPrivateDelivery,identity.roleId)
    && await verifyForecast(env,proposal,identity) && await verifyForecast(env,proposal,identity,undefined,'after'),
  'stage2_forecast_source_unverified');
  await verifyProviderPrimary(destination,auth,fetchImpl);
  requireStage(control.withinWindow(),'stage2_window_closed');

  const client = await createClient({...adminDatabaseConnectionConfig(raw),options:'-c search_path=pg_catalog -c row_security=off',
    statement_timeout:15000,query_timeout:17000,connectionTimeoutMillis:10000});
  return applyMigrationOwnedGrants(client,{identity,proposal,stage1Fingerprint:stage1Acl,control,readCatalog,
    verifyConnection:() => verifyPeer(client.connection.stream,parsed.origin.host)});
}

export async function applyMigrationOwnedGrants(client,{
  identity, proposal, stage1Fingerprint, control, readCatalog = readStagedAdminCatalog, verifyConnection,
}) {
  let connectionFailed = false;
  client.on('error',() => { connectionFailed = true; });
  let open = false;
  let commitSent = false;
  let committed = false;
  try {
    await client.connect();
    verifyConnection();
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ WRITE');
    open = true;
    await client.query("SET LOCAL lock_timeout = '3s'");
    await client.query("SET LOCAL idle_in_transaction_session_timeout = '20s'");
    requireStage((await firstRow(client,"SELECT pg_try_advisory_xact_lock(hashtext('lythaus-schema-migrations')) AS locked"))?.locked
      === true,'stage2_conflicting_operation');
    requireStage((await firstRow(client,scopeSql,[owner,TARGET.branch,initialAdminColumns.schemas,
      Object.keys(initialAdminColumns.initialAdminOnly)]))?.scoped === true,'stage2_grantor_unverified');
    const username = 'pscale_api_'+identity.roleId;
    await verifyCatalog(client,proposal,stage1Fingerprint,username,false,readCatalog);
    requireStage(control.withinWindow() && !connectionFailed,'stage2_window_or_connection_closed');
    for (const sql of grants) await client.query(sql);
    await verifyCatalog(client,proposal,stage1Fingerprint,username,true,readCatalog);
    requireStage(control.withinWindow() && !connectionFailed,'stage2_window_or_connection_closed');
    commitSent = true;
    const result = await client.query('COMMIT');
    requireStage(result.command === 'COMMIT' && !connectionFailed,'stage2_commit_outcome_unknown');
    committed = true;
    return {status:'STAGE_2_COMMITTED',...identity,rawGrantSha256:proposal.after.rawGrantSha256,
      globalAclSha256:proposal.after.globalAclSha256,candidateUnprivileged:true,enrollmentPreserved:true};
  } catch (error) {
    if (commitSent) throw new StageError('stage2_commit_outcome_unknown');
    if (open) await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    try { await client.end(); } catch {
      if (!committed && commitSent) throw new StageError('stage2_commit_outcome_unknown');
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const mode = process.argv[2];
    const control = await verifyStage2Control(process.env,mode);
    if (mode === 'plan') {
      appendFileSync(process.env.GITHUB_STEP_SUMMARY,'## Stage 2 grants only\n\nWithin 30 minutes of dispatch, use this exact production environment review comment.\n\n'+
        '    '+control.comment+'\n\nThis stages 3 schema and 38 column privileges on the credentialless group. The production Admin login remains unprivileged.\n');
    } else {
      console.log(JSON.stringify(await stageMigrationGrants(process.env,control)));
    }
  } catch (error) {
    console.error(JSON.stringify({status:'STAGE_2_STOPPED',code:error instanceof StageError ? error.message : 'stage2_check_or_transaction_failed'}));
    process.exitCode = 1;
  }
}
