import { appendFileSync } from 'node:fs';
import { X509Certificate } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { assertOwnerMainDispatch, verifyProductionReviewGate } from './lythaus-new-core-secret-preflight.mjs';
import { githubRead } from './planetscale-native-restore-evidence.mjs';
import { planetScaleServiceTokenAuthorizationHeader } from '../planetscale/service-token-auth.mjs';
import { branchQualifiedDatabaseTarget } from './planetscale-0021-target-identity.mjs';
import { TARGET } from './lythaus-new-core-isolation-review.mjs';
import { destination, readReviewedProviderLogin, reviewedPin, verifyProviderPrimary } from './new-core-managed-production-roles.mjs';
import { checkTokenPermission } from './isolated-credential-provider.mjs';
import { attachments, caId, check, CheckFailure, cloudflare, connectorInventory, expectedOrigin,
  login, name, verifyInventory, verifyReadback } from './new-core-admin-hyperdrive-inventory.mjs';

const workflow = '.github/workflows/new-core-production-admin-hyperdrive.yml';
const directRun = 47338939759;
const directJob = 145061542492;
const directSha = '2d638ac289a0521abc25aedf5c0ae671fcc4d19e';
const writer = {id:'d10ca2767946882ebaaa04790addd86e', permission:'721b2f51fba74871bd361de65aeb7e03'};
const createStep = 'Create once and independently verify the unbound connector';
const preflightOnlyStep = 'Record confirmed stop before the provider write';
const receipt = (env,text) => appendFileSync(env.GITHUB_STEP_SUMMARY,text+'\n\n');
const safeFailure = error => error instanceof CheckFailure ? error.message : 'evidence_unavailable';

export async function control(env, mode, read = path => githubRead(env,path), gate = verifyProductionReviewGate, now = Date.now) {
  assertOwnerMainDispatch(env);
  const runId = Number(env.GITHUB_RUN_ID);
  const plan = mode === 'plan';
  check((plan || mode === 'create') && env.CONFIRM_CREATE === 'true' && Number.isSafeInteger(runId) && runId > 0
    && env.GITHUB_WORKFLOW_SHA === env.GITHUB_SHA && env.GITHUB_WORKFLOW_REF === env.GITHUB_REPOSITORY+'/'+workflow+'@refs/heads/main'
    && env.GITHUB_JOB === (plan ? 'plan' : 'create'), 'dispatch_context_changed');
  const comment = 'Approve one unbound Lythaus production Admin Hyperdrive at '+env.GITHUB_SHA+' run '+runId;
  const [ref,run,prior,job,approval] = await Promise.all([
    read('/git/ref/heads/main'),read('/actions/runs/'+runId),read('/actions/runs/'+directRun),read('/actions/jobs/'+directJob),
    gate({env,environmentId:18972418184,requireApproval:!plan,approvalComment:comment}),
  ]);
  const validRun = (r,id,path,sha) => r.id === id && r.path === path && r.repository?.id === 1010752912
    && r.head_branch === 'main' && r.head_sha === sha && r.event === 'workflow_dispatch' && r.run_attempt === 1
    && r.actor?.id === 211295889 && r.triggering_actor?.id === 211295889;
  const start = Date.parse(run.created_at);
  const deadline = start + 30*60*1000;
  check(ref.ref === 'refs/heads/main' && ref.object?.sha === env.GITHUB_SHA && validRun(run,runId,workflow,env.GITHUB_SHA)
    && run.status === 'in_progress' && now() >= start && now() < deadline,'source_or_window_changed');
  check(validRun(prior,directRun,'.github/workflows/lythaus-new-core-secret-preflight.yml',directSha)
    && prior.conclusion === 'success' && job.id === directJob && job.run_id === directRun && job.run_attempt === 1
    && job.head_sha === directSha && job.name === 'Inspect initial production Admin (post-stage-3-direct-admin)'
    && job.conclusion === 'success' && job.steps?.some(s => s.name === 'Verify only the reviewed initial Admin credential and ACL receipts'
      && s.conclusion === 'success'), 'direct_receipt_changed');
  check(approval.existing_owner_review_gate_verified && (plan || approval.owner_approval_recorded),'approval_missing');
  if (plan) await checkOtherRuns(env.GITHUB_RUN_ID,read);
  return {comment,deadline};
}

async function allRuns(read, scope, wait) {
  const endpoint = scope === 'history' ? '/actions/workflows/new-core-production-admin-hyperdrive.yml/runs?'
    : '/actions/runs?status='+scope+'&';
  for (let attempt = 1; ; attempt++) {
    const rows = new Map();
    let total;
    for (let page = 1; ; page++) {
      const data = await read(endpoint+'per_page=25&page='+page);
      check(Array.isArray(data?.workflow_runs) && Number.isSafeInteger(data.total_count) && data.total_count >= 0
        && data.workflow_runs.every(r => Number.isSafeInteger(r?.id) && r.id > 0),'github_inventory_invalid '+scope);
      total ??= data.total_count;
      const countBefore = rows.size;
      for (const row of data.workflow_runs) rows.set(row.id,row);
      const consistent = total === data.total_count && rows.size === countBefore+data.workflow_runs.length;
      if (consistent && rows.size === total) return [...rows.values()];
      if (consistent && rows.size < total && data.workflow_runs.length > 0) continue;
      // GitHub queries are live. Discard the entire partial list before reading page one again.
      const mismatch = 'github_inventory_incomplete '+scope+' page='+page+' total='+data.total_count
        +' initial='+total+' received='+data.workflow_runs.length+' unique='+rows.size;
      check(attempt < 3,mismatch);
      console.info(mismatch+'; restarting list after attempt '+attempt);
      break;
    }
    await wait(attempt*5000);
  }
}

