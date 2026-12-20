import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { planDestinationRecovery, quoteTargets } from '../ci/one-cutover-recovery-plan.mjs';

const gib = 2 ** 30;
const now = Date.parse('2026-12-08T20:00:00.000Z');
const day = 24 * 3600000;
const iso = ms => new Date(ms).toISOString();
const branchId = 'xwkb9quljkzd';
const backupId = 'whhw6kcl8kfb';
const org = 'organizations/lythaus';
const db = org + '/databases/lythaus-new-core';
const branchPath = db + '/branches/main';
const clusterPath = org + '/cluster-size-skus';
const tokenPath = org + '/service-tokens/rcthyk45r5cd';
const freeThrough = (name,units) => [{threshold:0,per:1,rate:'0.0',metric_name:name},{threshold:units,per:1,rate:'1.0',metric_name:name}];
const prices = [{name:'PS_5_AWS_ARM', provider:'AWS', enabled:true, replica_rate:5,
  default_storage_sku:{storage_type:'gp3', minimum_storage_bytes:10*gib, maximum_storage_bytes:100*gib,
    min_storage_iops:3000,min_storage_throughput_mibs:125,iops_rates:freeThrough('STORAGE_AWS_GP3_IOPS',3000),
    throughput_rates:freeThrough('STORAGE_AWS_GP3_THROUGHPUT',125),
    volume_rates:[{threshold:10*gib, per:gib, rate:'0.149', metric_name:'STORAGE_AWS_GP3_VOLUME'},
      {threshold:0, per:gib, rate:'0', metric_name:'STORAGE_AWS_GP3_VOLUME'}]}}];

function fixture() {
  const branch = {id:branchId, name:'main', kind:'postgresql', region:{slug:'eu-central'}, production:true,
    ready:true, state:'ready', deleted_at:null, deletion_protected:false};
  const backup = {id:backupId, database_branch:branch, deleted_at:null, state:'success', protected:false,
    started_at:iso(now-120000), completed_at:iso(now-2000), expires_at:iso(now+2*day), size:123, uncompressed_size:345, pvc_size:26*gib, restored_branches:[]};
  const inventory = rows => ({type:'list', current_page:1, data:rows, total_count:rows.length, next_page:null});
  const rows = new Map([[db,{id:'87dbkhprjh30',name:'lythaus-new-core',kind:'postgresql'}],[branchPath,branch],
    [branchPath+'/backups/'+backupId,backup],[branchPath+'/backups',inventory([structuredClone(backup)])],
    [db+'/branches',inventory([branch])],[clusterPath,structuredClone(prices)],[tokenPath,{id:'rcthyk45r5cd',
      expires_at:iso(now+5*day),service_token_accesses:[],service_token_grants:[],bulk_database_accesses:[]}]]);
  const seen = [];
  const get = async (path,query={}) => {
    seen.push({path,query});
    assert.ok(rows.has(path));
    return typeof rows.get(path)==='function' ? rows.get(path)(query) : rows.get(path);
  };
  const args = {get, backupId, controlSha:'a'.repeat(40), windowStart:iso(now+3600000),now,operator:true};
  return {rows,seen,args,branch,backup,plan:overrides=>planDestinationRecovery({...args,...overrides})};
}

test('one native target has its own reservation, pricing and eight-hour limit',async()=>{
  const f=fixture(), normal=await f.plan(), native=await f.plan({nativeOnly:true});
  assert.notEqual(normal.scopeSha256,native.scopeSha256);
  assert.equal(native.targets.length,1);
  assert.equal(native.resources.nativeTargetHours,2);
  assert.equal(native.resources.computeAndDiskUpperUsd,0.021977);
  assert.equal(native.targets[0].minimumStorageGiB,26);
  assert.equal(native.blockers.includes('window_or_backup_stale'),false);
  const stale=await f.plan({nativeOnly:true,windowStart:iso(now+6*3600000)});
  assert.ok(stale.blockers.includes('window_or_backup_stale'));
  f.backup.restored_branches.push({name:'earlier'});
  assert.ok((await f.plan({nativeOnly:true})).blockers.includes('unexpected_branch_history'));
  await assert.rejects(f.plan({nativeOnly:'true'}),/scope/);
});

