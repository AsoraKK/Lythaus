import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { planetScaleServiceTokenAuthorizationHeader } from '../planetscale/service-token-auth.mjs';
import { REPOSITORY as repo } from './lythaus-new-core-schema-install-control.mjs';

const owner = repo.split('/')[0];
const workflow = '.github/workflows/new-core-real-data-recovery.yml';
const database = 'lythaus-new-core';
const databaseId = '87dbkhprjh30';
const branchId = 'xwkb9quljkzd';
const tokenId = 'rcthyk45r5cd';
const org = '/organizations/lythaus';
const base = org + '/databases/' + database;
const lookups = Object.freeze(['read_branch', 'read_backups']);
const fail = code => { throw new Error('recovery_authority_' + code); };
const requireValue = (ok, code) => { if (!ok) fail(code); };
const safeId = id => typeof id === 'string' && /^[a-z0-9]{12}$/.test(id);

function validateInventory(token, listing) {
  requireValue(token?.id === tokenId && token.type === 'ServiceToken', 'wrong_token');
  requireValue(Array.isArray(token.service_token_accesses) && Array.isArray(token.service_token_grants)
    && Array.isArray(token.bulk_database_accesses), 'incomplete_token');
  requireValue(token.bulk_database_accesses.length === 0
    && token.oauth_accesses_by_resource == null, 'additional_grant_model');
  requireValue(listing?.type === 'list' && listing.current_page === 1 && listing.next_page === null
    && Array.isArray(listing.data) && (!Object.hasOwn(listing,'total_count') || listing.total_count === listing.data.length),
  'incomplete_grant_page');
}

// The service-token API documents direct accesses. The separately authenticated
// operator verifies the complete inventory, including grouped and bulk grants.
export function protectedTokenState(token, windowEnd) {
  requireValue(token?.id === tokenId && (!Object.hasOwn(token, 'type') || token.type === 'ServiceToken')
    && Date.parse(token.expires_at) > Date.parse(windowEnd), 'protected_token_identity');
  requireValue(Array.isArray(token.service_token_accesses) && token.oauth_accesses_by_resource == null
    && (!Object.hasOwn(token, 'bulk_database_accesses') || (Array.isArray(token.bulk_database_accesses)
      && token.bulk_database_accesses.length === 0)), 'protected_access_inventory');
  const grouped = Object.hasOwn(token, 'service_token_grants') ? token.service_token_grants : [];
  requireValue(Array.isArray(grouped), 'protected_group_inventory');
  const direct = token.service_token_accesses;
  if (!direct.length) {
    requireValue(!grouped.length, 'protected_direct_scope_unconfirmed');
    return 'baseline';
  }
  verifyGrantRows(direct, [grouped]);
  return 'policy';
}

export function verifyLookupPolicy(token, listing) {
  validateInventory(token, listing);
  verifyGrantRows(token.service_token_accesses, [token.service_token_grants, listing.data]);
  requireValue(token.service_token_accesses.length > 0 || listing.data.length > 0, 'lookup_grants_missing');
}

function verifyGrantRows(direct, groups) {
  const hasDatabaseId = row => row?.resource_id === databaseId && row.resource_type?.toLowerCase() === 'database';
  const inScope = row => hasDatabaseId(row) && row.resource?.id === databaseId
    && row.resource.name === database && row.resource.deleted_at === null;
  const checkAccesses = accesses => requireValue(accesses.length === lookups.length
    && lookups.every(name => accesses.includes(name)), 'lookup_grants_missing_or_extra');
  requireValue(direct.every(inScope),'unexpected_scope');
  if (direct.length) checkAccesses(direct.map(row => row.access));
  const groupedInScope = row => hasDatabaseId(row)
    && (Object.hasOwn(row,'resource') ? inScope(row) : direct.length > 0);
  for (const grouped of groups) {
    if (!grouped.length) continue;
    requireValue(grouped.every(row => groupedInScope(row) && Array.isArray(row.accesses)), 'unexpected_group_scope');
    checkAccesses(grouped.flatMap(row => row.accesses.map(a => typeof a === 'string' ? a : a?.access)));
  }
}

