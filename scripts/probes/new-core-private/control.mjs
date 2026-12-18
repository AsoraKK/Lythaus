import { createHash } from 'node:crypto';
import { githubRead } from '../../ci/planetscale-native-restore-evidence.mjs';
import { assertOwnerMainDispatch, verifyProductionReviewGate } from '../../ci/lythaus-new-core-secret-preflight.mjs';
import { checkManifest } from '../../ci/new-core-release-guard.mjs';
import { capacityLogins, poolLimits } from '../../ci/new-core-physical-capacity-budget.mjs';

export const file = '.github/workflows/new-core-private-pool-check.yml';
const manifest = checkManifest();
const w = manifest.workers;
export const account = manifest.accountId;
export const pools = {
  RUNTIME: w['lythaus-public-api-development'].DB_APP_FRESH,
  ADMIN: w['lythaus-admin-api-development'].DB_ADMIN_FRESH,
  PRIVACY: w['lythaus-admin-api-development'].DB_PRIVACY_FRESH,
  JOBS: w['lythaus-jobs-development'].DB_JOBS_FRESH,
  COORDINATOR: w['lythaus-auth-acceptance-coordinator-development'].DB_ADMIN_FRESH,
  ISOLATED: '7e39fc4a286147988ed12df7a6322616',
};

export function requireSafe(condition) {
  if (!condition) throw Error('pool_check_refused');
}

export async function authorize(env, read = p => githubRead(env,p), gate = verifyProductionReviewGate) {
  assertOwnerMainDispatch(env);
  const id = Number(env.GITHUB_RUN_ID), plan = env.GITHUB_JOB === 'plan';
  requireSafe(Number.isSafeInteger(id) && id > 0 && (plan || env.GITHUB_JOB === 'probe')
    && env.GITHUB_WORKFLOW_REF === env.GITHUB_REPOSITORY + '/' + file + '@refs/heads/main'
    && env.GITHUB_WORKFLOW_SHA === env.GITHUB_SHA);
  requireSafe(['smoke','full','burst','ramp'].includes(env.POOL_SCOPE));
  const count=env.POOL_SCOPE==='ramp'?'5/10/15/20/25/35-client production-pool ramp (8 rounds each)':env.POOL_SCOPE==='burst'?'35-client short-transaction':env.POOL_SCOPE==='full'?'35-session':'6-session';
  const comment = 'Approve one private read-only '+count+' New-Core pool check at ' + env.GITHUB_SHA + ' run ' + id;
  const [ref, run, review] = await Promise.all([read('/git/ref/heads/main'),read('/actions/runs/'+id),
    gate({env,environmentId:18972418184,requireApproval:!plan,approvalComment:comment})]);
  const age = Date.now()-Date.parse(run.created_at);
  requireSafe(ref.ref === 'refs/heads/main' && ref.object.sha === env.GITHUB_SHA && run.head_sha === env.GITHUB_SHA
    && run.id === id && run.path === file && run.head_branch === 'main' && run.event === 'workflow_dispatch'
    && run.repository.id === 1010752912 && run.actor.id === 211295889 && run.triggering_actor.id === 211295889
    && run.run_attempt === 1 && run.status === 'in_progress' && age >= 0 && age < 1800000
    && review.existing_owner_review_gate_verified && (plan || review.owner_approval_recorded));
  return comment;
}

export function checkOrigin(binding, h) {
  const key = binding.toLowerCase();
  const {scheme,host,port,database,user} = h.origin;
  const digest = createHash('sha256').update(JSON.stringify({scheme,host,port,database})).digest('hex');
  requireSafe(Object.hasOwn(pools,binding) && h.id === pools[binding] && h.caching.disabled === true
    && h.mtls.sslmode === 'verify-full' && h.mtls.ca_certificate_id === 'a8f4efa8-595d-4a9b-ac9d-2e05f3c60d96'
    && h.origin_connection_limit === poolLimits[key] && user === capacityLogins()[key]+'.'+manifest.branchId
    && digest === '30458dae9a257fc30c567ae95f44975fc766233fb11fc15d2542399bbdcd3558');
}

export function checkSmoke(output) {
  const o = typeof output === 'string' ? JSON.parse(output) : output;
  requireSafe(o.status === 'POOL_SMOKE_VERIFIED' && o.roles === 6 && o.distinctBackends === 6
    && Number.isFinite(o.overlapMs) && o.overlapMs > 0 && o.maxConnections === 50
    && o.reservedConnections === 3 && Array.isArray(o.timings) && o.timings.length === 6);
  const timings = Object.keys(pools).map(role => {
    const {connectMs,totalMs} = o.timings.find(t => t.role === role);
    requireSafe(Number.isFinite(connectMs) && Number.isFinite(totalMs) && connectMs >= 0 && totalMs >= connectMs);
    return {role,connectMs,totalMs};
  });
  return {status:o.status,overlapMs:o.overlapMs,timings};
}
