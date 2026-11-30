import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { authorizeIsolatedEnrollment, reviewComment, verifyStageContinuity } from '../ci/isolated-enrollment-gate.mjs';
import { credentialReviewComment, switchArtifact } from '../ci/isolated-credential-gate.mjs';
import { PINS, REPOSITORY } from '../ci/lythaus-new-core-schema-install-control.mjs';

const sha = 'a'.repeat(40), filename = 'isolated-first-admin-enrollment.yml';
const switchReceipt = '2026-11-29T01:10:03.077Z 2026-11-29T01:15:02.000Z 1cfbb442-5a21-43c8-a9ae-80afc3ee154a';
const reviewedConnection = switchReceipt + ' for managed role fixture00001 after switch run 99';
const workflow = '.github/workflows/' + filename, owner = {id:PINS.ownerId};
const setup = (operation = 'stage', stageSha = sha, verifyContinuity = verifyStageContinuity) => {
  const prior = operation === 'stage' ? '' : '100';
  const env = { GITHUB_ACTIONS:'true', GITHUB_EVENT_NAME:'workflow_dispatch', GITHUB_REPOSITORY:REPOSITORY,
    GITHUB_REPOSITORY_ID:'1010752912', GITHUB_REF:'refs/heads/main', GITHUB_REF_PROTECTED:'true',
    GITHUB_WORKFLOW_REF:REPOSITORY + '/' + workflow + '@refs/heads/main', GITHUB_RUN_ATTEMPT:'1',
    GITHUB_ACTOR_ID:String(PINS.ownerId), GITHUB_ACTOR:'owner', GITHUB_TRIGGERING_ACTOR:'owner',
    GITHUB_RUN_ID:'101', GITHUB_SHA:sha, REQUESTED_CONTROL_SHA:sha, REQUESTED_OPERATION:operation, PRIOR_STAGE_RUN:prior,
    SWITCH_RECEIPT:switchReceipt, MANAGED_ROLE_ID:'fixture00001', CONNECTION_SWITCH_RUN:'99' };
  const review = comment => [{state:'approved', user:owner, environments:[{id:PINS.environmentId}], comment}];
  const run = { id:101, repository:{id:1010752912}, path:workflow, event:'workflow_dispatch', head_sha:sha, head_branch:'main',
    actor:owner, triggering_actor:owner, run_attempt:1, workflow_id:42, status:'in_progress', created_at:'2026-11-29T01:20:00Z',
    display_title:operation + ' isolated Admin at ' + sha + (prior ? ' after ' + prior : '') };
  const history = 'actions/workflows/' + filename + '/runs?branch=main&event=workflow_dispatch&per_page=100';
  const responses = {
    'actions/runs/101':run, 'branches/main':{protected:true,commit:{sha}},
    'environments/production':{ id:PINS.environmentId, name:'production',
      protection_rules:[{type:'required_reviewers',prevent_self_review:false,reviewers:[{type:'User',reviewer:owner}]},{type:'branch_policy'}],
      deployment_branch_policy:{protected_branches:false,custom_branch_policies:true} },
    'environments/production/deployment-branch-policies?per_page=100':{total_count:1,branch_policies:[{name:'main',type:'branch'}]},
    [history]:{total_count:1,workflow_runs:[run]},
    'actions/runs/101/approvals':review(reviewComment(operation,sha,reviewedConnection,prior,stageSha)),
    'actions/runs/100':{...run,id:100,head_sha:stageSha,status:'completed',conclusion:'success',display_title:'stage isolated Admin at ' + stageSha},
    'actions/runs/100/approvals':review(reviewComment('stage',stageSha,reviewedConnection)),
    'actions/runs/100/attempts/1/jobs?per_page=100':{total_count:1,jobs:[{name:'Protected isolated operation',
      conclusion:'success',steps:[{name:'Stage one zero-traffic version',conclusion:'success'}]}]},
    'actions/runs/100/artifacts?per_page=100':{total_count:1,artifacts:[{name:'isolated-enrollment-stage-100-1',
      expired:false,size_in_bytes:512,workflow_run:{id:100,head_sha:stageSha,repository_id:1010752912}}]},
  };
  const get = async path => {
    if (path.startsWith('actions/workflows/new-core-isolated-setup.yml/runs?')) return {total_count:0,workflow_runs:[]};
    assert.ok(Object.hasOwn(responses,path), path); return responses[path];
  };
  const verifySwitch = args => {
    assert.equal(args.runId,'99');
    assert.equal(args.roleId,'fixture00001');
    assert.equal(args.controlSha,sha);
  };
  return {env, responses, history, check:afterReview => authorizeIsolatedEnrollment({env,get,afterReview,verifyContinuity,verifySwitch})};
};