export function reader(pair, request = fetch) {
  const authorization = planetScaleServiceTokenAuthorizationHeader(pair);
  return async (path, operation = 'metadata') => {
    const response = await request('https://api.planetscale.com/v1' + path, {method:'GET', redirect:'error',
      cache:'no-store', headers:{authorization, accept:'application/json'}, signal:AbortSignal.timeout(15000)});
    requireValue(response.ok, operation + '_http_' + response.status);
    return response.json();
  };
}

async function policyInventory(readPolicy, windowEnd) {
  const path = org + '/service-tokens/' + tokenId;
  const token = await readPolicy(path, 'policy_token');
  const listing = await readPolicy(path + '/grants?page=1&per_page=100', 'policy_grants');
  validateInventory(token, listing);
  requireValue(Date.parse(token.expires_at) > Date.parse(windowEnd), 'token_lifetime');
  const empty = token.service_token_accesses.length === 0 && token.service_token_grants.length === 0 && listing.data.length === 0;
  return {token, listing, empty};
}

export async function verifyZeroGrants(readPolicy, windowEnd) {
  const inventory = await policyInventory(readPolicy, windowEnd);
  requireValue(inventory.empty, 'initial_grants_present');
}

export async function inspectTokenPolicy(readPolicy, windowEnd, {samples = 1, pause = sleep} = {}) {
  for (let attempt = 1; attempt <= samples; attempt++) {
    const {token, listing, empty} = await policyInventory(readPolicy, windowEnd);
    if (!empty) return verifyLookupPolicy(token, listing);
    if (attempt < samples) await pause(5000);
  }
  fail('lookup_grants_missing');
}

export async function inspectRecoveryReader({backupId, windowEnd, lookupToken, readAsToken, now = Date.now()}) {
  requireValue(safeId(backupId) && Date.parse(windowEnd) > now
    && new Date(Date.parse(windowEnd)).toISOString() === windowEnd && Date.parse(windowEnd) <= now + 86400000, 'window_or_backup');
  requireValue(planetScaleServiceTokenAuthorizationHeader(lookupToken).split(':')[0] === tokenId, 'stored_id');
  const db = await readAsToken(base);
  const branch = await readAsToken(base + '/branches/main');
  const snapshot = await readAsToken(base + '/branches/main/backups/' + backupId);
  requireValue(db.id === databaseId && db.name === database && db.kind === 'postgresql'
    && branch.id === branchId && branch.name === 'main' && branch.kind === 'postgresql' && branch.production === true
    && branch.ready === true && branch.state === 'ready' && branch.deleted_at === null
    && typeof branch.deletion_protected === 'boolean', 'wrong_primary');
  requireValue(snapshot.id === backupId && snapshot.database_branch?.id === branchId && snapshot.database_branch.name === 'main'
    && snapshot.database_branch.deleted_at === null && snapshot.state === 'success' && snapshot.deleted_at === null
    && typeof snapshot.protected === 'boolean', 'wrong_backup');
  const begin = Date.parse(snapshot.started_at), finish = Date.parse(snapshot.completed_at), end = Date.parse(windowEnd);
  requireValue(Number.isFinite(begin) && begin <= finish && finish <= now && Number.isFinite(Date.parse(snapshot.expires_at)), 'backup_times');
  const fresh = end <= begin + 86400000 && end < Date.parse(snapshot.expires_at);
  return {operation:'LOOKUP_VERIFIED',databaseId,branchId,backupId,tokenId,
    branchProtected:branch.deletion_protected,backupProtected:snapshot.protected,freshThroughWindow:fresh,
    backupStartedAt:snapshot.started_at,backupCompletedAt:snapshot.completed_at,windowEnd,restoreAuthorized:false};
}

