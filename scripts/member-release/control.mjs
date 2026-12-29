import {assertOwnerMainDispatch,verifyProductionReviewGate} from '../ci/lythaus-new-core-secret-preflight.mjs';
import {githubRead} from '../ci/planetscale-native-restore-evidence.mjs';
import {requireCheck as check} from '../owner-check/provider.mjs';

const workflow='.github/workflows/new-core-forward-stage.yml';
export async function authorize(env,read=path=>githubRead(env,path),gate=verifyProductionReviewGate) {
  assertOwnerMainDispatch(env);
  check(env.GITHUB_JOB==='members' && env.MEMBER_RELEASE==='true' && env.STAGE_ONLY==='false'
    && env.INVENTORY_ONLY==='false' && env.ADMIN_RELEASE==='false'
    && env.GITHUB_WORKFLOW_SHA===env.GITHUB_SHA && env.GITHUB_WORKFLOW_REF===env.GITHUB_REPOSITORY+'/'+workflow+'@refs/heads/main'
    && /^[1-9]\d{0,15}$/.test(env.GITHUB_RUN_ID) && Number.isSafeInteger(Number(env.GITHUB_RUN_ID)),'release_source');
  const [main,run,approval,runs]=await Promise.all([read('/git/ref/heads/main'),read('/actions/runs/'+env.GITHUB_RUN_ID),
    gate({env,environmentId:18972418184,requireApproval:true}),read('/actions/runs?head_sha='+env.GITHUB_SHA+'&per_page=100')]);
  check(main.ref==='refs/heads/main' && main.object.sha===env.GITHUB_SHA && run.path===workflow
    && run.id===Number(env.GITHUB_RUN_ID) && run.head_sha===env.GITHUB_SHA && run.run_attempt===1
    && run.actor.id===211295889 && run.triggering_actor.id===211295889 && run.repository.id===1010752912
    && run.head_branch==='main' && run.event==='workflow_dispatch' && run.status==='in_progress'
    && approval.existing_owner_review_gate_verified && approval.owner_approval_recorded,'production_review');
  check(runs.workflow_runs.length===runs.total_count,'release_inventory');
  for(const name of ['ci','codeql','native-secret-scan','dependency-review','member-journey','historical-branch-reconciliation']) {
    const event=name==='historical-branch-reconciliation'?'workflow_dispatch':'push';
    const row=runs.workflow_runs.find(r=>r.path==='.github/workflows/'+name+'.yml' && r.event===event);
    check(row?.head_branch==='main' && row.repository.id===1010752912 && row.head_sha===env.GITHUB_SHA
      && row.status==='completed' && row.conclusion==='success','check_'+name.replaceAll('-','_'));
  }
}
