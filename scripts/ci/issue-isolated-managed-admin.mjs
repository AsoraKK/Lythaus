import {spawnSync} from 'node:child_process';
import {fsyncSync, mkdirSync, openSync, readFileSync, realpathSync, writeFileSync} from 'node:fs';
import {url as inspectorUrl} from 'node:inspector';
import {createRequire} from 'node:module';
import {homedir} from 'node:os';
import {basename, dirname, isAbsolute, join, resolve} from 'node:path';
import {createInterface} from 'node:readline/promises';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {managedAdminPin} from './isolated-managed-admin-role.mjs';
import {branchQualifiedDatabaseTarget} from './planetscale-0021-target-identity.mjs';
import {PINS, REPOSITORY} from './lythaus-new-core-schema-install-control.mjs';
import {TARGET} from './lythaus-new-core-isolation-review.mjs';

const db = 'organizations/lythaus/databases/lythaus-new-core';
const branch = db + '/branches/main';
const roles = branch + '/roles';
const roleName = 'lythaus-isolated-admin';
const baselineIds = ['8t5mvpfzlrt2','ma8f0y0y5981'];
const secret = 'LYTHAUS_NEW_CORE_ADMIN_DATABASE_URL';
const secretPath = 'environments/production/secrets/' + secret;
const beforeSave = '2026-11-23T19:41:34Z';
const operatorId = '9sl4mz8x79b2';
const roleIdPattern = /^[a-z0-9]{12}$/;
const createBody = {name:roleName,inherited_roles:[],with_replication:false,ttl:0};
const requireIssue = (test, code) => { if (!test) throw new Error('isolated_issue_' + code); };

export function assertPrivateIssuerRuntime({env,execArgv,inspector,report}) {
  const forbidden = /^(?:CI|DEBUG|GH_DEBUG|PSCALE_DEBUG|RUNNER_DEBUG|ACTIONS_(?:STEP|RUNNER)_DEBUG|SSLKEYLOGFILE|OPENSSL_CONF|SSL_CERT_(FILE|DIR)|NODE_(?:OPTIONS|PATH|DEBUG(?:_NATIVE)?|V8_COVERAGE|EXTRA_CA_CERTS|TLS_REJECT_UNAUTHORIZED|REDIRECT_WARNINGS|REPORT_.*|DIAGNOSTIC.*|INSPECT.*))$/;
  requireIssue(Array.isArray(execArgv) && execArgv.length === 0 && !inspector
    && !report?.reportOnFatalError && !report?.reportOnSignal && !report?.reportOnUncaughtException
    && Object.entries(env).every(([key,value])=>!value || !forbidden.test(key.toUpperCase())), 'private_runtime_required');
}

function metadataMatches(result, updated = beforeSave) {
  return result?.name === secret && result.created_at === beforeSave && result.updated_at === updated;
}

function inventoryIds(list) {
  requireIssue(list?.current_page === 1 && list.total_pages === 1 && list.next_page === null && list.prev_page === null
    && list.next_page_url === null && list.prev_page_url === null && Array.isArray(list.data)
    && list.total_count === list.data.length && list.data.every(r=>roleIdPattern.test(r.id)), 'incomplete_role_list');
  return list.data.map(r=>r.id).sort();
}

function checkInventory(list, addedId) {
  const expected = addedId ? [...baselineIds,addedId].sort() : baselineIds;
  requireIssue(JSON.stringify(inventoryIds(list)) === JSON.stringify(expected)
    && list.data.every(r => (r.name === roleName) === (r.id === addedId)), 'role_inventory_changed');
}

const operatorCondition = "current_database()='postgres' AND NOT pg_is_in_recovery() AND current_setting('server_version_num')::int/10000=17"
  + " AND pg_has_role(session_user,'postgres','SET') AND EXISTS (SELECT FROM pg_roles p JOIN pg_auth_members m ON m.member=p.oid"
  + " JOIN pg_roles a ON a.oid=m.roleid WHERE p.rolname='postgres' AND p.rolcreaterole AND m.admin_option AND a.rolname='lythaus_admin'"
  + " AND a.rolcanlogin AND NOT (a.rolsuper OR a.rolinherit OR a.rolcreatedb OR a.rolcreaterole OR a.rolreplication OR a.rolbypassrls)"
  + " AND NOT EXISTS (SELECT FROM pg_auth_members WHERE member=a.oid))";