test('selects only the new-core APIs and returns a nonauthorizing inventory', async () => {
  const f = fixture(), plan = await f.plan();
  assert.equal(f.seen.length,7);
  assert.deepEqual(f.seen.find(r=>r.path===clusterPath).query,
    {engine:'postgresql',architecture:'aarch64',region:'eu-central',rates:'true',database:'lythaus-new-core'});
  assert.deepEqual(plan.targets.map(t=>[t.name,t.minimumStorageGiB,t.maximumStorageGiB,t.replicas]),[
    ['clean-native-20261208-a',26,26,0],['clean-r2-20261208-a',26,26,0]]);
  assert.equal(plan.cleanupDecisionAt,iso(now+165*60000));
  assert.equal(plan.windowEnd,iso(now+180*60000));
  assert.deepEqual(plan.blockers.sort(),['all_in_spend_unbounded_or_over_ceiling','backup_deletion_protection_off',
    'branch_deletion_protection_off','restore_credential_zero_grants'].sort());
  assert.equal(plan.budget.totalUpperUsd,null);
  assert.equal(plan.operationAuthorized,false);
  assert.equal(plan.rpoSeconds,null);
  assert.equal(plan.rtoSeconds,null);
  assert.equal(plan.nativeRestore,'UNVERIFIED');
  assert.equal(plan.r2Restore,'UNVERIFIED');
});

test('rejects misleading source, engine, backup and provider policy', async () => {
  for (const mutate of [
    f=>{f.rows.get(db).id='hzhe0cbn6rxi';}, f=>{f.branch.name='restore';},
    f=>{f.branch.region.slug='us-east';}, f=>{f.backup.database_branch={id:'oldbranch1234',name:'main'};},
    f=>{f.rows.get(branchPath+'/backups').data[0].protected=true;},
    f=>{delete f.rows.get(tokenPath).bulk_database_accesses;},
    f=>{f.backup.completed_at=iso(now+1000);},
    f=>{f.backup.pvc_size=1000*gib;f.rows.get(branchPath+'/backups').data[0].pvc_size=1000*gib;},
  ]) {
    const f=fixture(); mutate(f);
    await assert.rejects(f.plan(),/recovery_plan_/);
  }
  const f=fixture();
  await assert.rejects(f.plan({backupId:'../../other'}),/invalid_pins/);
  assert.equal(f.seen.length,0);
});

test('paginates sources and rejects changed counts, missing pages, duplicate IDs or wrong branch records',async()=>{
  const f=fixture();
  const first=structuredClone(f.rows.get(branchPath+'/backups'));
  const next={...first.data[0],id:'aaaaaaaaaaaa',protected:true};
  f.rows.set(branchPath+'/backups',query=>query.page===1 ? {...first,total_count:2,next_page:2}
    : {...first,current_page:2,total_count:2,data:[next]});
  const result=await f.plan();
  assert.equal(result.retention.length,2);
  assert.ok(result.blockers.includes('other_protected_backup_liability_requires_review'));
  for (const bad of [p=>{p.total_count=3;},p=>{p.data[0].id=backupId;},p=>{p.current_page=3;},
    p=>{p.data[0].database_branch={id:'aaaaaaaaaaaa'};}]) {
    const page=structuredClone({...first,current_page:2,total_count:2,data:[next]});
    bad(page);
    f.rows.set(branchPath+'/backups',query=>query.page===1 ? {...first,total_count:2,next_page:2} : page);
    await assert.rejects(f.plan(),/recovery_plan_/);
  }
});

test('records stale backup, ambiguous existing target, and insufficient credential expiry',async()=>{
  const f=fixture();
  f.backup.restored_branches=[{name:'clean-r2-20261208-a'}];
  f.rows.get(tokenPath).expires_at=iso(now+1000);
  f.rows.get(branchPath+'/backups').data[0].started_at=f.backup.started_at=iso(now-day-120000);
  f.rows.get(branchPath+'/backups').data[0].completed_at=f.backup.completed_at=iso(now-day);
  const result=await f.plan();
  for (const blocker of ['window_or_backup_stale','target_already_exists_or_was_restored','credential_window_unverified'])
    assert.ok(result.blockers.includes(blocker));
});

