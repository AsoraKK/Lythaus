import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { parse } from 'yaml';
import { approvalFor, checkReview, hasFreshWitness, inspectRecoveryReader, inspectTokenPolicy, protectedTokenState,
  reader, verifyLookupPolicy, verifyWitnessedPolicy, verifyZeroGrants, witnessBody } from '../ci/new-core-recovery-authority.mjs';
import {publishWitness} from '../ci/new-core-recovery-policy-witness.mjs';
import { REPOSITORY as repo } from '../ci/lythaus-new-core-schema-install-control.mjs';

const now = Date.parse('2026-12-10T16:30:00Z');
const sha = 'a'.repeat(40);
const workflow = '.github/workflows/new-core-real-data-recovery.yml';
const owner=repo.split('/')[0];
const env = {GITHUB_REPOSITORY:repo,GITHUB_REPOSITORY_ID:'1010752912',GITHUB_ACTOR:owner,
  GITHUB_ACTOR_ID:'211295889',GITHUB_TRIGGERING_ACTOR:owner,GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_ACTIONS:'true',
  GITHUB_REF_PROTECTED:'true',GITHUB_REF:'refs/heads/main',GITHUB_WORKFLOW_REF:repo+'/'+workflow+'@refs/heads/main',
  GITHUB_RUN_ATTEMPT:'1',GITHUB_RUN_ID:'123',CONTROL_SHA:sha,GITHUB_SHA:sha,GITHUB_WORKFLOW_SHA:sha,
  BACKUP_ID:'a87h5a6uuk71', WINDOW_END:'2026-12-10T19:00:00.000Z'};
const keys = ['read_branch','read_backups'];
const scope = {resource_type:'Database',resource_id:'87dbkhprjh30',resource:{id:'87dbkhprjh30',name:'lythaus-new-core',deleted_at:null}};
const token = () => ({id:'rcthyk45r5cd',type:'ServiceToken',service_token_accesses:keys.map(access=>({...scope,access})),
  service_token_grants:[],bulk_database_accesses:[],expires_at:'2027-01-01T08:52:20.131Z'});
const page = () => ({type:'list',data:[],current_page:1,next_page:null});
const primary = {id:'xwkb9quljkzd',name:'main',kind:'postgresql',production:true,state:'ready',ready:true,deleted_at:null,deletion_protected:true};
const backup = {id:env.BACKUP_ID,database_branch:primary,started_at:'2026-12-10T07:46:05.460Z',completed_at:'2026-12-10T07:48:09.362Z',
  expires_at:'2026-12-12T07:46:04.983Z',protected:false,state:'success',deleted_at:null};
