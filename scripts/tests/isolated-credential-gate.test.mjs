import assert from 'node:assert/strict';
import test from 'node:test';
import { credentialGate, credentialReviewComment, switchArtifact, verifyCredentialPreparation,
  verifyLegacyIsolationQueue, verifyManagedSwitch } from '../ci/isolated-credential-gate.mjs';
import { PINS, REPOSITORY } from '../ci/lythaus-new-core-schema-install-control.mjs';

const controlSha = 'c'.repeat(40), baselineRestart='2026-11-24T09:30:08Z', restartAt='2026-11-29T10:44:03.002Z';
const roleId='fixture00001', prepare='prepare-managed-connection', change='switch-managed-connection';
const filename='isolated-admin-credential.yml', workflow='.github/workflows/' + filename, owner={id:PINS.ownerId};
function fixture(op=prepare) {
  const prior = op === change ? '40' : '';
  const env = {GITHUB_ACTIONS:'true',GITHUB_REF_PROTECTED:'true',GITHUB_REF:'refs/heads/main',GITHUB_REPOSITORY:REPOSITORY,
    GITHUB_REPOSITORY_ID:'1010752912',GITHUB_RUN_ATTEMPT:'1',GITHUB_WORKFLOW_REF:REPOSITORY + '/' + workflow + '@refs/heads/main',
    GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_ACTOR_ID:String(PINS.ownerId),GITHUB_ACTOR:'owner',GITHUB_TRIGGERING_ACTOR:'owner',
    GITHUB_RUN_ID:'45',GITHUB_SHA:controlSha,REQUESTED_CONTROL_SHA:controlSha,REQUESTED_OPERATION:op,BASELINE_RESTART:baselineRestart,
    PREPARE_RUN:prior,MANAGED_ROLE_ID:op === change ? roleId : ''};
  const run=(id,title) => ({id,path:workflow,event:'workflow_dispatch',repository:{id:1010752912},
    head_sha:controlSha,head_branch:'main',run_attempt:1,actor:owner,triggering_actor:owner,display_title:title,status:'completed',conclusion:'success'});
  const rows={ 'branches/main':{protected:true,commit:{sha:controlSha}},
    'environments/production':{id:PINS.environmentId,name:'production',protection_rules:[{type:'required_reviewers',prevent_self_review:false,
      reviewers:[{type:'User',reviewer:owner}]},{type:'branch_policy'}],deployment_branch_policy:{protected_branches:false,custom_branch_policies:true}},
    'environments/production/deployment-branch-policies?per_page=100':{total_count:1,branch_policies:[{name:'main',type:'branch'}]}};
  function addRun(id,operation,ref) {
    const path='actions/runs/' + id, switching=operation === change;
    const title=operation + ' at ' + controlSha + (switching ? ' after ' + ref + ' for ' + roleId : '') + ' from ' + baselineRestart;
    rows[path]=run(Number(id),title);
    rows[path+'/approvals']=[{state:'approved',user:owner,environments:[{id:PINS.environmentId}],
      comment:credentialReviewComment(operation,controlSha,baselineRestart,ref,switching ? roleId : '')}];
    rows[path+'/attempts/1/jobs?per_page=100']={total_count:1,jobs:[{name:'Protected isolated credential operation',conclusion:'success',steps:[
      {name:switching ? 'Switch and restart the isolated connector' : 'Verify private isolated delivery destination',conclusion:'success'},
      {name:'Retain protected credential receipt',conclusion:'success'}]}]};
    rows[path+'/artifacts?per_page=100']={total_count:1,artifacts:[{name:switching ? switchArtifact(id,roleId,restartAt) : 'isolated-preparation-' + id,
      expired:false,size_in_bytes:1024,workflow_run:{id:Number(id),repository_id:1010752912,head_sha:controlSha}}]};
  }
  addRun('40',prepare,''); addRun('45',op,prior);
  const history='actions/workflows/' + filename + '/runs?branch=main&event=workflow_dispatch&per_page=100';
  rows[history]={total_count:2,workflow_runs:[rows['actions/runs/40'],rows['actions/runs/45']]};
  const get=async path => {
    if (path.startsWith('actions/workflows/new-core-isolated-setup.yml/runs?')) return {total_count:0,workflow_runs:[]};
    assert.ok(Object.hasOwn(rows,path),path); return rows[path];
  };
  return {env,rows,get,history};
}
test('the issuer consumes only the completed, approved protected preparation under the same main SHA', async () => {
  const f=fixture();
  const proof=() => verifyCredentialPreparation({get:f.get,runId:'40',controlSha,baselineRestart});
  assert.deepEqual(await proof(),{runId:'40',controlSha,baselineRestart,operation:prepare});
  f.rows['actions/runs/40/approvals'][0].comment='Approve';
  await assert.rejects(proof,/owner_statement_required/);
  const wrong=fixture();
  wrong.rows['actions/runs/40/attempts/1/jobs?per_page=100'].jobs[0].steps[0].conclusion='skipped';
  await assert.rejects(() => verifyCredentialPreparation({get:wrong.get,runId:'40',controlSha,baselineRestart}),/protected_step_incomplete/);
});
test('an enrollment switch receipt must match a successful role and pool-restart-specific artifact', async () => {
  const f=fixture(change);
  await verifyManagedSwitch({get:f.get,runId:'45',controlSha,roleId,restartAt});
  await assert.rejects(() => verifyManagedSwitch({get:f.get,runId:'45',controlSha,roleId,restartAt:'2026-11-29T11:00:00Z'}),/receipt_missing/);
  await assert.rejects(() => verifyManagedSwitch({get:f.get,runId:'45',controlSha,roleId:'fixture00002',restartAt}),/run_unverified/);
});
test('only the exact historical read-only reconcile may overlap the new mutation lock', async () => {
  const sha='aaabc72bd0633c906fcb59db6b95f315d4416dca';
  const row={id:46168974843,workflow_id:422884540,path:'.github/workflows/new-core-isolated-setup.yml',event:'workflow_dispatch',
    head_sha:sha,head_branch:'main',run_attempt:1,repository:{id:1010752912},actor:owner,triggering_actor:owner,
    display_title:'reconcile-isolated-repair admin-new-core-test.lythaus.co at ' + sha + ' from 45758911466'};
  const get=async path => { const waiting=path.includes('status=waiting&'); return {total_count:waiting?1:0,workflow_runs:waiting?[row]:[]}; };
  await verifyLegacyIsolationQueue(get);
  row.display_title='activate-isolated-repair';
  await assert.rejects(() => verifyLegacyIsolationQueue(get),/legacy_mutation_in_flight/);
});
test('a switch can be reviewed once; a prior uncertain or successful switch step blocks another write', async () => {
  const f=fixture(change); f.rows['actions/runs/45'].status='in_progress';
  const execute=() => credentialGate({env:f.env,get:f.get});
  assert.equal((await execute()).ownerApproved,true);
  const history=f.rows[f.history];
  history.workflow_runs.push({...f.rows['actions/runs/45'],id:42,status:'completed'}); history.total_count++;
  const path='actions/runs/42/attempts/1/jobs?per_page=100';
  f.rows[path]=structuredClone(f.rows['actions/runs/45/attempts/1/jobs?per_page=100']);
  for(const state of ['cancelled',null,'failure','success']) {
    f.rows[path].jobs[0].steps[0].conclusion=state;
    await assert.rejects(execute,/prior_switch_reconcile_before_retry/);
  }
  f.rows[path].jobs[0].steps[0].conclusion='skipped';
  await execute();
});