export async function checkOtherRuns(runId, read, wait = delay) {
  const history = await allRuns(read,'history',wait);
  for (const run of history.filter(r => String(r.id) !== runId)) {
    const {jobs,total_count:total} = await read('/actions/runs/'+run.id+'/jobs?filter=all&per_page=100');
    check(Array.isArray(jobs) && jobs.length === total && jobs.every(j => Array.isArray(j.steps)
      && (!j.steps.some(s => s.name === createStep && s.started_at && s.conclusion !== 'skipped')
        || j.steps.some(s => s.name === preflightOnlyStep && s.conclusion === 'success'))),
    'previous_create_attempt_reconcile_first');
  }
  const active = await Promise.all(['in_progress','queued','pending','waiting','requested']
    .map(status => allRuns(read,status,wait)));
  for (const run of active.flat()) {
    if (String(run.id) === runId || run.path === '.github/workflows/planetscale-account-audit.yml'
      || (run.id === 46168974843 && run.path === '.github/workflows/new-core-isolated-setup.yml' && run.run_attempt === 1
        && run.display_title === 'reconcile-isolated-repair admin-new-core-test.lythaus.co at aaabc72bd0633c906fcb59db6b95f315d4416dca from 45758911466')) continue;
    check(!/new-core|deploy|release|cutover|migration|hyperdrive|connector|restore|production/i.test(run.path),
      'competing_operation');
  }
}

export function connection(raw, certificate, now = Date.now()) {
  const parsed = branchQualifiedDatabaseTarget(raw);
  check(parsed.role === login && parsed.branchId === TARGET.branch && parsed.originFingerprint === TARGET.origin
    && parsed.sqlDatabaseName === 'postgres' && new URL(raw).password,'credential_target_changed');
  const pem = certificate?.certificates;
  check(certificate?.id === caId && certificate.ca === true && typeof pem === 'string'
    && pem.match(/-----BEGIN CERTIFICATE-----/g)?.length === 1,'ca_record_changed');
  const cert = new X509Certificate(pem);
  check(cert.fingerprint256.replaceAll(':','').toLowerCase() === '96bcec06264976f37460779acf28c5a7cfe8a3c0aae11a8ffcee05c0bddf08c6'
    && cert.ca && Date.parse(cert.validFrom) <= now && now < Date.parse(cert.validTo),'ca_identity_changed');
  return {host:expectedOrigin.host,port:5432,database:'postgres',user:parsed.username,
    password:decodeURIComponent(new URL(raw).password),ssl:{ca:pem,rejectUnauthorized:true,servername:expectedOrigin.host},
    options:'-c default_transaction_read_only=on -c search_path=pg_catalog', connectionTimeoutMillis:10000,
    statement_timeout:8000,query_timeout:10000,application_name:'lythaus-unbound-hyperdrive-preflight'};
}

const capacitySql = [
  "SELECT clock_timestamp() AS sampled, current_database()='postgres' AND NOT pg_is_in_recovery()",
  "AND current_user=$1 AND session_user=current_user AND current_setting('transaction_read_only')='on'",
  "AND $2=ANY(regexp_split_to_array(current_setting('cluster_name'),'[^a-z0-9]+')) AS identity,",
  "current_setting('max_connections')::int AS maximum, current_setting('superuser_reserved_connections')::int AS super_reserved,",
  "current_setting('reserved_connections')::int AS reserved, count(*)::int AS total,",
  "count(*) FILTER (WHERE usename=$3)::int AS isolated,",
  "count(*) FILTER (WHERE usename=$1 AND pid<>pg_backend_pid())::int AS production",
  "FROM pg_stat_activity WHERE datid IS NOT NULL",
].join(' ');

export function checkCapacity(row) {
  const {maximum,super_reserved,reserved,total,isolated,production} = row;
  const other = total-isolated-production;
  check(row.identity === true && [maximum,super_reserved,reserved,total,isolated,production].every(n => Number.isSafeInteger(n) && n >= 0)
    && maximum-super_reserved-reserved === 22 && other >= 1 && other <= 4 && isolated <= 10 && production <= 5 && total <= 19,
  'capacity_or_database_identity_changed');
  return {at:new Date(row.sampled).toISOString(),ordinary:22,total,isolated,production,other};
}