const db = '/organizations/lythaus/databases/lythaus-new-core';
const tokenPath = '/organizations/lythaus/service-tokens/rcthyk45r5cd';
function fixture() {
  const responses = new Map([[db,{id:'87dbkhprjh30',name:'lythaus-new-core',kind:'postgresql'}],[db+'/branches/main',structuredClone(primary)],
    [db+'/branches/main/backups/'+env.BACKUP_ID,structuredClone(backup)]]);
  const calls=[];
  return {responses,calls,args:{backupId:env.BACKUP_ID,windowEnd:env.WINDOW_END,lookupToken:'rcthyk45r5cd:fixture',now,
    readPolicy:async p=>{assert.ok([tokenPath,tokenPath+'/grants?page=1&per_page=100'].includes(p));return p===tokenPath?token():page();},
    readAsToken:async p=>{calls.push(p);return responses.get(p);}}};
}
test('only the private recovery credential performs the three target reads',async()=>{
  const f=fixture();
  await inspectTokenPolicy(f.args.readPolicy,f.args.windowEnd);
  await assert.rejects(inspectTokenPolicy(f.args.readPolicy,'2027-01-02T00:00:00Z'),/token_lifetime/);
  const receipt=await inspectRecoveryReader(f.args);
  assert.deepEqual(f.calls,[...f.responses.keys()]);
  assert.deepEqual([receipt.branchProtected,receipt.backupProtected,receipt.freshThroughWindow,receipt.restoreAuthorized],[true,false,true,false]);
  assert.ok(!JSON.stringify(receipt).includes(':fixture'));
});
test('identity, freshness, deleted backup and unverified expiry cannot pass as proof',async()=>{
  for(const mutate of [f=>{f.args.lookupToken='incorrect:fixture';},f=>{f.responses.get(db).id='hzhe0cbn6rxi';},
    f=>{f.responses.get(db+'/branches/main').id='vqa2g2xc9wsl';},f=>{f.responses.get([...f.responses.keys()].at(-1)).deleted_at='today';},
    f=>{f.responses.get([...f.responses.keys()].at(-1)).started_at=undefined;}]) {
    const f=fixture();mutate(f);await assert.rejects(inspectRecoveryReader(f.args));
  }
  const f=fixture();f.args.windowEnd='2026-12-11T09:00:00.000Z';
  assert.equal((await inspectRecoveryReader(f.args)).freshThroughWindow,false);
});
test('policy rejects missing, wrong, extra, bulk and unresolved grant descriptions',()=>{
  const grouped={...scope,accesses:keys.map(access=>({access}))};
  verifyLookupPolicy({...token(),service_token_accesses:[]},{...page(),data:[grouped]});
  for(const mutate of [t=>{t.service_token_accesses=[];},t=>{t.service_token_accesses[0].resource_id='hzhe0cbn6rxi';},
    t=>{t.service_token_accesses.push({...scope,access:'create_branch'});},t=>{t.service_token_accesses.push({...scope,access:'read_database'});},
    t=>{t.service_token_accesses[1]=t.service_token_accesses[0];},
    t=>{t.service_token_grants=[{}];},t=>{t.bulk_database_accesses=[{}];},t=>{t.oauth_accesses_by_resource={organization:{}};}]) {
    const x=token();mutate(x);assert.throws(()=>verifyLookupPolicy(x,page()));
  }
  assert.throws(()=>verifyLookupPolicy(token(),{...page(),next_page:2}));
  assert.throws(()=>verifyLookupPolicy(token(),{...page(),data:[{...grouped,accesses:[...grouped.accesses,{access:'delete_branch'}]}]}));
});
test('grouped grants may omit the resource only when validated direct grants confirm the scope', () => {
  const group = {resource_id: scope.resource_id, resource_type: 'Database', accesses: keys};
  const detail = {...token(), service_token_grants: [group]};
  const listing = {...page(), data: [group]};
  verifyLookupPolicy(detail, listing);
  verifyLookupPolicy(detail, {...listing, data: [{...group, accesses: keys.map(access => ({access}))}]});
  assert.throws(() => verifyLookupPolicy({...detail, service_token_accesses: []}, listing));
  assert.throws(() => verifyLookupPolicy({...detail, service_token_accesses: [{...scope, access: keys[0]}]}, listing));

  for (const change of [
    {resource_id: 'hzhe0cbn6rxi'}, {resource_type: 'Organization'}, {resource: null},
    {resource: {...scope.resource, deleted_at: '2026-12-10'}},
    {resource: {...scope.resource, name: 'lythaus-core'}}, {resource: {...scope.resource, id: 'hzhe0cbn6rxi'}},
    {accesses: ['read_branch']}, {accesses: [...keys, 'create_branch']}, {accesses: ['read_branch', 'read_branch']},
  ]) {
    const invalid = {...group, ...change};
    assert.throws(() => verifyLookupPolicy({...detail, service_token_grants: [invalid]}, listing));
    assert.throws(() => verifyLookupPolicy(detail, {...listing, data: [invalid]}));
  }
});
test('the baseline identifies the failing policy endpoint and stops before a grant window', async () => {
  const emptyToken = {...token(), service_token_accesses: []};
  for (const [failedCall, error] of [[1, /policy_token_http_404/], [2, /policy_grants_http_404/]]) {
    let calls = 0;
    const policy = reader('synthetic:fixture', async (url, options) => {
      assert.equal(options.method, 'GET');
      calls++;
      assert.equal(new URL(url).pathname, '/v1' + tokenPath + (calls === 2 ? '/grants' : ''));
      return calls === failedCall ? {ok:false, status:404} : {ok:true, json:async () => emptyToken};
    });
    await assert.rejects(verifyZeroGrants(policy, env.WINDOW_END), error);
    assert.equal(calls, failedCall);
  }
  const baseline = (t,p) => verifyZeroGrants(async path => path === tokenPath ? t : p, env.WINDOW_END);
  await baseline(emptyToken, page());
  for (const invalid of [token(), {...emptyToken,service_token_accesses:null}, {...emptyToken,service_token_grants:[{}]},
    {...emptyToken,bulk_database_accesses:[{}]}, {...emptyToken,oauth_accesses_by_resource:{}},
    {...emptyToken,id:'other'}, {...emptyToken,expires_at:'2025-01-01T00:00:00Z'}]) {
    await assert.rejects(baseline(invalid,page()));
  }
  for (const invalid of [{...page(),data:[{}]}, {...page(),next_page:2}, {...page(),total_count:1}]) {
    await assert.rejects(baseline(emptyToken,invalid));
  }
});
test('wait only on confirmed zero grants and fail on partial, excessive or missing authority', async () => {
  const emptyToken = {...token(),service_token_accesses:[]};
  async function exercise(tokens, samples = 3) {
    let reads = 0, pauses = 0;
    const read = async path => path === tokenPath ? tokens[Math.min(reads++, tokens.length - 1)] : page();
    const pause = async ms => { assert.equal(ms,5000); pauses++; };
    await inspectTokenPolicy(read,env.WINDOW_END,{samples,pause});
    return {reads,pauses};
  }
  assert.deepEqual(await exercise([emptyToken,token()]), {reads:2,pauses:1});
  await assert.rejects(exercise([emptyToken]), /lookup_grants_missing/);
  for (const wrong of [[{...scope,access:keys[0]}], [...token().service_token_accesses,{...scope,access:'create_branch'}]]) {
    await assert.rejects(exercise([{...token(),service_token_accesses:wrong}, token()]), /lookup_grants_missing_or_extra/);
  }
  await assert.rejects(inspectTokenPolicy(async () => {throw Error('unavailable');},env.WINDOW_END,
    {samples:3,pause:assert.fail}), /unavailable/);
});
test('protected review binds comment to this run, backup, main and half-hour',async()=>{
  const comment=approvalFor(env);
  const main={protected:true,commit:{sha}},runtime={id:123,head_sha:sha,repository:{id:1010752912},head_repository:{id:1010752912},
    path:workflow,head_branch:'main',event:'workflow_dispatch',actor:{id:211295889},run_attempt:1,status:'in_progress',created_at:new Date(now-300000).toISOString()};
  const review={environments:[{id:18972418184,name:'production'}],state:'approved',user:{id:211295889},comment};
  const gh=(r=review)=>async p=>p.endsWith('/approvals')?[r]:p.endsWith('main')?main:runtime;
  assert.equal(await checkReview(env,gh(),'inspect',now),comment);
  assert.equal(await checkReview(env,gh(),'baseline',now),comment);
  await assert.rejects(checkReview(env,gh({...review,comment:''}),'baseline',now),/environment_review/);
  for(const e of [{GITHUB_RUN_ATTEMPT:'2'},{GITHUB_REF_PROTECTED:'false'},{CONTROL_SHA:'f'.repeat(40)},{GITHUB_TRIGGERING_ACTOR:'other'}])
    await assert.rejects(checkReview({...env,...e},gh(),'inspect',now));
  await assert.rejects(checkReview(env,gh({...review,comment:''}),'inspect',now));
  await assert.rejects(checkReview(env,gh(),'inspect',now+1800001));
});
test('protected readback cannot upload release evidence, mutate or obtain a SQL or R2 credential',()=>{
  const source=readFileSync(workflow,'utf8'), parsed=parse(source);
  assert.deepEqual(parsed.on.workflow_dispatch.inputs.operation.options,['verify-reader']);
  assert.equal(parsed.jobs.credential.environment,'production');
  assert.deepEqual([...source.matchAll(/secrets\.([A-Z_]+)/g)].map(x=>x[1]),['PLANETSCALE_API_TOKEN','PLANETSCALE_API_TOKEN','PLANETSCALE_RESTORE_API_TOKEN']);
  assert.doesNotMatch(source,/upload-artifact|workflow_call|contents: write|pg_restore|DATABASE_URL/);
});

