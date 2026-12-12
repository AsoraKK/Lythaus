import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import YAML from 'yaml';
import {SCHEMA_SHA} from '../ci/lythaus-new-core-secret-preflight.mjs';
import {branchQualifiedDatabaseTarget} from '../ci/planetscale-0021-target-identity.mjs';
import {TARGET} from '../ci/lythaus-new-core-isolation-review.mjs';
import {receipt,forecastSha256,viewControl} from '../ci/new-core-coordinator-view-control.mjs';
import {runViewStep} from '../ci/new-core-coordinator-view-install.mjs';
import {forecastDigest} from '../ci/new-core-coordinator-view-readback.mjs';
import pins from '../../database/planetscale/verification/new-core-production-service-memberships.json' with {type:'json'};

const path='.github/workflows/new-core-coordinator-views.yml';
const owner={id:211295889};
const sha='b'.repeat(40),sourceSha='4ed814d30ed49aa60fdb14aa49f7df7bd8b2c508';
const comment='Approve six new-core coordinator views and 76 privileges on the empty group only at '+sha
  +' run 101 forecast '+forecastSha256;
const repo=new URL('https://github.com/AsoraKK/Lythaus/').pathname.slice(1,-1);
const ownerLogin=repo.split('/')[0];

function fixture(mode) {
  const env={GITHUB_ACTIONS:'true',GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_REPOSITORY:repo,
    GITHUB_REPOSITORY_ID:'1010752912',GITHUB_REF:'refs/heads/main',GITHUB_REF_PROTECTED:'true',
    GITHUB_RUN_ATTEMPT:'1',GITHUB_ACTOR:ownerLogin,GITHUB_ACTOR_ID:String(owner.id),GITHUB_TRIGGERING_ACTOR:ownerLogin,
    GITHUB_SHA:sha,REQUESTED_CONTROL_SHA:sha,REQUESTED_SCHEMA_SHA:SCHEMA_SHA,REQUESTED_TARGET:'lythaus/lythaus-new-core/main',
    GITHUB_RUN_ID:'101',GITHUB_WORKFLOW_SHA:sha,GITHUB_WORKFLOW_REF:repo+'/'+path+'@refs/heads/main',
    GITHUB_JOB:mode==='plan'?'plan':'install',REQUESTED_PACKET:receipt.packetSha256,
    REQUESTED_FORECAST:forecastSha256,CONFIRM_VIEWS:'true'};
  const current={id:101,repository:{id:1010752912},path,head_branch:'main',head_sha:sha,event:'workflow_dispatch',
    run_attempt:1,actor:owner,triggering_actor:owner,created_at:'2026-12-12T20:00:00Z',status:'in_progress'};
  const prior={...current,id:49016778554,path:'.github/workflows/lythaus-new-core-secret-preflight.yml',
    head_sha:sourceSha,status:'completed',conclusion:'success'};
  const job={id:150768711788,run_id:prior.id,head_sha:sourceSha,run_attempt:1,status:'completed',conclusion:'success',
    name:'Forecast the six coordinator views without changing privileges',steps:[
      {name:'Verify recorded owner review and main before credential injection',conclusion:'success'},
      {name:'Inspect the catalog through the existing read-only migration session',conclusion:'success'}]};
  const decisions=[{state:'approved',user:owner,comment:'Forecast new-core coordinator views read-only at 4ed814d30ed49aa60fdb14aa49f7df7bd8b2c508 run 49016778554',
    environments:[{id:18972418184,name:'production'}]}];
  const ref={ref:'refs/heads/main',object:{sha}};
  const map={'/git/ref/heads/main':ref,'/actions/runs/101':current,'/actions/runs/49016778554':prior,
    '/actions/jobs/150768711788':job,'/actions/runs/49016778554/approvals':decisions};
  const f={env,prior,job,current,decisions,ref,elapsed:0,approval:comment};
  f.run=()=>viewControl(env,mode,{read:async key=>map[key],now:()=>Date.parse(current.created_at)+f.elapsed,
    gate:async options=>{
      assert.equal(options.environmentId,18972418184);
      assert.equal(options.requireApproval,mode!=='plan');
      return {existing_owner_review_gate_verified:true,owner_approval_recorded:f.approval===options.approvalComment};
    }});
  return f;
}