export function grantManagedAdminSql(pin) {
  requireIssue(roleIdPattern.test(pin?.id) && pin.username === 'pscale_api_' + pin.id, 'unverified_grantee');
  const name = pin.username;
  return [
    'DO $scoped_grant$ BEGIN',
    'IF NOT (' + operatorCondition + ') OR NOT EXISTS (',
    ' SELECT FROM pg_roles c WHERE c.rolname=' + "'" + name + "'",
    ' AND c.rolcanlogin AND NOT (c.rolsuper OR c.rolcreaterole OR c.rolcreatedb OR c.rolreplication OR c.rolbypassrls)',
    " AND (c.rolvaliduntil IS NULL OR c.rolvaliduntil='infinity'::timestamptz)",
    ' AND NOT EXISTS (SELECT FROM pg_auth_members WHERE member=c.oid)',
    " AND NOT EXISTS (SELECT FROM pg_shdepend WHERE refclassid='pg_authid'::regclass AND refobjid=c.oid)",
    ' AND NOT EXISTS (SELECT FROM pg_db_role_setting WHERE setrole=c.oid)',
    ' AND NOT EXISTS (SELECT FROM pg_default_acl WHERE defaclrole=c.oid)',
    " AND NOT has_database_privilege(c.oid,current_database(),'CREATE')",
    " AND NOT EXISTS (SELECT FROM pg_namespace n WHERE has_schema_privilege(c.oid,n.oid,'CREATE'))",
    ") THEN RAISE EXCEPTION 'isolated grant boundary changed'; END IF;",
    'SET LOCAL ROLE postgres;',
    'GRANT lythaus_admin TO "' + name + '" WITH INHERIT TRUE, SET FALSE, ADMIN FALSE;',
    'END $scoped_grant$',
  ].join('\n');
}

function privateUrl(created, pin) {
  requireIssue(created.base_username === pin.username && created.username === pin.username + '.' + TARGET.branch
    && created.database_name === 'postgres' && created.access_host_url === 'aws-eu-central-1-2.pg.psdb.cloud'
    && typeof created.password === 'string' && created.password.length > 0, 'creation_response_invalid');
  const url = new URL('postgresql://' + created.access_host_url + ':5432/postgres?sslmode=verify-full');
  url.username = created.username;
  url.password = encodeURIComponent(created.password);
  const parsed = branchQualifiedDatabaseTarget(url.href);
  requireIssue(parsed.branchId === TARGET.branch && parsed.role === pin.username && parsed.sqlDatabaseName === 'postgres'
    && parsed.originFingerprint === TARGET.origin, 'credential_target_invalid');
  return url.href;
}

async function targetAndOperator(io) {
  const [user,database,main,github] = await Promise.all([io.psGet('user'), io.psGet(db), io.psGet(branch), io.githubUser()]);
  requireIssue(user?.id === operatorId && github?.id === PINS.ownerId && github.login === REPOSITORY.split('/')[0], 'operator_changed');
  requireIssue(database?.id === '87dbkhprjh30' && database.name === 'lythaus-new-core'
    && main?.id === TARGET.branch && main.name === 'main', 'branch_changed');
}

