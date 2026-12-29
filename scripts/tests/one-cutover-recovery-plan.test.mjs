import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import YAML from 'yaml';
import { parseRecoveryPlanArgs, planDestinationRecovery, quoteTargets } from '../ci/one-cutover-recovery-plan.mjs';
import { lineageObservation } from '../ci/one-cutover-recovery-native.mjs';
import { parsePacket, preflight, readback } from '../recovery/written-recovery-review.mjs';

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

test('only an explicit --native-only switch selects a single target and neither scope authorizes work',async()=>{
  const f=fixture();
  const argv=['--control-sha',f.args.controlSha,'--backup-id',backupId,'--window-start',f.args.windowStart];
  const standard=await f.plan(parseRecoveryPlanArgs(argv));
  assert.deepEqual(standard,await f.plan());
  const native=await f.plan(parseRecoveryPlanArgs([...argv,'--native-only']));
  assert.deepEqual(native,await f.plan({nativeOnly:true}));
  assert.equal(native.mode,'native-only');
  assert.deepEqual(native.targets,[standard.targets[0]]);
  for (const plan of [standard,native]) {
    assert.equal(plan.operationAuthorized,false);
    assert.equal(plan.nativeRestore,'UNVERIFIED');
    assert.equal(plan.r2Restore,'UNVERIFIED');
    assert.equal(plan.budget.status,'UNPRICED');
  }
  for (const extra of [['--native-only=false'],['--native-only','true'],['--native-only','--native-only'],
    ['--backup-id','another12345'],['--apply'],['--no-native-only']]) {
    assert.throws(()=>parseRecoveryPlanArgs([...argv,...extra]));
  }
});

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

function scopedBudget(incomplete) {
  return {scopeSha256:incomplete.scopeSha256,ceilingUsd:10,quotedAt:iso(now-60000),validThrough:incomplete.windowEnd,
    retentionDecisionBy:incomplete.windowEnd,retentionEndDecisionSha256:'a'.repeat(64),
    items:Object.fromEntries(incomplete.budget.missing.map(k=>[k,{upperUsd:0.5,basisSha256:'b'.repeat(64)}]))};
}

test('budget evidence binds the reviewed exposure, fresh retention decision and exact resource window',async()=>{
  const f=fixture();
  const budget=scopedBudget(await f.plan());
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
  await assert.rejects(f.plan({budget,nativeOnly:true}),/budget_scope_or_time/);
});

const parseReview = packet=>parsePacket(Buffer.from(JSON.stringify(packet)),'12345');

async function reviewFixture() {
  const f=fixture();
  f.branch.deletion_protected=true;
  const token=f.rows.get(tokenPath);
  token.type='ServiceToken';
  const grants={type:'list',current_page:1,next_page:null,data:[]};
  f.rows.set(tokenPath+'/grants',grants);
  const budget=scopedBudget(await f.plan({nativeOnly:true}));
  const plan=await f.plan({nativeOnly:true,budget});
  const packet={plan,budget,cleanupOperator:'fixture-operator',custodySha256:'c'.repeat(64)};
  const review=parseReview(packet);
  const protect=value=>{ f.rows.get(branchPath+'/backups').data[0].protected=f.backup.protected=value; };
  const grant=(...keys)=>{
    token.service_token_accesses=keys.map(access=>({access,resource_type:'Database',resource_id:plan.target.dbId,
      resource:{id:plan.target.dbId,name:plan.target.database,deleted_at:null}}));
  };
  const ready=(at=review.p.start)=>readback(review,'ready',{},f.args.get,at);
  return {...f,token,grants,packet,review,protect,grant,ready};
}

test('preflight binds exact bytes to a live unprotected inventory and the separate grants page',async()=>{
  const f=await reviewFixture();
  const bytes=Buffer.from(JSON.stringify(f.packet));
  const result=await preflight(bytes,f.args.get,now+1000);
  assert.equal(result.packetSha256,f.review.p.packet);
  assert.equal(result.operationAuthorized,false);
  await assert.rejects(preflight(bytes,f.args.get,f.review.p.start),/initial_inventory/);
  f.protect(true);
  await assert.rejects(preflight(bytes,f.args.get,now+1000),/budget_scope_or_time|initial_drift/);
  f.protect(false);
  f.grants.data.push({accesses:['read_branch']});
  await assert.rejects(preflight(bytes,f.args.get,now+1000),/initial_grants_present/);
});