function witnessFixture(phase) {
  const created=now-60000;
  const direct=phase==='baseline'?[]:token().service_token_accesses;
  const full={...token(),service_token_accesses:direct};
  const apiDetail={id:full.id,expires_at:full.expires_at,service_token_accesses:direct};
  const listing=page(), comments=[], providerReads=[], runnerReads=[];
  const ownerUser={type:'User',id:211295889};
  const makeComment=body=>({body,user:ownerUser,commit_id:sha,path:null,
    created_at:new Date(now).toISOString(),updated_at:new Date(now).toISOString()});
  const baseline='Verify the policy reader sees zero grants on the restore token';
  const policy='Verify the two temporary database-scoped grants';
  const steps=[{name:baseline,status:phase==='baseline'?'in_progress':'completed',conclusion:phase==='policy'?'success':null},
    {name:policy,status:phase==='policy'?'in_progress':'queued'}];
  const get=async path=>{
    if(path==='/commits/'+sha+'/comments?per_page=100')return comments;
    if(path==='/branches/main')return {protected:true,commit:{sha}};
    if(path==='/actions/runs/123/jobs')return {jobs:[{name:'Verify the stored recovery token against new-core',status:'in_progress',steps}]};
    if(path==='/actions/runs/123/approvals')return [{state:'approved',user:ownerUser,comment:approvalFor(env),
      environments:[{id:18972418184,name:'production'}]}];
    assert.equal(path,'/actions/runs/123');
    return {id:123,head_sha:sha,repository:{id:1010752912},head_repository:{id:1010752912},
      path:workflow,head_branch:'main',event:'workflow_dispatch',actor:ownerUser,run_attempt:1,status:'in_progress',
      created_at:new Date(created).toISOString()};
  };
  const operatorGet=async path=>{
    if(path==='/user')return {type:'User',id:'9sl4mz8x79b2'};
    if(path==='/organizations/lythaus/members')return {data:[{user:{id:'9sl4mz8x79b2'},role:'admin'}]};
    providerReads.push(path);
    if(path===tokenPath)return full;
    assert.equal(path,tokenPath+'/grants?page=1&per_page=100');return listing;
  };
  const post=async(path,body)=>{assert.equal(path,'/commits/'+sha+'/comments');comments.push(makeComment(body));};
  const args={env,phase,get,operatorGet,post,checkout:sha,clock:()=>now};
  const gate={env,phase,get,created,readPolicy:async(path,label)=>{
    assert.equal(path,tokenPath);assert.equal(label,'policy_token');runnerReads.push(path);return apiDetail;
  },clock:()=>now,pause:assert.fail,samples:1};
  return {args,gate,created,full,apiDetail,listing,comments,makeComment,providerReads,runnerReads,steps};
}