export async function issueManagedAdmin(input, io) {
  const {runId, controlSha, baselineRestart} = input;
  await io.checkCheckout(controlSha);
  const verifyApproval = async () => {
    const prep = await io.preparation({runId,controlSha,baselineRestart,get:io.githubGet});
    requireIssue(prep.operation === 'prepare-managed-connection' && prep.runId === runId
      && prep.controlSha === controlSha && prep.baselineRestart === baselineRestart, 'approval_mismatch');
  };
  await verifyApproval();
  await targetAndOperator(io);
  const baseline = await io.githubGet(secretPath);
  requireIssue(metadataMatches(baseline), 'secret_baseline_changed');
  await io.checkDelivery();
  const result = await io.sql('SELECT (' + operatorCondition + ') AS allowed');
  requireIssue(result?.status === 'ok' && result.database === 'lythaus-new-core' && result.branch === 'main'
    && result.kind === 'postgresql' && result.role === 'admin' && result.row_count === 1
    && result.rows?.[0]?.allowed === true, 'sql_operator_unverified');
  checkInventory(await io.psGet(roles));

  const mark = io.begin({runId,controlSha,baselineRestart});
  mark('issue_intent');
  const created = await io.issue(roles, createBody);
  requireIssue(roleIdPattern.test(created?.id) && !baselineIds.includes(created.id) && created.name === roleName, 'issue_ack_unknown');
  const id = created.id;
  mark('issued',{id});

  async function sameRole() {
    checkInventory(await io.psGet(roles), id);
    return managedAdminPin(await io.psGet(roles + '/' + id),id);
  }
  const pin = await io.untilReady(sameRole);
  const raw = privateUrl(created,pin);
  delete created.password;
  async function beforeWrite() {
    await verifyApproval();
    await targetAndOperator(io);
    requireIssue(metadataMatches(await io.githubGet(secretPath)), 'secret_baseline_changed');
    return true;
  }
  await io.untilReady(beforeWrite);
  mark('grant_intent',{id});
  try {
    const grant = await io.sql(grantManagedAdminSql(pin));
    requireIssue(grant?.status === 'ok', 'grant_ack_unknown');
    mark('grant_ack',{id});
  } catch {
    // A lost SQL acknowledgement can only be resolved by qualifying the actual grant.
    mark('grant_ack_unknown',{id});
  }
  const qualification = await io.untilReady(async () => {
    const managedAdmin = await sameRole();
    const {report} = await io.qualify({raw,managedAdmin,privateCredentialConfirmed:true});
    requireIssue(report.verified === true && report.receiptFingerprintsMatch === true
      && report.syntheticMembershipRead === 'no_match' && report.moderationRead === true, 'qualification_failed');
    return true;
  });
  requireIssue(qualification === true, 'qualification_failed');
  mark('qualified',{id});
  for (;;) {
    await io.untilReady(beforeWrite);
    mark('save_intent',{id});
    try { await io.save(raw); break; }
    catch (error) {
      if (error?.code === 'definite_provider_refusal') {
        mark('save_refused',{id});
        throw new Error('isolated_issue_delivery_refused');
      }
      mark('save_ack_unknown',{id});
      const current = await io.untilReady(()=>io.githubGet(secretPath));
      if (metadataMatches(current,current?.updated_at) && Date.parse(current.updated_at) > Date.parse(beforeSave)) {
        mark('save_metadata_changed_unconfirmed',{id,updatedAt:current.updated_at});
        throw new Error('isolated_issue_confirm_protected_delivery');
      }
      requireIssue(metadataMatches(current) && await io.retryDelivery(), 'reconcile_private_delivery');
    }
  }
  mark('save_ack',{id});
  const saved = await io.untilReady(async () => {
    const row = await io.githubGet(secretPath);
    requireIssue(metadataMatches(row, row?.updated_at) && Date.parse(row.updated_at) > Date.parse(beforeSave), 'secret_save_unverified');
    return row.updated_at;
  });
  mark('saved',{id,updatedAt:saved});
  return {roleId:id,updatedAt:saved,qualified:true};
}

export function classifyPrivateCommandFailure(stderr) {
  const status = /\bHTTP(?:\/[0-9.]+)?\s+(4\d{2})\b/i.exec(String(stderr))?.[1];
  return status && !['408','429'].includes(status) ? 'definite_provider_refusal' : 'private_command_failed';
}