test('the signed-in summary is pinned to the reviewed forecast, membership and original service ACLs',()=>{
  assert.equal(forecastDigest(receipt),'71b98b72baafcf2eab055a6150f29d38fdcd39a26a626e682ae96c2d3512b927');
  assert.equal(receipt.ordinarySlots,22);
  for (const pin of pins) {
    const label=pin.group.slice('lythaus_'.length);
    assert.equal(receipt.roles[label].graph,pin.forecastGraphSha256);
    if (label!=='runtime') assert.equal(receipt.roles[label].before,pin.classAclSha256);
  }
  const values=Object.values(receipt.roles).flatMap(pin=>Object.values(pin));
  assert.equal(new Set(values).size,19);
  assert.equal(createHash('sha256').update(JSON.stringify(receipt)).digest('hex'),forecastSha256);
});

test('every step checks protected main, the original production decision and a fresh 30 minute window',async()=>{
  for(const mode of ['plan','review','apply','after']){
    const f=fixture(mode);
    const result=await f.run();
    assert.equal(result.comment,comment);
    assert.equal(result.expires,'2026-12-12T20:30:00.000Z');
    f.elapsed=1799999;
    assert.equal(result.withinWindow(),true);
    f.elapsed++;
    assert.equal(result.withinWindow(),false);
    await assert.rejects(f.run(),/source_or_window_changed/);
    for(const change of [
      f=>f.env.GITHUB_REF_PROTECTED='false',f=>f.env.GITHUB_RUN_ATTEMPT='2',f=>f.env.CONFIRM_VIEWS='false',
      f=>f.env.REQUESTED_PACKET='x',f=>f.env.REQUESTED_TARGET='lythaus/lythaus-core/main',f=>f.env.REQUESTED_FORECAST='x',
      f=>f.env.GITHUB_WORKFLOW_SHA=sourceSha,f=>f.env.GITHUB_JOB='other',f=>f.env.GITHUB_WORKFLOW_REF='other',
      f=>f.elapsed=-1,f=>f.ref.object.sha=sourceSha,f=>f.current.status='waiting',f=>f.current.path='other',
      f=>f.prior.run_attempt++,f=>f.prior.actor={id:0},f=>f.prior.conclusion='cancelled',f=>f.prior.head_sha=sha,
      f=>f.job.run_id=101,f=>f.job.run_attempt++,f=>f.job.steps[1].conclusion='skipped',f=>f.job.steps.shift(),
      f=>f.decisions[0].user={id:0},f=>f.decisions[0].comment=comment,f=>f.decisions[0].environments[0].id=9,
      f=>f.decisions.push(f.decisions[0])
    ]) {
      const changed=fixture(mode);
      change(changed);
      await assert.rejects(changed.run());
    }
    if(mode!=='plan'){
      const wrong=fixture(mode);
      wrong.approval=wrong.decisions[0].comment;
      await assert.rejects(wrong.run(),/owner_review_not_recorded/);
    }
  }
});

function connection(mode){
  const f=fixture(mode),seen=[];
  const env={...f.env,PLANETSCALE_API_TOKEN:'fixture:fake',
    LYTHAUS_NEW_CORE_MIGRATION_DATABASE_URL:'postgresql://lythaus_migrations.xwkb9quljkzd:fake@fixture.invalid/postgres?sslmode=verify-full'};
  const id=receipt.roleId,base='pscale_api_'+id;
  const branch={id:TARGET.branch,name:'main',production:true,ready:true};
  const role={branch,id,name:'lythaus-production-auth-acceptance',base_username:base,username:base+'.'+TARGET.branch,
    database_name:'postgres',ready:true,default:false,expired:false,with_replication:false,ttl:0,
    inherited_roles:[],expires_at:null,disabled_at:null,dropped_at:null,drop_failed:null,deleted_at:null};
  const result={status:mode==='apply'?'COORDINATOR_VIEWS_COMMITTED_WITHOUT_MEMBERSHIP':'COORDINATOR_VIEWS_VERIFIED_WITHOUT_MEMBERSHIP',
    roleId:id,packetSha256:receipt.packetSha256,forecastSha256,groups:6,views:6,coordinatorGrants:76,serviceMembership:false};
  const deps={
    verify:async(e,m)=>{assert.equal(e,env);assert.equal(m,mode);seen.push('review');return f.run();},
    fetchImpl:async(url,options)=>{
      assert.equal(options.method,'GET');
      assert.equal(options.redirect,'error');
      assert.equal(options.headers.Authorization,env.PLANETSCALE_API_TOKEN);
      const records=new Map([['',{id:'87dbkhprjh30',name:'lythaus-new-core',kind:'postgresql'}],
        ['/branches/main',branch],['/branches/main/roles/'+id,role]]);
      const record=records.get(url.split('/databases/lythaus-new-core')[1]);
      assert.ok(record);
      if(record===role) seen.push('role');
      return {status:200,url,json:async()=>record};
    },
    parse:raw=>({...branchQualifiedDatabaseTarget(raw),originFingerprint:TARGET.origin}),
    createClient:config=>{
      assert.equal(config.ssl.rejectUnauthorized,true);
      assert.equal(config.statement_timeout,15000);
      return {connection:{stream:{}},connect:async()=>seen.push('connect'),end:async()=>seen.push('close')};
    },
    verifyPeer:(_stream,host)=>{assert.equal(host,'fixture.invalid');seen.push('tls');},
    commit:async(_client,control,review)=>{
      assert.equal(review,receipt);
      assert.equal(await control.recheck(),true);
      seen.push('commit');
      return result;
    },
    observe:async(e,inspect)=>{assert.equal(env,e);seen.push('read-only');return inspect({});},
    readback:async(_client,review)=>{assert.equal(review,receipt);seen.push('readback');return result;}
  };
  return {env,role,f,deps,seen,result,run:()=>runViewStep(env,mode,deps)};
}

