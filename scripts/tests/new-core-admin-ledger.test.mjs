import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import YAML from 'yaml';
import { expectedOrigin } from '../ci/new-core-admin-hyperdrive-inventory.mjs';
import { SCHEMA_SHA } from '../ci/lythaus-new-core-secret-preflight.mjs';
import { REPO as repo } from '../ci/jobs-session-executor.mjs';
import { canonicalReleaseSchemaContract } from '../ci/product-integrity-schema-contract.mjs';
import { checkSql, transactionSql } from '../ci/new-core-admin-ledger-sql.mjs';
import { packet,grant,recipient,review,target } from '../ci/new-core-admin-ledger.mjs';

const file='.github/workflows/new-core-admin-ledger.yml';
test('only a fresh reviewed owner run on exact protected main can invoke',async()=>{
  const sha='a'.repeat(40), owner=repo.split('/')[0], actor={id:211295889};
  const env={REQUESTED_PACKET:packet,GITHUB_ACTIONS:'true',GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_REPOSITORY:repo,
    GITHUB_REPOSITORY_ID:'1010752912',GITHUB_REF:'refs/heads/main',GITHUB_REF_PROTECTED:'true',GITHUB_RUN_ATTEMPT:'1',
    GITHUB_ACTOR:owner,GITHUB_ACTOR_ID:String(actor.id),GITHUB_TRIGGERING_ACTOR:owner,GITHUB_SHA:sha,
    REQUESTED_CONTROL_SHA:sha,REQUESTED_SCHEMA_SHA:SCHEMA_SHA,REQUESTED_TARGET:'lythaus/lythaus-new-core/main',
    GITHUB_RUN_ID:'123',GITHUB_JOB:'apply',GITHUB_WORKFLOW_REF:repo+'/'+file+'@refs/heads/main',GITHUB_WORKFLOW_SHA:sha};
  const run={id:123,path:file,head_branch:'main',head_sha:sha,event:'workflow_dispatch',repository:{id:1010752912},
    actor,triggering_actor:actor,run_attempt:1,status:'in_progress',created_at:new Date(Date.now()-1000).toISOString()};
  const read=async p=>p.startsWith('/git/')?{ref:'refs/heads/main',object:{sha}}:run;
  const gate=async()=>({existing_owner_review_gate_verified:true,owner_approval_recorded:true});
  const comment=await review(env,read,gate);
  assert.ok(comment.includes('GRANT SELECT (version, checksum)') && comment.endsWith(packet));
  for(const change of [{REQUESTED_PACKET:'changed'},{GITHUB_SHA:'f'.repeat(40)},{GITHUB_RUN_ATTEMPT:'2'},
    {GITHUB_JOB:'other'},{GITHUB_WORKFLOW_REF:'wrong'},{GITHUB_REF_PROTECTED:'false'}])
    await assert.rejects(review({...env,...change},read,gate));
  await assert.rejects(review(env,read,async()=>({existing_owner_review_gate_verified:true})));
  run.created_at=new Date(Date.now()-1800000).toISOString();
  await assert.rejects(review(env,read,gate));
});

test('owner authority and actual Admin credentials never share a step',()=>{
  const wf=YAML.parse(readFileSync(file,'utf8'));
  assert.deepEqual(Object.keys(wf.on),['workflow_dispatch']);
  assert.equal(wf.jobs.apply.environment,'production');
  const activity=wf.jobs.apply.steps.filter(s=>s.env?.LEDGER_DATABASE_URL);
  assert.deepEqual(activity.map(s=>s.run.split(' ').at(-1)),['before','apply','after']);
  for(const [i,s] of activity.entries()) {
    assert.ok(s.env.LEDGER_DATABASE_URL.includes(i===1?'NEW_CORE_MIGRATION_DATABASE_URL':'NEW_CORE_PRODUCTION_ADMIN_DATABASE_URL'));
    assert.ok(!s.run.includes('inputs.'));
  }
  assert.ok(!JSON.stringify(wf.jobs.plan).includes('secrets.'));
  assert.match(activity[2].if,/steps.before.outcome/);
});

test('fixed origin, branch, role and logical database',()=>{
  const raw=role=>'postgresql://'+role+'.xwkb9quljkzd:fixture@'+expectedOrigin.host+':5432/postgres?sslmode=verify-full';
  const owner=raw('lythaus_migrations'),admin=raw('pscale_api_llz7lfnin3rf');
  target(admin,'after');target(owner,'apply');
  assert.throws(()=>target(owner,'before'));
  for(const url of [admin,owner.replace('5432','6432'),owner.replace('xwkb9quljkzd','other'),
    owner.replace(expectedOrigin.host,'other.invalid'),owner.replace('/postgres?','/other?')])
    assert.throws(()=>target(url,'apply'));
});

test('exact transaction once only after ready and a second review',async()=>{
  for(const state of ['READY','VERIFIED','STOP_DRIFT','expired','lost']) {
    let sends=0,checked=false;
    const client={query:async sql=>{
      if(sql===checkSql) return {rows:[{state:['expired','lost'].includes(state)?'READY':state}]};
      if(sql===transactionSql) {
        assert.ok(checked);
        sends++;
        if(state==='lost') throw Error('lost');
        return [{command:'COMMIT'}];
      }
    }};
    const run=()=>grant(client,async()=>{if(state==='expired') throw Error();checked=true;});
    if(state==='READY') assert.equal(await run(),'GRANT_SUBMITTED');
    else await assert.rejects(run());
    assert.equal(sends,['READY','lost'].includes(state)?1:0);
  }
});

test('require real initial denial and all 22 exact checksums after',async()=>{
  const expected=canonicalReleaseSchemaContract({committedOnly:true}).migrations;
  for(const state of ['before','after','no_denial','changed','missing','network','wrong_role']) {
    const client={query:async sql=>{
      if(sql.includes(' AS ok')) return {rows:[{ok:state!=='wrong_role'}]};
      if(sql.includes('LIMIT 0') && state!=='no_denial') throw Object.assign(Error(),{code:state==='network'?'08001':'42501'});
      return {rows:state==='changed'?expected.slice().reverse():state==='missing'?expected.slice(1):expected};
    }};
    const run=()=>recipient(client,!['before','no_denial','network'].includes(state),expected);
    if(['before','after'].includes(state)) assert.match(await run(),/VERIFIED$/);
    else await assert.rejects(run());
  }
});
