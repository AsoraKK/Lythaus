import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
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

export function verifyLookupPolicy(token, listing) {
  requireValue(token?.id === tokenId && token.type === 'ServiceToken', 'wrong_token');
  requireValue(Array.isArray(token.service_token_accesses) && Array.isArray(token.service_token_grants)
    && Array.isArray(token.bulk_database_accesses), 'incomplete_token');
  requireValue(token.bulk_database_accesses.length === 0
    && token.oauth_accesses_by_resource == null, 'additional_grant_model');
  requireValue(listing?.type === 'list' && listing.current_page === 1 && listing.next_page === null
    && Array.isArray(listing.data) && (!Object.hasOwn(listing,'total_count') || listing.total_count === listing.data.length),
  'incomplete_grant_page');
  const hasDatabaseId = row => row?.resource_id === databaseId && row.resource_type?.toLowerCase() === 'database';
  const inScope = row => hasDatabaseId(row) && row.resource?.id === databaseId
    && row.resource.name === database && row.resource.deleted_at === null;
  const checkAccesses = accesses => requireValue(accesses.length === lookups.length
    && lookups.every(name => accesses.includes(name)), 'lookup_grants_missing_or_extra');
  const direct = token.service_token_accesses;
  requireValue(direct.every(inScope),'unexpected_scope');
  if (direct.length) checkAccesses(direct.map(row => row.access));
  const groupedInScope = row => hasDatabaseId(row)
    && (Object.hasOwn(row,'resource') ? inScope(row) : direct.length > 0);
  for (const grouped of [token.service_token_grants, listing.data]) {
    if (!grouped.length) continue;
    requireValue(grouped.every(row => groupedInScope(row) && Array.isArray(row.accesses)), 'unexpected_group_scope');
    checkAccesses(grouped.flatMap(row => row.accesses.map(a => typeof a === 'string' ? a : a?.access)));
  }
  requireValue(direct.length > 0 || listing.data.length > 0, 'lookup_grants_missing');
}

function reader(pair) {
  const authorization = planetScaleServiceTokenAuthorizationHeader(pair);
  return async path => {
    const response = await fetch('https://api.planetscale.com/v1' + path, {method:'GET', redirect:'error',
      cache:'no-store', headers:{authorization, accept:'application/json'}, signal:AbortSignal.timeout(15000)});
    requireValue(response.ok, 'metadata_http_' + response.status);
    return response.json();
  };
}

export async function inspectTokenPolicy(readPolicy, windowEnd) {
  const token = await readPolicy(org + '/service-tokens/' + tokenId);
  const listing = await readPolicy(org + '/service-tokens/' + tokenId + '/grants?page=1&per_page=100');
  verifyLookupPolicy(token, listing);
  requireValue(Date.parse(token.expires_at) > Date.parse(windowEnd), 'token_lifetime');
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
    + ', run ' + env.GITHUB_RUN_ID + ' attempt 1, main ' + env.CONTROL_SHA + ', through ' + env.WINDOW_END + '.';
}

export async function checkReview(env, get, mode, now = Date.now()) {
  const comment = approvalFor(env);
  requireValue(['plan','policy','inspect'].includes(mode), 'mode');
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
    else if (mode === 'policy') {
      await inspectTokenPolicy(reader(env.PLANETSCALE_API_TOKEN),env.WINDOW_END);
      appendFileSync(env.GITHUB_STEP_SUMMARY,'Verified database-scoped grants for '+tokenId+': '+lookups.join(', ')+'.\n');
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