test('stage CLI verifies the switch, emits the owner statement and checks the provider target after approval', t => {
  const {env, responses} = setup();
  const switchPath = 'actions/runs/99';
  const operation = 'switch-managed-connection';
  const baseline = '2026-11-24T09:30:08Z';
  const role = env.MANAGED_ROLE_ID;
  const restartAt = switchReceipt.split(' ')[0];
  const artifact = {name:switchArtifact('99',role,restartAt), expired:false, size_in_bytes:512,
    workflow_run:{id:99,head_sha:sha,repository_id:1010752912}};
  responses[switchPath] = {...responses['actions/runs/101'], id:99, status:'completed', conclusion:'success',
    path:'.github/workflows/isolated-admin-credential.yml',
    display_title:operation + ' at ' + sha + ' after 98 for ' + role + ' from ' + baseline};
  responses[switchPath + '/approvals'] = [{state:'approved', user:owner, environments:[{id:PINS.environmentId}],
    comment:credentialReviewComment(operation,sha,baseline,'98',role)}];
  responses[switchPath + '/attempts/1/jobs?per_page=100'] = {total_count:1,jobs:[
    {name:'Protected isolated credential operation',conclusion:'success',steps:[
      {name:'Switch and restart the isolated connector',conclusion:'success'},
      {name:'Retain protected credential receipt',conclusion:'success'}]}]};
  responses[switchPath + '/artifacts?per_page=100'] = {total_count:1,artifacts:[artifact]};
  responses['actions/workflows/new-core-isolated-setup.yml/runs?branch=main&event=workflow_dispatch&per_page=100&page=1'] =
    {total_count:0,workflow_runs:[]};

  const cwd = mkdtempSync(join(tmpdir(),'isolated-stage-cli-'));
  t.after(() => rmSync(cwd,{recursive:true,force:true}));
  const preload = new URL('./fixtures/isolated-stage-github-fetch.mjs',import.meta.url).href;
  const entry = fileURLToPath(new URL('../ci/isolated-enrollment-gate.mjs',import.meta.url));
  const run = (phase,summary) => {
    const child = spawnSync(process.execPath,['--import',preload,entry,phase],{
      cwd, env:{...env,GITHUB_STEP_SUMMARY:summary,PLANETSCALE_API_TOKEN:'fixture-id:fixture-token'},
      input:JSON.stringify(responses), encoding:'utf8', timeout:10000,
    });
    assert.ifError(child.error);
    return child;
  };
  const summary = join(cwd,'summary.md');
  const accepted = run('before-review',summary);
  assert.equal(accepted.status,0,accepted.stderr);
  const reads = new Set(accepted.stdout.trim().split(/\r?\n/));
  for (const resource of ['', '/approvals', '/attempts/1/jobs?per_page=100', '/artifacts?per_page=100']) {
    assert.ok(reads.has(switchPath + resource),switchPath + resource);
  }
  assert.equal(readFileSync(summary,'utf8'),
    'If each statement is accurate, use this owner review comment.\n\n`' + reviewComment('stage',sha,reviewedConnection) + '`\n');

  const database = 'https://api.planetscale.com/v1/organizations/lythaus/databases/lythaus-new-core';
  const branch = database + '/branches/main';
  responses[database] = {id:'wrong-database'};
  responses[branch] = {id:'wrong-branch'};
  const boundary = run('boundary',join(cwd,'boundary.md'));
  assert.equal(boundary.status,1,boundary.stderr);
  assert.match(boundary.stderr,/isolated_credential_provider_target_changed/);
  const protectedReads = boundary.stdout.trim().split(/\r?\n/);
  const reviewIndex = protectedReads.indexOf('actions/runs/101/approvals');
  assert.ok(reviewIndex >= 0);
  assert.ok(protectedReads.indexOf(database) > reviewIndex && protectedReads.indexOf(branch) > reviewIndex);

  artifact.expired = true;
  const rejectedSummary = join(cwd,'rejected.md');
  const rejected = run('before-review',rejectedSummary);
  assert.equal(rejected.status,1,rejected.stderr);
  assert.match(rejected.stderr,/isolated_credential_receipt_missing/);
  assert.equal(existsSync(rejectedSummary),false);
});

test('only the separate owner-approved operation yields private custody and coverage evidence', async () => {
  for (const operation of ['stage','authorize-enrollment']) {
    const fixture = setup(operation);
    const before = await fixture.check(false);
    assert.equal(before.privateCredentialConfirmed,false);
    assert.equal(before.ownerSelectorConfirmed,false);
    assert.equal((await fixture.check(true)).existingPlanConfirmedByOwner,true);
    fixture.responses['actions/runs/101/approvals'][0].comment = reviewComment(operation === 'stage' ? 'authorize-enrollment' : 'stage',sha,switchReceipt);
    await assert.rejects(fixture.check(true), /attestation_required/);
  }
});

