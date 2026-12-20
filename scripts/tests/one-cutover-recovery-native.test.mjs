import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cleanupExpiry,pins,qualifyChild } from '../ci/one-cutover-recovery-native.mjs';
import { compare } from '../recovery/native-integrity.mjs';
import { targetBodies,createTarget } from '../recovery/new-core-targets.mjs';

const env={BEGIN:'2026-12-20T12:00:00.000Z',GITHUB_RUN_ID:'12',BACKUP:'abc123abc123',PACKET:'d'.repeat(64),GITHUB_SHA:'a'.repeat(40)};
const now=Date.parse(env.BEGIN),p=pins(env,now);
const iso=t=>new Date(t).toISOString();
const main='xwkb9quljkzd',volume=26*2**30;
const child={id:'abcdef012345',name:p.name,region:{slug:'eu-central'},cluster_name:'PS_5_AWS_ARM',cluster_architecture:'aarch64',
  ready:true,state:'ready',created_at:iso(now+1),deleted_at:null,default:false,deletion_protected:false,kind:'postgresql',
  minimum_storage_bytes:volume,maximum_storage_bytes:volume,storage_type:'gp3',storage_iops:3000,storage_throughput_mibs:125,
  replicas:0,has_replicas:false};
const backup={id:p.backup,database_branch:{id:main},state:'success',protected:true,pvc_size:volume,deleted_at:null,
  started_at:iso(now-21600000),completed_at:iso(now-20000),expires_at:iso(p.end+1),restored_branches:[child]};

test('unprotecting a checkpoint cannot close cleanup with an unbounded retention bill',()=>{
  const released={...backup,protected:false};
  assert.equal(cleanupExpiry(p,released,now),backup.expires_at);
  for(const change of [{expires_at:'2126-12-20T14:23:43.485Z'},{expires_at:null},{expires_at:iso(p.end)},
    {expires_at:iso(now+172860001)},{protected:true},{deleted_at:iso(now)},{state:'failed'},
    {id:child.id},{database_branch:{id:child.id}}]) {
    assert.throws(()=>cleanupExpiry(p,{...released,...change},now),/cleanup_retention/);
  }
});

test('rejects expired reviews, malformed packet references and changed physical targets',()=>{
  assert.throws(()=>pins(env,p.end));
  assert.throws(()=>pins({...env,PACKET:'a'},now));
  assert.equal(qualifyChild(p,backup,child).childId,child.id);
  for(const change of [{id:main},{id:'vqa2g2xc9wsl'},{id:'a'.repeat(12)},{name:'main'},{default:true},{cluster_name:'large'},
    {replicas:1},{state:'pending'},{storage_iops:5000},{maximum_storage_bytes:volume+1},{created_at:iso(now+900000)}]) {
    assert.throws(()=>qualifyChild(p,backup,{...child,...change}));
  }
  for(const change of [{database_branch:{id:child.id}},{restored_branches:[]},{protected:false},{started_at:iso(now-21600001)},
    {restored_branches:[child,child]},{expires_at:iso(p.end)}]) assert.throws(()=>qualifyChild(p,{...backup,...change},child));
});

test('native scope cannot create a logical child or ignore the cap',async()=>{
  const plan={mode:'native-only',windowStart:env.BEGIN,windowEnd:iso(p.end),cleanupDecisionAt:iso(p.end-900000),
    target:{organization:'lythaus',database:'lythaus-new-core',dbId:'87dbkhprjh30',branch:'main',branchId:main,logicalDatabase:'postgres'},
    branchDeletionProtected:true,backup:{id:p.backup,volumeBytes:volume,protected:true,startedAt:backup.started_at,
      completedAt:backup.completed_at,expiresAt:backup.expires_at},
    targets:[{name:p.name,region:'eu-central',cluster:'PS_5_AWS_ARM',replicas:0,minimumStorageGiB:26,maximumStorageGiB:26,
      iops:3000,throughputMiBs:125}],resources:{nativeTargetHours:2,computeAndDiskUpperUsd:0.021977},
    budget:{status:'WITHIN_PROPOSED_CEILING',ceilingUsd:10,totalUpperUsd:9.88}};
  assert.deepEqual(targetBodies(plan,now).map(b=>b.backup_id),[p.backup]);
  await assert.rejects(createTarget(plan,'r2',{},now),/kind/);
  assert.throws(()=>targetBodies(plan,now+900000));
  assert.throws(()=>targetBodies({...plan,targets:[...plan.targets,...plan.targets]},now));
  plan.budget.totalUpperUsd=10.01;
  assert.throws(()=>targetBodies(plan,now),/budget/);
});

test('snapshot comparison requires data, ledger, roles, structure and source counters',()=>{
  const h='c'.repeat(64),a={branch:main,tables:102,sequences:1,inventorySha256:h,facts:{migrations:h,schema:h,acl:h,counts:{ins:31}}};
  const b={...a,branch:child.id};
  compare(a,b,false);
  compare(a,a,true);
  assert.throws(()=>compare(a,a,false));
  assert.throws(()=>compare(a,b,true));
  for(const key of ['migrations','schema','acl']) assert.throws(()=>compare(a,{...b,facts:{...b.facts,[key]:'b'.repeat(64)}},false));
  assert.throws(()=>compare(a,{...b,inventorySha256:'b'.repeat(64)},false));
  assert.throws(()=>compare(a,{...a,facts:{...a.facts,counts:{ins:32}}},true));
});

test('provider observer is isolated from SQL and mutation credentials',()=>{
  const workflow=readFileSync('.github/workflows/new-core-native-recovery.yml','utf8');
  const observer=workflow.split('\n  observer:')[1];
  assert.ok(observer.includes('PLANETSCALE_RESTORE_API_TOKEN'));
  assert.doesNotMatch(observer,/DATABASE_URL|CLOUDFLARE_API_TOKEN|PLANETSCALE_API_TOKEN/);
  assert.doesNotMatch(workflow,/permissions: write|: write\s|pull_request_target/);
  assert.equal(workflow.match(/environment: production/g)?.length,2);
});