for(const phase of ['baseline','policy'])test('operator and protected reader independently qualify '+phase,async()=>{
  const f=witnessFixture(phase);
  await assert.rejects(verifyWitnessedPolicy(f.gate),/operator_witness_missing/);
  assert.equal(await publishWitness(f.args),'WITNESS_VERIFIED');
  await verifyWitnessedPolicy(f.gate);
  assert.equal(await publishWitness(f.args),'EXISTING_WITNESS_VERIFIED');
  assert.equal(f.comments.length,1);
  assert.deepEqual(f.providerReads,[tokenPath,tokenPath+'/grants?page=1&per_page=100']);
  assert.deepEqual(f.runnerReads,[tokenPath,tokenPath]);
  assert.doesNotMatch(f.comments[0].body,/api\.planetscale|:fixture|9sl4mz8x79b2/);
});

test('comments cannot cross approvals, phases, principals, timestamps or sources',()=>{
  const f=witnessFixture('baseline');
  const c=f.makeComment(witnessBody(env,'baseline',new Date(now).toISOString()));
  const verify=(arr,e=env,p='baseline',time=now)=>hasFreshWitness(arr,e,p,f.created,time);
  assert.equal(verify([c]),true);
  for(const change of [{GITHUB_RUN_ID:'124'},{BACKUP_ID:'bbbbbbbbbbbb'},{WINDOW_END:'2026-12-10T20:00:00.000Z'},
    {CONTROL_SHA:'b'.repeat(40),GITHUB_SHA:'b'.repeat(40),GITHUB_WORKFLOW_SHA:'b'.repeat(40)}])assert.equal(verify([c],{...env,...change}),false);
  assert.equal(verify([c],env,'policy'),false);
  assert.equal(verify([{...c,user:{id:22,type:'User'}}]),false);
  for(const change of [{commit_id:'b'.repeat(40)},{path:'x'},{user:{id:211295889,type:'Bot'}},
    {updated_at:new Date(now+1000).toISOString()},{body:c.body+' edited'},{created_at:'no-date',updated_at:'no-date'}]) {
    assert.throws(()=>verify([{...c,...change}]));
  }
  assert.throws(()=>verify([c,c]));assert.throws(()=>verify(Array(100).fill(c)));
  assert.throws(()=>verify([c],env,'baseline',now+120001));
});

