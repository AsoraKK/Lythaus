import assert from 'node:assert/strict';
import test from 'node:test';
import { applyMigrationOwnedGrants, verifyStage2Control } from '../ci/new-core-production-admin-stage-2.mjs';
import { destination } from '../ci/new-core-managed-production-roles.mjs';
import { globalInventorySql, initialAdditions } from '../ci/new-core-initial-admin-overlay.mjs';
import { REPOSITORY } from '../ci/lythaus-new-core-schema-install-control.mjs';

const stage1Fingerprint = '4aa673663ea1f299cca6a1c232eab2ae6d6874feab1bb9b1ad0641ef01025ee1';
const stage1Control = '24a311b389938ed90966368d519a99cc0de3dbb8';
const groupRows = initialAdditions({databaseGrantor:'postgres',schemaGrantor:'lythaus_migrations',columnGrantor:'lythaus_migrations'});
const {before,after} = destination.initialAdminOverlayProposal;
const workflow = '.github/workflows/new-core-production-admin-stage-2.yml';
const preflight = '.github/workflows/lythaus-new-core-secret-preflight.yml';
const sha = 'a'.repeat(40);
const created = '2026-12-03T22:55:00Z';
const ownerId = 211295889;
const runId = '47213587654';
const ownerLogin = REPOSITORY.split('/')[0];

function reviewFixture(mode) {
  const env = {GITHUB_ACTIONS:'true',GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_RUN_ID:runId,GITHUB_RUN_ATTEMPT:'1',
    GITHUB_REPOSITORY:REPOSITORY,GITHUB_REPOSITORY_ID:'1010752912',GITHUB_REF:'refs/heads/main',GITHUB_REF_PROTECTED:'true',
    GITHUB_SHA:sha,GITHUB_WORKFLOW_SHA:sha,GITHUB_JOB:mode==='plan'?'verify-control':'stage-grants',
    GITHUB_ACTOR:ownerLogin,GITHUB_ACTOR_ID:String(ownerId),GITHUB_TRIGGERING_ACTOR:ownerLogin,
    GITHUB_WORKFLOW_REF:REPOSITORY+'/'+workflow+'@refs/heads/main',
    REQUESTED_CONTROL_SHA:sha,REQUESTED_SCHEMA_SHA:'050b1d1a3e973b367c28eae9617840e5d4816573',
    REQUESTED_TARGET:'lythaus/lythaus-new-core/main',REQUESTED_STAGE_1_ACL:stage1Fingerprint,CONFIRM_STAGE_2:'true'};
  const common = {repository:{id:1010752912},event:'workflow_dispatch',head_branch:'main',run_attempt:1,
    actor:{id:ownerId},triggering_actor:{id:ownerId}};
  const approved = {state:'approved',user:{id:ownerId},environments:[{id:18972418184,name:'production'}]};
  const records = new Map([
    ['/git/ref/heads/main',{ref:'refs/heads/main',object:{sha}}],
    ['/actions/runs/'+runId,{...common,id:Number(runId),path:workflow,head_sha:sha,created_at:created,status:'in_progress'}],
    ['/actions/runs/47213485902',{...common,id:47213485902,path:preflight,head_sha:stage1Control,status:'completed',conclusion:'success'}],
    ['/actions/runs/47213485902/approvals',[approved]],
    ['/actions/jobs/144636827559',{id:144636827559,run_id:47213485902,run_attempt:1,head_sha:stage1Control,
      status:'completed',conclusion:'success',name:'Inspect initial production Admin (initial-production-admin-migration-grantor)',
      steps:[{name:'Verify the existing migration grantor without applying privileges',conclusion:'success'}]}],
  ]);
  const expected = 'Approve Lythaus new-core Stage 2 '+sha+' run '+runId+' after '+stage1Fingerprint;
  const gateRecords = new Map([
    ['/environments/production',{name:'production',id:18972418184,protection_rules:[
      {type:'required_reviewers',prevent_self_review:false,reviewers:[{type:'User',reviewer:{id:ownerId}}]},{type:'branch_policy'},
    ],deployment_branch_policy:{protected_branches:false,custom_branch_policies:true}}],
    ['/environments/production/deployment-branch-policies?per_page=100',{total_count:1,branch_policies:[{type:'branch',name:'main'}]}],
    ['/actions/runs/'+runId+'/approvals',[{...approved,comment:expected}]],
  ]);
  const fetchImpl = async url => new Response(JSON.stringify(gateRecords.get(url.split('/'+REPOSITORY)[1])));
  return {env,records,gateRecords,expected,deps:{read:async path => records.get(path),now:() => Date.parse(created)+60_000},fetchImpl};
}

test('the plan issues an exact run-bound approval comment and the protected gate accepts it',async () => {
  for (const mode of ['plan','apply']) {
    const f = reviewFixture(mode);
    const {verifyProductionReviewGate} = await import('../ci/lythaus-new-core-secret-preflight.mjs');
    const result = await verifyStage2Control(f.env,mode,{...f.deps,
      verifyGate: args => verifyProductionReviewGate({...args,fetchImpl:f.fetchImpl})});
    assert.equal(result.comment,f.expected);
    assert.equal(result.withinWindow(),true);
  }
});