export async function capacity(config) {
  const {Client} = (await import('pg')).default;
  const client = new Client(config);
  let failed = false;
  client.on('error',() => { failed = true; });
  try {
    await client.connect();
    check(client.connection.stream.authorized === true,'database_tls_unverified');
    const sample = async () => checkCapacity((await client.query(capacitySql,[login,TARGET.branch,'pscale_api_1rggg2c6gwtc'])).rows[0]);
    const first = await sample();
    await delay(15010);
    const second = await sample();
    check(!failed && Date.parse(second.at)-Date.parse(first.at) >= 15000,'capacity_sampling_interrupted');
    return [first,second];
  } finally { await client.end(); }
}

export async function createOnce({api,password,before,baseline,recheck,report,onAttempt,scan=attachments}) {
  await recheck();
  report('Submitting the single approved POST. Reconcile inventory and provider audit before any further attempt.');
  let id;
  onAttempt?.();
  try {
    id = (await api.create(password)).result?.id;
    check(/^[a-f0-9]{32}$/.test(id),'invalid_acknowledgement');
  } catch {
    // A transport error can arrive after the remote commit. Never replay the POST.
    const rows = await connectorInventory(api);
    const candidates = rows.filter(row => !before.includes(row.id) && (row.name === name || row.origin?.user === login+'.'+TARGET.branch));
    for (const candidate of candidates) {
      check(/^[a-f0-9]{32}$/.test(candidate.id),'ambiguous_candidate_id');
      const detail = (await api.get('/hyperdrive/configs/'+candidate.id)).result;
      verifyReadback(candidate.id,detail,rows,before);
      report('Unacknowledged matching candidate observed by GET: '+candidate.id+'. Reconcile the provider audit.');
    }
    throw new CheckFailure('create_outcome_unconfirmed_do_not_retry');
  }
  report('Cloudflare acknowledged configuration '+id+'.');
  const readback = async () => {
    const [detail,listed] = await Promise.all([api.get('/hyperdrive/configs/'+id),connectorInventory(api)]);
    verifyReadback(id,detail.result,listed,before);
  };
  await readback();
  const after = await scan(api,id);
  check(after.hash === baseline.hash,'attachment_inventory_changed_reconcile');
  await readback();
  check((await scan(api,id)).hash === after.hash,'closing_attachment_inventory_changed');
  return {id,name,account:TARGET.account,origin:expectedOrigin,user:login+'.'+TARGET.branch,
    databaseId:destination.databaseId,branch:TARGET.branch,ca:caId,sslmode:'verify-full',cacheDisabled:true,
    originConnectionLimit:5,attachments:0,inventory:after,verifiedAt:new Date().toISOString()};
}

async function main(env,mode) {
  const gate = await control(env,mode);
  const report = text => receipt(env,text);
  if (mode === 'plan') {
    report('Review deployments → production → Comment. Paste this entire line before Approve and deploy:');
    report('~~~text\n'+gate.comment+'\n~~~');
    report('Window closes '+new Date(gate.deadline).toISOString()+'.');
    return;
  }
  let phase = 'GitHub run inventory';
  let attempted = false;
  try {
    const read = suffix => githubRead(env,suffix);
    await checkOtherRuns(env.GITHUB_RUN_ID,read);
    phase = 'provider identity and CA';
    const token = env.CLOUDFLARE_API_TOKEN;
    const api = cloudflare(token);
    const authority = async () => check(await checkTokenPermission(token,fetch,writer) === 'token_metadata','writer_policy_unverified');
    const auth = planetScaleServiceTokenAuthorizationHeader(env.PLANETSCALE_API_TOKEN);
    const pin = reviewedPin(destination);
    await Promise.all([authority(),verifyProviderPrimary(destination,auth,fetch)]);
    check(pin.roleId === 'llz7lfnin3rf' && await readReviewedProviderLogin(pin,auth,fetch) === login,'unexpected_provider_login');
    const config = connection(env.LYTHAUS_NEW_CORE_PRODUCTION_ADMIN_DATABASE_URL,(await api.get('/mtls_certificates/'+caId)).result);
    phase = 'before-image';
    const before = verifyInventory(await connectorInventory(api));
    const baseline = await attachments(api);
    phase = 'primary capacity';
    const samples = await capacity(config);
    report('Primary capacity samples: '+JSON.stringify(samples));
    phase = 'creation and readback';
    const verified = await createOnce({api,password:config.password,before,baseline,report,
      onAttempt:() => { attempted = true; },recheck:async () => {
      await Promise.all([authority(),checkOtherRuns(env.GITHUB_RUN_ID,read),control(env,mode)]);
      check(JSON.stringify(verifyInventory(await connectorInventory(api))) === JSON.stringify(before),'precreate_inventory_changed');
      check(Date.now() < gate.deadline,'window_closed');
    }});
    report('UNBOUND_CONNECTOR_VERIFIED\n\n~~~json\n'+JSON.stringify(verified,null,2)+'\n~~~');
  } catch (error) {
    if (!attempted) appendFileSync(env.GITHUB_OUTPUT,'preflight_only=true\n');
    throw new CheckFailure(phase+' / '+safeFailure(error));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.env,process.argv[2]).catch(error => {
    console.error('Hyperdrive operation stopped: '+safeFailure(error));
    process.exitCode = 1;
  });
}