function privateCommand(command, args, input) {
  const env = {};
  for (const key of ['PATH','SystemRoot','USERPROFILE','HOME','LOCALAPPDATA','APPDATA','TMPDIR','TEMP','TMP','XDG_CONFIG_HOME']) {
    if (process.env[key]) env[key] = process.env[key];
  }
  const proc = spawnSync(command, args, {input, env, windowsHide:true, shell:false, timeout:60000,
    maxBuffer:2*1024*1024, stdio:['pipe','pipe','pipe']});
  if (proc.status !== 0 || proc.error) {
    const error = new Error('isolated_issue_private_command_failed');
    error.code = classifyPrivateCommandFailure(proc.stderr);
    throw error;
  }
  return proc.stdout;
}

const repoApi = 'repos/' + REPOSITORY + '/';
const ghApi = path => JSON.parse(privateCommand('gh',['api','--hostname','github.com','--method','GET',path]));
const repoGet = path => ghApi(repoApi + path);
const secretArgs = ['secret','set',secret,'--repo','github.com/' + REPOSITORY,'--env','production'];
const roleJournal = join(homedir(),'.lythaus','isolated-admin-credentials',TARGET.branch + '-' + roleName + '.jsonl');

export function hasOwnerDeliveryCapability(headers, repository) {
  const scope = /^x-oauth-scopes:\s*([^\r\n]*)$/im.exec(headers)?.[1];
  return scope?.split(',').some(s=>s.trim() === 'repo') === true
    && repository?.id === 1010752912 && repository.full_name === REPOSITORY && repository.permissions?.admin === true;
}

function beginJournal(intent) {
  mkdirSync(dirname(roleJournal), {recursive:true,mode:0o700});
  const fd = openSync(roleJournal,'wx',0o600);
  function append(event, extra = {}) {
    writeFileSync(fd,JSON.stringify({event,at:new Date().toISOString(),...extra}) + '\n');
    fsyncSync(fd);
  }
  append('reserved',intent);
  return append;
}

function checkCheckout(sha) {
  const checkout = realpathSync(process.cwd());
  const source = join(checkout,'worker-source');
  requireIssue(/^[a-f0-9]{40}$/.test(sha) && checkout === realpathSync(resolve(dirname(fileURLToPath(import.meta.url)),'../..'))
    && realpathSync(source) === source, 'wrong_checkout');
  const git = (...args) => privateCommand('git',['--no-replace-objects',...args]).toString().trim();
  requireIssue(git('rev-parse','HEAD') === sha && !git('status','--porcelain','--untracked-files=all','--',
    '.github/workflows','scripts/ci','scripts/planetscale','package.json','package-lock.json')
    && git('-C','worker-source','rev-parse','HEAD') === '276b43265584ec0dc158e67cbdb13cb58ece75db'
    && !git('-C','worker-source','status','--porcelain','--untracked-files=no')
    && !git('-C','worker-source','ls-files','--others','--directory'), 'checkout_unverified');
  const lockedPg = join(checkout,'node_modules','pg','package.json');
  for (const entry of [fileURLToPath(import.meta.url),join(source,'scripts','ci','lythaus-new-core-clean-install.mjs')]) {
    requireIssue(realpathSync(createRequire(entry).resolve('pg/package.json')) === lockedPg,'unverified_pg_dependency');
  }
}