test('stale head, debug settings and generic owner approval fail closed', async () => {
  for (const change of [
    f => { f.responses['branches/main'].commit.sha = 'b'.repeat(40); },
    f => { f.env.RUNNER_DEBUG = '1'; },
    f => { f.env.PRIOR_STAGE_RUN = '101'; },
    f => { f.responses['actions/runs/101/approvals'][0].comment = 'Approved.'; },
  ]) { const f = setup(); change(f); await assert.rejects(f.check(true)); }
});

test('a prior stage attempt with unknown write outcome prevents a second stage', async () => {
  const f = setup(), listing = f.responses[f.history];
  listing.total_count = 2;
  listing.workflow_runs.push(f.responses['actions/runs/100']);
  const step = f.responses['actions/runs/100/attempts/1/jobs?per_page=100'].jobs[0].steps[0];
  for (const outcome of ['cancelled','failure','success',null]) {
    step.conclusion = outcome;
    await assert.rejects(f.check(false), /must_be_reconciled/);
  }
  step.conclusion = 'skipped';
  await f.check(false);
});

test('the signed DB read must follow the current pool restart and precede dispatch', async () => {
  for (const value of ['', switchReceipt.replace('01:10', '01:16'), switchReceipt.replace('01:15', '01:21'),
    switchReceipt.replace('11-29', '11-31'), switchReceipt + ' extra', switchReceipt.replace(/ [a-f0-9-]+$/, ' invalid')]) {
    const f = setup();
    f.env.SWITCH_RECEIPT = value;
    await assert.rejects(f.check(false), /switch_receipt/);
  }
  const f = setup('authorize-enrollment');
  f.env.SWITCH_RECEIPT = switchReceipt.replace('01:10', '01:11');
  await assert.rejects(f.check(false), /attestation_required/);
});

test('enrollment requires an attributable successful stage, its exact review and a current artifact', async () => {
  for (const change of [
    f => { f.responses['actions/runs/100'].head_sha = 'b'.repeat(40); },
    f => { f.responses['actions/runs/100'].conclusion = 'failure'; },
    f => { f.responses['actions/runs/100/approvals'][0].user = {id:17}; },
    f => { f.responses['actions/runs/100/artifacts?per_page=100'].artifacts[0].expired = true; },
    f => { f.responses['actions/runs/100/attempts/1/jobs?per_page=100'].jobs[0].steps[0].conclusion = 'skipped'; },
  ]) { const f = setup('authorize-enrollment'); change(f); await assert.rejects(f.check(false)); }
});

test('enrollment binds the approved stage SHA to continuity checks, owner review and the receipt verifier', async () => {
  const priorSha = 'b'.repeat(40);
  const f = setup('authorize-enrollment', priorSha, (from, to) => {
    assert.equal(from, priorSha);
    assert.equal(to, sha);
  });
  const gate = await f.check(true);
  assert.equal(gate.stageSha, priorSha);
  assert.ok(gate.comment.endsWith('Control ' + sha + ', stage 100 at ' + priorSha + '.'));
  f.responses['actions/runs/101/approvals'][0].comment = reviewComment('authorize-enrollment', sha, switchReceipt, '100', sha);
  await assert.rejects(f.check(true), /attestation_required/);
});

test('first-parent adoption allows unrelated changes and refuses changed or reverted controls and side branches', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'enrollment-history-'));
  t.after(() => rmSync(cwd, {recursive:true,force:true}));
  const git = (...args) => execFileSync('git', ['-c','user.name=Fixture','-c','user.email=fixture@example.invalid',
    '-c','commit.gpgsign=false','-c','core.hooksPath=disabled-hooks', ...args], {cwd,encoding:'utf8',stdio:['pipe','pipe','pipe']}).trim();
  git('init','-b','main');
  const commit = message => { git('commit','--allow-empty','-m',message); return git('rev-parse','HEAD'); };
  const stage = commit('stage');
  const blob = git('hash-object','-w','--stdin');
  const add = path => git('update-index','--add','--cacheinfo','100644,' + blob + ',' + path);
  add('docs/unrelated.md');
  verifyStageContinuity(stage, commit('unrelated documentation'), cwd);
  git('switch','-c','side');
  const side = commit('side branch');
  git('switch','main');
  git('merge','--no-ff','-m','merge an unrelated change','side');
  assert.throws(() => verifyStageContinuity(side, git('rev-parse','HEAD'), cwd), /first_parent_required/);
  verifyStageContinuity(stage, git('rev-parse','HEAD'), cwd);
  add('package.json');
  assert.throws(() => verifyStageContinuity(stage, commit('changed dependency manifest'), cwd), /control_changed/);
  git('update-index','--force-remove','--','package.json');
  assert.throws(() => verifyStageContinuity(stage, commit('restored original tree'), cwd), /control_changed/);
});