test('written review pins a budgeted, unprotected, zero-grant audit without authorizing recovery',async()=>{
  const {packet,review}=await reviewFixture();
  assert.deepEqual(review.plan,packet.plan);
  assert.equal(review.plan.operationAuthorized,false);
  assert.equal(review.plan.backup.protected,false);
  assert.equal(review.p.name,packet.plan.targets[0].name);
  assert.equal(review.p.end,Date.parse(packet.plan.windowEnd));
  for (const change of [v=>{v.plan.operationAuthorized=true;},v=>{v.plan.backup.protected=true;},
    v=>{v.plan.credential.accessEntryCount=2;},v=>{v.plan.blockers=[];},v=>{delete v.plan.mode;},
    v=>{v.cleanupOperator='';},v=>{delete v.custodySha256;},v=>{v.plan.observedAt=iso(review.p.start+1);},
    v=>{v.plan.credential.expiresAt=v.plan.windowEnd;}]) {
    const invalid=structuredClone(packet);
    change(invalid);
    assert.throws(()=>parseReview(invalid),/native_packet/);
  }
  packet.budget.items.runner.upperUsd+=1;
  assert.throws(()=>parseReview(packet),/native_cost_scope/);
});

test('ready refresh requires protection and exactly the two database lookups without scope or price drift',async()=>{
  const f=await reviewFixture();
  await assert.rejects(f.ready(),/lookup_grants_missing/);
  f.grant('read_branch');
  await assert.rejects(f.ready(),/lookup_grants_missing_or_extra/);
  f.grant('read_branch','read_backups','delete_branch');
  await assert.rejects(f.ready(),/lookup_grants_missing_or_extra/);
  f.grant('read_branch','read_backups');
  f.token.service_token_accesses[0].resource_id='other0000001';
  await assert.rejects(f.ready(),/unexpected_scope/);
  f.grant('read_branch','read_backups');
  await assert.rejects(f.ready(),/native_plan_drift/);
  f.protect(true);
  await f.ready(f.review.p.start+60000);
  assert.equal(f.review.plan.backup.protected,false);
  assert.equal(f.review.plan.credential.accessEntryCount,0);
  assert.ok(f.seen.some(({path,query})=>path===tokenPath+'/grants' && query.page==='1' && query.per_page==='100'));
  await assert.rejects(f.ready(f.review.p.start+15*60000),/native_plan_drift/);
  for (const change of [v=>{v.branch.deletion_protected=false;},v=>{v.token.expires_at=iso(now+6*day);},
    v=>{v.rows.get(clusterPath)[0].replica_rate+=1;},v=>{v.backup.restored_branches.push({name:'old-child'});},
    v=>{v.rows.get(branchPath+'/backups').data[0].size=v.backup.size+=1;}]) {
    const drift=await reviewFixture();
    drift.grant('read_branch','read_backups');
    drift.protect(true);
    change(drift);
    await assert.rejects(drift.ready(),/native_plan_drift/);
  }
});

test('ready rejects a newly granted privilege observed only during the plan refresh',async()=>{
  const f=await reviewFixture();
  f.protect(true);
  f.grant('read_branch','read_backups');
  let reads=0;
  f.rows.set(tokenPath,()=>{
    if (++reads===2) f.grant('read_branch','read_backups','delete_branch');
    return structuredClone(f.token);
  });
  await assert.rejects(f.ready(),/lookup_grants_missing_or_extra/);
  assert.equal(reads,2);
});