function operatorIO(pscale, prompt, preparation, qualify) {
  function api(method, endpoint, input) {
    const args = ['api',endpoint,'--method',method,'--api-url','https://api.planetscale.com','--no-color'];
    if (input) args.push('--input=-');
    return JSON.parse(privateCommand(pscale,args,input && JSON.stringify(input)));
  }
  return {
    preparation, qualify, checkCheckout, begin:beginJournal,
    psGet:endpoint=>api('GET',endpoint), issue:(endpoint,body)=>api('POST',endpoint,body),
    githubGet:repoGet, githubUser:()=>ghApi('user'),
    checkDelivery:()=>{
      const headers = privateCommand('gh',['api','--hostname','github.com','--method','GET','--include','user','--jq','.id'])
        .toString().split(/\r?\n\r?\n/,1)[0];
      requireIssue(hasOwnerDeliveryCapability(headers,ghApi('repos/' + REPOSITORY)), 'github_delivery_permission_unverified');
      privateCommand('gh',[...secretArgs,'--no-store'],'synthetic local delivery check');
    },
    sql:query=>JSON.parse(privateCommand(pscale,['sql','lythaus-new-core','main','--org','lythaus','--dbname','postgres',
      '--role','admin','--format','json','--api-url','https://api.planetscale.com','--query',query])),
    save:raw=>{ privateCommand('gh',secretArgs,Buffer.from(raw)); },
    retryDelivery:async()=>await prompt.question('Delivery acknowledgement missing and baseline metadata is unchanged. Type SAME to retry the held credential: ') === 'SAME',
    untilReady:async read => {
      for (;;) {
        try { return await read(); }
        catch {
          if (await prompt.question('Readback incomplete. Type READ to repeat read-only checks with the same held credential, or STOP: ') !== 'READ') {
            throw new Error('isolated_issue_reconciliation_required');
          }
        }
      }
    },
  };
}

async function reconcile(io) {
  await targetAndOperator(io);
  const events = readFileSync(roleJournal,'utf8').trim().split('\n').filter(Boolean).map(line=>JSON.parse(line));
  const last = events.at(-1);
  const known = events.find(event=>event.event === 'issued')?.id;
  const list = await io.psGet(roles);
  inventoryIds(list);
  const matches = list.data.filter(r=>r.name === roleName);
  requireIssue(matches.length <= 1 && (!known || known === matches[0]?.id), 'candidate_ambiguous');
  const roleId = matches[0]?.id;
  checkInventory(list,roleId);
  if (roleId) managedAdminPin(await io.psGet(roles + '/' + roleId),roleId);
  const destination = await io.githubGet(secretPath);
  requireIssue(destination?.name === secret && destination.created_at === beforeSave, 'secret_target_changed');
  const eventsAllowed = ['reserved','issue_intent','issued','grant_intent','grant_ack','grant_ack_unknown','qualified',
    'save_intent','save_ack','save_ack_unknown','save_refused','save_metadata_changed_unconfirmed','saved'];
  requireIssue(!last || eventsAllowed.includes(last.event), 'invalid_journal');
  requireIssue(Number.isFinite(Date.parse(destination.updated_at)), 'secret_timestamp_invalid');
  return {lastEvent:last?.event ?? 'empty_reservation',roleId:roleId ?? null,updatedAt:destination.updated_at};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let prompt;
  try {
    const [mode, pscale, runId, controlSha, baselineRestart] = process.argv.slice(2);
    assertPrivateIssuerRuntime({env:process.env,execArgv:process.execArgv,inspector:inspectorUrl(),report:process.report});
    requireIssue(process.stdin.isTTY && process.stdout.isTTY && pscale && isAbsolute(pscale)
      && ['pscale','pscale.exe'].includes(basename(pscale).toLowerCase())
      && ((mode === 'issue' && process.argv.length === 7) || (mode === 'reconcile' && process.argv.length === 4)), 'private_terminal_required');
    prompt = createInterface({input:process.stdin,output:process.stdout});
    const {verifyCredentialPreparation} = await import('./isolated-credential-gate.mjs');
    const {verifyManagedAdminCandidate} = await import('./lythaus-new-core-admin-inputs.mjs');
    await import('pg');
    const io = operatorIO(pscale,prompt,verifyCredentialPreparation,verifyManagedAdminCandidate);
    console.log(JSON.stringify(mode === 'issue' ? await issueManagedAdmin({runId,controlSha,baselineRestart},io) : await reconcile(io)));
  } catch (error) {
    console.error(/^isolated_issue_[a-z_]+$/.test(error?.message) ? error.message : 'isolated_issue_reconciliation_required');
    process.exitCode = 1;
  } finally { prompt?.close(); }
}