test('check the real provider validator, scoped TLS session and independent readback',async()=>{
  for(const mode of ['apply','after']){
    const ok=connection(mode);
    const actual=await ok.run();
    assert.equal(actual.status,ok.result.status);
    assert.equal(actual.forecastSha256,forecastSha256);
    assert.deepEqual(ok.seen,mode==='apply'?['review','role','connect','tls','review','role','commit','close']:
      ['review','role','read-only','readback','review','role']);
    for(const mutate of [
      x=>x.f.approval='',x=>x.role.inherited_roles=['postgres'],x=>x.role.expired=true,x=>x.role.with_replication=true,
      x=>x.role.name='lythaus-production-admin',x=>x.env.SERVICE_DATABASE_URL='unrelated',
      x=>x.env.LYTHAUS_NEW_CORE_MIGRATION_DATABASE_URL=x.env.LYTHAUS_NEW_CORE_MIGRATION_DATABASE_URL.replace('verify-full','require'),
      x=>x.env.LYTHAUS_NEW_CORE_MIGRATION_DATABASE_URL=x.env.LYTHAUS_NEW_CORE_MIGRATION_DATABASE_URL.replace('lythaus_migrations','postgres')
    ]){
      const changed=connection(mode);
      mutate(changed);
      await assert.rejects(changed.run());
      assert.equal(changed.seen.some(s=>['connect','commit','read-only'].includes(s)),false);
    }
    const extra=connection(mode);
    extra.result.serviceMembership=true;
    await assert.rejects(extra.run(),/readback_mismatch/);
  }
  const lost=connection('apply');
  lost.deps.verifyPeer=()=>{throw Error('tls');};
  await assert.rejects(lost.run(),/tls/);
  assert.deepEqual(lost.seen.slice(-2),['connect','close']);
  const drift=connection('apply');
  drift.deps.verifyPeer=()=>{drift.role.inherited_roles=['postgres'];};
  await assert.rejects(drift.run(),/provider_changed/);
  assert.ok(!drift.seen.includes('commit'));
});

test('the workflow exposes only the migration and provider credentials after review and never on a skipped step',()=>{
  const raw=readFileSync(new URL('../../'+path,import.meta.url),'utf8');
  const wf=YAML.parse(raw);
  assert.deepEqual(Object.keys(wf.on),['workflow_dispatch']);
  assert.deepEqual(Object.keys(wf.jobs),['plan','install']);
  assert.deepEqual(wf.permissions,{contents:'read',actions:'read'});
  assert.deepEqual(wf.concurrency,{group:'lythaus-new-core-schema-only','cancel-in-progress':false});
  assert.equal(wf.on.workflow_dispatch.inputs.confirm_views.default,false);
  assert.equal(wf.jobs.install.environment,'production');
  assert.equal(wf.jobs.install.needs,'plan');
  const steps=wf.jobs.install.steps;
  assert.doesNotMatch(JSON.stringify([wf.jobs.plan,steps.slice(0,-2)]),/secrets\./);
  assert.equal(steps.at(-3).run,'node scripts/ci/new-core-coordinator-view-control.mjs review');
  assert.equal(steps.at(-2).run,'node scripts/ci/new-core-coordinator-view-install.mjs apply');
  assert.equal(steps.at(-1).run,'node scripts/ci/new-core-coordinator-view-install.mjs after');
  assert.match(steps.at(-1).if,/steps.install.outcome == 'failure'/);
  assert.deepEqual([...raw.matchAll(/secrets\.(\w+)/g)].map(m=>m[1]),
    ['PLANETSCALE_API_TOKEN','LYTHAUS_NEW_CORE_MIGRATION_DATABASE_URL','PLANETSCALE_API_TOKEN','LYTHAUS_NEW_CORE_MIGRATION_DATABASE_URL']);
});
