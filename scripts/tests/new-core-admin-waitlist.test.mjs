import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import YAML from 'yaml';
import { SCHEMA_SHA } from '../ci/lythaus-new-core-secret-preflight.mjs';
import { REPO as repo } from '../ci/jobs-session-executor.mjs';
import { checkSql, transactionSql } from '../ci/new-core-admin-waitlist-sql.mjs';
import { packet,review } from '../ci/new-core-admin-waitlist.mjs';

const file='.github/workflows/new-core-admin-waitlist.yml';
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
  assert.ok(comment.includes('waitlist GRANT packet (marketing USAGE, 10 SELECT, 5 UPDATE, 8 audit INSERT) TO lythaus_production_admin'));
  assert.ok(comment.endsWith(packet) && !comment.includes('schema_migrations'));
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


test('waitlist packet is independent of ledger authority and grants only the reviewed columns',()=>{
  assert.equal(packet,'6a3e05b7b44906716d6577d48e5e5f77d4dd61e86c8a5bb1c9640823fbf8b80f');
  assert.doesNotMatch(checkSql,/;|\bGRANT SELECT\b/);
  assert.doesNotMatch(transactionSql,/\b(?:ALTER|REVOKE|INSERT INTO|SET ROLE|EXECUTE IMMEDIATE)\b/i);
  assert.deepEqual(transactionSql.match(/^ +GRANT .*;/gm).map(line=>line.trim()),[
    'GRANT USAGE ON SCHEMA marketing TO lythaus_production_admin;',
    'GRANT SELECT (id, email_ciphertext, encryption_key_version, status, source, created_at, retention_hold, invited_at, converted_at, purge_after) ON marketing.waitlist_signups TO lythaus_production_admin;',
    'GRANT UPDATE (status, updated_at, invited_at, converted_at, purge_after) ON marketing.waitlist_signups TO lythaus_production_admin;',
    'GRANT INSERT (id, actor_id, action, target_type, target_id, reason_code, correlation_id, metadata) ON system.audit_events TO lythaus_production_admin;',
  ]);
});
