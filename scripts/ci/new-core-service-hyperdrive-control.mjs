import { assertOwnerMainDispatch, verifyProductionReviewGate } from './lythaus-new-core-secret-preflight.mjs';
import { githubRead } from './planetscale-native-restore-evidence.mjs';
import { check } from './new-core-admin-hyperdrive-inventory.mjs';
import { servicePin } from './new-core-service-hyperdrive-create.mjs';

const workflow = '.github/workflows/new-core-production-service-hyperdrive.yml';

export async function serviceControl(env, mode, read = path => githubRead(env,path),
  gate = verifyProductionReviewGate, now = Date.now) {
  assertOwnerMainDispatch(env);
  const role = env.REQUESTED_SERVICE;
  const pin = servicePin(role);
  const plan = mode === 'plan';
  const runId = Number(env.GITHUB_RUN_ID);
  check((plan || mode === 'create') && env.CONFIRM_CREATE === 'true'
    && Number.isSafeInteger(runId) && runId > 0 && env.GITHUB_JOB === (plan ? 'plan' : 'create')
    && env.GITHUB_WORKFLOW_SHA === env.GITHUB_SHA
    && env.GITHUB_WORKFLOW_REF === env.GITHUB_REPOSITORY+'/'+workflow+'@refs/heads/main','dispatch_context_changed');
  const comment = 'Approve one unbound Lythaus production '+role+' Hyperdrive at '+env.GITHUB_SHA+' run '+runId;
  const [ref,run,approval] = await Promise.all([
    read('/git/ref/heads/main'),read('/actions/runs/'+runId),
    gate({env,environmentId:18972418184,requireApproval:!plan,approvalComment:comment}),
  ]);
  const start = Date.parse(run.created_at), deadline = start + 30*60*1000;
  check(ref.ref === 'refs/heads/main' && ref.object?.sha === env.GITHUB_SHA
    && run.id === runId && run.path === workflow && run.repository?.id === 1010752912
    && run.head_branch === 'main' && run.head_sha === env.GITHUB_SHA && run.event === 'workflow_dispatch'
    && run.run_attempt === 1 && run.actor?.id === 211295889 && run.triggering_actor?.id === 211295889
    && run.status === 'in_progress' && now() >= start && now() < deadline,'source_or_window_changed');
  check(approval.existing_owner_review_gate_verified && (plan || approval.owner_approval_recorded),'approval_missing');
  return {comment,deadline,role,name:pin.name};
}