test('missing or contradictory authority never admits lookup; ambiguous posting is reconciled once',async()=>{
  for(const change of [{service_token_accesses:null},{bulk_database_accesses:null},{bulk_database_accesses:[{}]},
    {oauth_accesses_by_resource:{}},{service_token_grants:[{}]},{id:'other'},{expires_at:'invalid'},
    {service_token_accesses:[{...scope,access:'create_branch'}]}]){
    const f=witnessFixture('baseline');
    assert.throws(()=>protectedTokenState({...f.apiDetail,...change},env.WINDOW_END));
  }
  for(const change of [f=>{f.listing.next_page=2;},f=>{delete f.full.bulk_database_accesses;},
    f=>{f.full.bulk_database_accesses=[{}];},f=>{f.steps[0].status='completed';}]){
    const f=witnessFixture('baseline');change(f);await assert.rejects(publishWitness(f.args));assert.equal(f.comments.length,0);
  }
  const f=witnessFixture('policy');
  let posts=0;
  const post=async (...args)=>{posts++;await f.args.post(...args);throw Error('reply lost');};
  await publishWitness({...f.args,post});assert.equal(posts,1);
  f.apiDetail.service_token_accesses=[];await assert.rejects(verifyWitnessedPolicy(f.gate),/disagree/);
  await assert.rejects(verifyWitnessedPolicy({...f.gate,readPolicy:()=>{throw Error('unavailable');}}),/unavailable/);
  const absent=witnessFixture('baseline');let attempts=0;
  await assert.rejects(publishWitness({...absent.args,post:()=>{attempts++;throw Error('unknown');}}),/do_not_retry/);
  assert.equal(attempts,1);
});

test('operator evidence cannot outlive the run, a slow token read or the full-grant readback',async()=>{
  const f=witnessFixture('baseline');
  await publishWitness(f.args);
  let time=now;
  const slowRead=async (...args)=>{time+=121000;return f.gate.readPolicy(...args);};
  await assert.rejects(verifyWitnessedPolicy({...f.gate,clock:()=>time,readPolicy:slowRead}),/invalid_operator_witness/);
  time=f.created+1800001;
  await assert.rejects(verifyWitnessedPolicy({...f.gate,clock:()=>time,readPolicy:assert.fail}),/stale_run/);
  const other=witnessFixture('policy');
  await assert.rejects(publishWitness({...other.args,operatorGet:path=>path==='/user'
    ? {type:'ServiceToken',id:'9sl4mz8x79b2'} : other.args.operatorGet(path)}),/operator/);
  other.listing.data=[{...scope,accesses:[...keys,'write_backups']}];
  await assert.rejects(publishWitness(other.args),/lookup_grants_missing_or_extra/);
  assert.equal(other.comments.length,0);
});