export function approvalFor(env) {
  requireValue(env.GITHUB_REPOSITORY === repo && env.GITHUB_REPOSITORY_ID === '1010752912'
    && env.GITHUB_ACTOR === owner && env.GITHUB_ACTOR_ID === '211295889' && env.GITHUB_TRIGGERING_ACTOR === env.GITHUB_ACTOR
    && env.GITHUB_EVENT_NAME === 'workflow_dispatch' && env.GITHUB_ACTIONS === 'true' && env.GITHUB_REF_PROTECTED === 'true'
    && env.GITHUB_REF === 'refs/heads/main' && env.GITHUB_WORKFLOW_REF === repo + '/' + workflow + '@refs/heads/main'
    && env.GITHUB_RUN_ATTEMPT === '1' && /^[1-9]\d*$/.test(env.GITHUB_RUN_ID)
    && /^[a-f0-9]{40}$/.test(env.CONTROL_SHA) && env.GITHUB_SHA === env.CONTROL_SHA && env.GITHUB_WORKFLOW_SHA === env.CONTROL_SHA
    && safeId(env.BACKUP_ID) && Number.isFinite(Date.parse(env.WINDOW_END))
    && new Date(Date.parse(env.WINDOW_END)).toISOString() === env.WINDOW_END, 'workflow_context');
  return 'I approve GET-only qualification of new-core restore token ' + tokenId + ' for backup ' + env.BACKUP_ID
    + ', run ' + env.GITHUB_RUN_ID + ' attempt 1, main ' + env.CONTROL_SHA + ', through ' + env.WINDOW_END
    + '. The operator may record both policy observations as GitHub commit comments.';
}

export function witnessPrefix(env, phase) {
  requireValue(['baseline','policy'].includes(phase), 'witness_phase');
  const digest = createHash('sha256').update(approvalFor(env)).digest('hex');
  return 'Lythaus recovery inventory v1 '+tokenId+' run '+env.GITHUB_RUN_ID+' attempt 1 '+phase+' '+digest+' ';
}

export function witnessBody(env, phase, observedAt) {
  const scope = phase === 'baseline' ? 'zero grants' : 'only read_branch and read_backups on 87dbkhprjh30';
  return witnessPrefix(env,phase) + observedAt + '\n' + scope + '; complete token detail and grant listing.';
}

export function hasFreshWitness(comments, env, phase, created, now) {
  requireValue(Array.isArray(comments) && comments.length < 100, 'incomplete_witness_page');
  const prefix = witnessPrefix(env,phase);
  const matches = comments.filter(c => c.user?.id === 211295889 && c.body?.startsWith(prefix));
  if (!matches.length) return false;
  const [c] = matches;
  const stamp = c.body.slice(prefix.length).split('\n')[0];
  const observed = Date.parse(stamp), published = Date.parse(c.created_at);
  requireValue(matches.length === 1 && c.commit_id === env.CONTROL_SHA && c.user.type === 'User'
    && c.path == null && c.created_at === c.updated_at && Number.isFinite(observed)
    && new Date(observed).toISOString() === stamp && observed >= created && observed <= now
    && now - observed <= 120000 && published >= created && published <= now
    && published >= observed - 1000 && published <= observed + 30000
    && c.body === witnessBody(env,phase,stamp), 'invalid_operator_witness');
  return true;
}