test('expired windows, changed main, another run approval and unverified grantor evidence stop',async () => {
  const {verifyProductionReviewGate} = await import('../ci/lythaus-new-core-secret-preflight.mjs');
  for (const fault of ['expired','before-dispatch','main','approval','environment','receipt','retry']) {
    const f = reviewFixture('apply');
    if (fault==='expired') f.deps.now = () => Date.parse(created)+30*60_000;
    if (fault==='before-dispatch') f.deps.now = () => Date.parse(created)-1;
    if (fault==='main') f.records.get('/git/ref/heads/main').object.sha='b'.repeat(40);
    if (fault==='approval') f.gateRecords.get('/actions/runs/'+runId+'/approvals')[0].comment=f.expected.replace(runId,'42725187014');
    if (fault==='environment') f.gateRecords.get('/environments/production').id=18972418185;
    if (fault==='receipt') f.records.get('/actions/jobs/144636827559').steps[0].conclusion='skipped';
    if (fault==='retry') f.env.GITHUB_RUN_ATTEMPT='2';
    await assert.rejects(verifyStage2Control(f.env,'apply',{...f.deps,
      verifyGate: args => verifyProductionReviewGate({...args,fetchImpl:f.fetchImpl})}),undefined,fault);
  }
});

function transactionFixture(fault) {
  const calls = [];
  let applied = false;
  const client = {on(){},async connect(){},async end(){calls.push('END');},async query(sql) {
    calls.push(sql);
    if (sql===globalInventorySql) {
      return {rows:[{full_sha256:applied?after.globalAclSha256:stage1Fingerprint,
        projected_sha256:before.globalAclSha256,forecast_sha256:after.globalAclSha256,
        additions:applied?groupRows:groupRows.slice(0,1)}]};
    }
    if (sql.startsWith('GRANT')) {
      applied=true;
      if (fault==='grant') throw Error('synthetic grant failure');
    }
    if (sql.includes('AS no_application_authority')) return {rows:[{clean_login:true,no_application_authority:!(applied && fault==='authority')}]};
    if (sql.includes('AS exact FROM pg_roles')) return {rows:[{exact:fault!=='graph'}]};
    if (sql.includes('AS preserved')) return {rows:[{preserved:fault!=='enrollment'}]};
    if (sql.includes('AS scoped')) return {rows:[{scoped:true}]};
    if (sql.includes('AS locked')) return {rows:[{locked:fault!=='lock'}]};
    if (sql==='COMMIT') {
      if (fault==='commit') throw Error('synthetic lost acknowledgement');
      return {command:'COMMIT'};
    }
    return {};
  }};
  const operation = () => applyMigrationOwnedGrants(client,{
    identity:{roleId:'llz7lfnin3rf'},proposal:{before,after},
    stage1Fingerprint:fault==='baseline'?'b'.repeat(64):stage1Fingerprint,control:{withinWindow:() => !(applied && fault==='expiry')},
    readCatalog:async () => ({definitionSha256:before.definitionSha256,
      rawGrantSha256:applied ? fault==='raw-after' ? 'b'.repeat(64) : after.rawGrantSha256 : before.rawGrantSha256}),
    verifyConnection:()=>{},
  });
  return {calls,operation};
}

test('the transaction commits only the review profile to the credentialless group',async () => {
  const f = transactionFixture();
  assert.equal((await f.operation()).status,'STAGE_2_COMMITTED');
  const changes = f.calls.filter(sql => sql.startsWith('GRANT'));
  assert.equal(changes.filter(sql => sql.startsWith('GRANT USAGE')).length,3);
  assert.equal(changes.filter(sql => sql.includes(') ON ')).length,9);
  assert.equal(groupRows.length,42);
  assert.ok(changes.every(sql => sql.endsWith('TO "lythaus_production_admin"') && !sql.includes('GRANT OPTION')));
  assert.deepEqual(f.calls.slice(-2),['COMMIT','END']);
});

test('baseline, graph, enrollment, authority, timeout and grant errors roll back without COMMIT',async () => {
  for (const fault of ['baseline','graph','enrollment','lock','authority','raw-after','expiry','grant']) {
    const f = transactionFixture(fault);
    await assert.rejects(f.operation(),undefined,fault);
    assert.deepEqual(f.calls.slice(-2),['ROLLBACK','END'],fault);
    assert.ok(!f.calls.includes('COMMIT'),fault);
    if (['baseline','graph','enrollment','lock'].includes(fault)) assert.ok(!f.calls.some(sql => sql.startsWith('GRANT')),fault);
  }
});

test('a lost COMMIT acknowledgement requests reconciliation without replay',async () => {
  const f = transactionFixture('commit');
  await assert.rejects(f.operation(),/stage2_commit_outcome_unknown/);
  assert.deepEqual(f.calls.slice(-2),['COMMIT','END']);
});