test('freshness starts when the backup began even when completion was recent',async()=>{
  const f=fixture();
  f.backup.started_at=f.rows.get(branchPath+'/backups').data[0].started_at=iso(now-day);
  const plan=await f.plan();
  assert.ok(plan.blockers.includes('window_or_backup_stale'));
});

test('quotes both capped 26-GiB targets using the regional catalog',()=>{
  const quote=quoteTargets(prices,26);
  assert.equal(quote.monthlyExtraDiskUsd,2.384);
  assert.equal(quote.computeAndDiskUpperUsd,0.043953);
  assert.ok(quote.computeAndDiskEstimatedUsd<quote.computeAndDiskUpperUsd);
  for(const edit of [r=>{r.push(r[0]);},r=>{r[0].enabled=false;},r=>{r[0].default_storage_sku.volume_rates[0].per=0;},
    r=>{r[0].default_storage_sku.iops_rates[0].rate='0.1';},r=>{r[0].default_storage_sku.throughput_rates[1].threshold=100;},
    r=>{r[0].default_storage_sku.volume_rates[0].rate=null;},r=>{r[0].replica_rate=0;}]) {
    const copy=structuredClone(prices);edit(copy);assert.throws(()=>quoteTargets(copy,26),/recovery_plan_catalog/);
  }
});

test('budget evidence binds the reviewed exposure, fresh retention decision and exact resource window',async()=>{
  const f=fixture();
  const incomplete=await f.plan();
  const budget={scopeSha256:incomplete.scopeSha256,ceilingUsd:10,quotedAt:iso(now-60000),validThrough:incomplete.windowEnd,
    retentionDecisionBy:incomplete.windowEnd,retentionEndDecisionSha256:'a'.repeat(64),
    items:Object.fromEntries(incomplete.budget.missing.map(k=>[k,{upperUsd:0.5,basisSha256:'b'.repeat(64)}]))};
  const result=await f.plan({budget});
  assert.equal(result.budget.status,'WITHIN_PROPOSED_CEILING');
  assert.equal(result.operationAuthorized,false);
  const over=structuredClone(budget);over.items.nativeBackupAndWal.upperUsd=10;
  assert.equal((await f.plan({budget:over})).budget.status,'OVER_CEILING');
  for (const edit of [b=>{delete b.items.runner;},b=>{b.items.nativeBackupAndWal.upperUsd=0;},
    b=>{b.items.runner.basisSha256='';},b=>{b.validThrough=iso(now);},
    b=>{b.retentionEndDecisionSha256='0'.repeat(64);},b=>{b.quotedAt=iso(now-day-1);},b=>{b.scopeSha256='a'.repeat(64);},]) {
    const copy=structuredClone(budget);edit(copy);await assert.rejects(f.plan({budget:copy}),/recovery_plan_/);
  }
  await assert.rejects(f.plan({budget,windowStart:iso(now+3601000)}),/budget_scope_or_time/);
  await assert.rejects(f.plan({budget,controlSha:'b'.repeat(40)}),/budget_scope_or_time/);
});

test('protected planning workflow cannot select a mutation or access a restore, SQL or R2 credential',()=>{
  const workflow=readFileSync(new URL('../../.github/workflows/new-core-recovery-plan.yml',import.meta.url),'utf8');
  assert.match(workflow,/contents: read/);
  assert.match(workflow,/environment: production/);
  assert.match(workflow,/refs\/heads\/main/);
  assert.match(workflow,/github\.ref_protected/);
  assert.match(workflow,/GITHUB_RUN_ATTEMPT/);
  assert.deepEqual([...workflow.matchAll(/secrets\.([A-Z_]+)/g)].map(x=>x[1]),['PLANETSCALE_API_TOKEN']);
  assert.doesNotMatch(workflow,/workflow_call|workflow_run|contents: write|--operator-cli|--budget-file|PLANETSCALE_RESTORE_API_TOKEN|DATABASE_URL|R2_ACCESS|wrangler|psql|pg_restore/);
});