test('capture requires a live child matching the checkpoint and recorded lineage',async()=>{
  const f=await reviewFixture();
  const {p}=f.review;
  f.protect(true);
  f.grant('read_branch','read_backups');
  const child={...f.branch,id:'fixture00001',name:p.name,default:false,production:false,deletion_protected:false,
    created_at:iso(p.start+60000),cluster_name:'PS_5_AWS_ARM',cluster_architecture:'aarch64',replicas:0,
    has_replicas:false,minimum_storage_bytes:26*gib,maximum_storage_bytes:26*gib,storage_type:'gp3',
    storage_iops:3000,storage_throughput_mibs:125};
  f.rows.set(db+'/branches/'+p.name,child);
  f.rows.get(db+'/branches').data.push(child);
  f.rows.get(db+'/branches').total_count=2;
  f.backup.restored_branches=[{id:child.id,name:p.name,deleted_at:null}];
  const records={lineage:lineageObservation(p,f.backup,child,p.start+5*60000)};
  const capture=()=>readback(f.review,'capture',records,f.args.get,p.start+10*60000);
  assert.equal(typeof await capture(),'function');
  child.created_at=iso(p.start+2*60000);
  await assert.rejects(capture(),/native_provider_lineage/);
});

test('final provider check requires zero grants, only main, restored expiry and attributed child deletion',async()=>{
  const f=await reviewFixture();
  const {start,name}=f.review.p;
  const records={lineage:{childId:'fixture00001',observed:iso(start+5*60000)},
    cleanup:{expiresAt:f.backup.expires_at,observed:iso(start+50*60000)}};
  const verify=()=>readback(f.review,'verify',records,f.args.get,start+3600000);
  f.protect(true);
  f.grant('read_branch','read_backups');
  await assert.rejects(verify(),/initial_grants_present/);
  f.grant();
  f.grants.data.push({accesses:['read_branch']});
  await assert.rejects(verify(),/initial_grants_present/);
  f.grants.data=[];
  await assert.rejects(verify(),/native_provider_cleanup/);
  f.protect(false);
  await verify();
  const deleted={id:records.lineage.childId,name,deleted_at:iso(start+30*60000)};
  for(const drift of [{id:'other0000001'},{deleted_at:null},{deleted_at:iso(start)},{deleted_at:iso(start+51*60000)}]){
    f.backup.restored_branches=[{...deleted,...drift}];
    await assert.rejects(verify(),/native_provider_cleanup/);
  }
  f.backup.restored_branches=[deleted];
  await verify();
  f.backup.expires_at=iso(now+3*day);
  await assert.rejects(verify(),/native_provider_cleanup/);
  f.backup.expires_at=records.cleanup.expiresAt;
  f.rows.get(db+'/branches').data.push({id:deleted.id,name});
  f.rows.get(db+'/branches').total_count=2;
  await assert.rejects(verify(),/native_provider_scope/);
});

test('protected planning workflow cannot select a mutation or access a restore, SQL or R2 credential',()=>{
  const workflow=readFileSync(new URL('../../.github/workflows/new-core-recovery-plan.yml',import.meta.url),'utf8');
  const parsed=YAML.parse(workflow);
  const options=parsed.on.workflow_dispatch.inputs;
  assert.deepEqual(Object.keys(options).sort(),['backup_id','confirm_read_only','control_sha','native_only','window_start']);
  assert.equal(options.native_only.type,'boolean');
  assert.equal(options.native_only.default,false);
  assert.equal(options.native_only.required,false);
  assert.equal(options.confirm_read_only.required,true);
  assert.match(parsed.jobs.inventory.if,/^inputs\.confirm_read_only && /);
  const step=parsed.jobs.inventory.steps.at(-1);
  assert.equal(step.env.NATIVE_ONLY,'${{ inputs.native_only }}');
  assert.match(step.run,/true\) scope=\(--native-only\) ;;\s+false\) ;;\s+\*\) exit 1 ;;/);
  assert.match(step.run,/"\$\{scope\[@\]\}"/);
  assert.doesNotMatch(step.run,/\$\{\{|eval\s/);
  assert.match(workflow,/contents: read/);
  assert.match(workflow,/environment: production/);
  assert.match(workflow,/refs\/heads\/main/);
  assert.match(workflow,/github\.ref_protected/);
  assert.match(workflow,/GITHUB_RUN_ATTEMPT/);
  assert.deepEqual([...workflow.matchAll(/secrets\.([A-Z_]+)/g)].map(x=>x[1]),['PLANETSCALE_API_TOKEN']);
  assert.doesNotMatch(workflow,/workflow_call|workflow_run|contents: write|--operator-cli|--budget-file|PLANETSCALE_RESTORE_API_TOKEN|DATABASE_URL|R2_ACCESS|wrangler|psql|pg_restore/);
});