export async function verifyWitnessedPolicy({env,phase,readPolicy,get,created,clock=Date.now,pause=sleep,samples=18}) {
  const inWindow = now => now >= created && now - created <= 1800000 && now < Date.parse(env.WINDOW_END);
  for (let sample=1; sample<=samples; sample++) {
    requireValue(inWindow(clock()), 'stale_run');
    const comments = await get('/commits/' + env.CONTROL_SHA + '/comments?per_page=100');
    const witnessed = hasFreshWitness(comments,env,phase,created,clock());
    const detail = await readPolicy(org + '/service-tokens/' + tokenId, 'policy_token');
    const state = protectedTokenState(detail,env.WINDOW_END);
    requireValue(phase !== 'baseline' || state === 'baseline', 'initial_grants_present');
    if (witnessed) {
      requireValue(state === phase, 'witness_and_policy_disagree');
      requireValue(inWindow(clock()) && hasFreshWitness(comments,env,phase,created,clock()), 'stale_run');
      return;
    }
    if (sample < samples) await pause(5000);
  }
  fail('operator_witness_missing');
}

export async function checkReview(env, get, mode, now = Date.now()) {
  const comment = approvalFor(env);
  requireValue(['plan','baseline','policy','inspect'].includes(mode), 'mode');
  const main = await get('/branches/main');
  const run = await get('/actions/runs/' + env.GITHUB_RUN_ID);
  const created = Date.parse(run.created_at);
  requireValue(main.protected === true && main.commit?.sha === env.CONTROL_SHA && run.head_sha === env.CONTROL_SHA
    && String(run.id) === env.GITHUB_RUN_ID && run.repository?.id === 1010752912 && run.head_repository?.id === 1010752912
    && run.path === workflow && run.head_branch === 'main' && run.event === 'workflow_dispatch' && run.actor?.id === 211295889
    && run.run_attempt === 1 && run.status === 'in_progress' && created <= now && now - created <= 1800000
    && now < Date.parse(env.WINDOW_END) && Date.parse(env.WINDOW_END) <= now + 86400000, 'stale_run');
  if (mode !== 'plan') {
    const history = await get('/actions/runs/' + env.GITHUB_RUN_ID + '/approvals');
    const matches = history.filter(row => row.environments?.some(e => e.id === 18972418184 && e.name === 'production'));
    requireValue(matches.length === 1 && matches[0].state === 'approved' && matches[0].user?.id === 211295889
      && matches[0].comment === comment, 'environment_review');
  }
  return comment;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const env = process.env, mode = process.argv[2];
    requireValue(execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim() === env.CONTROL_SHA, 'checkout');
    const gh = async path => {
      const r = await fetch('https://api.github.com/repos/' + repo + path, {method:'GET', redirect:'error',
        headers:{authorization:'Bearer ' + env.GH_TOKEN, accept:'application/vnd.github+json'}, signal:AbortSignal.timeout(15000)});
      requireValue(r.ok,'github_' + r.status);
      return r.json();
    };
    const comment = await checkReview(env, gh, mode);
    if (mode === 'plan') appendFileSync(env.GITHUB_STEP_SUMMARY,'### Production deployment review\n\nPaste this exact line into the production review comment within 30 minutes of dispatch.\n\n`' + comment + '`\n');
    else if (mode === 'baseline' || mode === 'policy') {
      const run = await gh('/actions/runs/' + env.GITHUB_RUN_ID);
      await verifyWitnessedPolicy({env,phase:mode,readPolicy:reader(env.PLANETSCALE_API_TOKEN),get:gh,
        created:Date.parse(run.created_at)});
      appendFileSync(env.GITHUB_STEP_SUMMARY,'Verified protected token detail and operator inventory for '+mode+'.\n');
    } else {
      const result = await inspectRecoveryReader({backupId:env.BACKUP_ID,windowEnd:env.WINDOW_END,
        lookupToken:env.PLANETSCALE_RESTORE_API_TOKEN,readAsToken:reader(env.PLANETSCALE_RESTORE_API_TOKEN)});
      appendFileSync(env.GITHUB_STEP_SUMMARY,'### Recovery reader\n\n' + JSON.stringify(result) + '\n');
    }
  } catch (error) {
    console.error(/^recovery_authority_[a-z0-9_]+$/.test(error.message) ? error.message : 'recovery_authority_unverified');
    process.exitCode = 1;
  }
}
