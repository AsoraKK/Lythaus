import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';
import {approval,sha256} from '../private-beta/control.mjs';
import {originalPage,originalPublic} from '../private-beta/placement.mjs';
import {activate,candidateFor,close,priorReceipt,priorRelease,receiptTag} from '../private-beta/release.mjs';

const env={GITHUB_SHA:'f'.repeat(40),GITHUB_RUN_ID:'123',BETA_OPERATION:'activate'};
const names=['owner@example.invalid'];
const stop={...env,GITHUB_RUN_ID:'124',BETA_OPERATION:'close',BETA_OPEN_RUN:'123'};
const info={sha:env.GITHUB_SHA,run:env.GITHUB_RUN_ID,prior:originalPublic.deployment,previousPage:originalPage,
  publicRegistration:false,readOnly:true,count:1,ui:{run:env.GITHUB_RUN_ID,sha:env.GITHUB_SHA},approval:approval(env),
  stage:{id:randomUUID(),module:'1'.repeat(64),workerId:originalPublic.workerId,settings:originalPublic.settings,
    status:'VERIFIED_UNDEPLOYED'}};
const page={id:randomUUID(),sha:info.sha};
info.roster=sha256(info.stage.id+':'+JSON.stringify(names));

function fixture() {
  const state={page:originalPage,version:originalPublic.id,id:info.prior,changes:[],checks:0,tag:'Lythaus reader beta '+info.run};
  const api=async name=>{
    if(name==='app_page') return {canonical_deployment:{id:state.page.id,latest_stage:{status:'success'},
      deployment_trigger:{metadata:{commit_hash:state.page.sha,commit_message:state.tag}}}};
    assert.equal(name,'latest');
    return {deployments:[{id:state.id,versions:[{version_id:state.version,percentage:100}]}]};
  };
  const deps={
    inspect:async(_,worker,expected)=>{
      assert.equal(state.id,worker.deployment);
      assert.equal(state.version,worker.closedParent?originalPublic.id:worker.id);
      assert.deepEqual(state.page,expected);
      return {hosts:[]};
    },
    closed:async()=>{},authorize:async()=>{},verify:async()=>{},deny:async()=>{},
    live:async()=>state.id,
    boundary:async()=>{state.checks++;return {team:'fixture.cloudflareaccess.com',audience:'2'.repeat(64),names};},
    publish:async()=>{state.changes.push('page');state.page=page;return page;},
    restore:async()=>{assert.equal(state.version,originalPublic.id);state.changes.push('restore');state.page=originalPage;},
    post:async(path,body)=>{
      assert.match(path,/\/workers\/scripts\/[^/]+\/deployments$/);
      assert.equal(body.versions.length,1);
      assert.equal(body.versions[0].percentage,100);
      state.version=body.versions[0].version_id;
      state.changes.push(state.version);
      return state.id=randomUUID();
    },
  };
  return {api,state,deps};
}

test('reject a different approval, build, page, binding set, expiry or access mode',()=>{
  assert.deepEqual(candidateFor(env,info),info.stage);
  for(const patch of [{run:'102'},{sha:'a'.repeat(40)},{previousPage:page},{approval:'open'},{prior:''},
    {readOnly:false},{publicRegistration:true},{count:51},{expiresAt:new Date().toISOString()},
    {expiresAt:new Date(Date.now()+172800000).toISOString()},
    ...[{settings:'other'},{workerId:'other'},{id:originalPublic.id},{module:originalPublic.module},{status:'uploaded'}]
      .map(p=>({stage:{...info.stage,...p}}))]) assert.throws(()=>candidateFor(env,{...info,...patch}));
});

test('stage the page under closed access, activate, close API before page and tolerate repeat close',async()=>{
  const {api,state,deps}=fixture();
  await activate(env,api,info,deps);
  assert.equal(state.checks,3);
  assert.deepEqual(state.changes,['page',info.stage.id]);
  await close(stop,api,info,deps);
  await close(stop,api,info,deps);
  assert.deepEqual(state.changes,['page',info.stage.id,originalPublic.id,'restore']);
});

test('failed source verification makes no live change',async()=>{
  const {api,state,deps}=fixture();
  deps.verify=async()=>{throw Error('mismatch');};
  await assert.rejects(activate(env,api,info,deps),/mismatch/);
  assert.deepEqual(state.changes,[]);
});

test('loss of approval or invitation drift after Pages publication restores the app without opening',async()=>{
  for(const key of ['authorize','boundary']) {
    const {api,state,deps}=fixture();
    let times=0;
    deps[key]=async()=>{if(times++) throw Error('changed');return {team:'test',names};};
    await assert.rejects(activate(env,api,info,deps),/original_restored/);
    assert.deepEqual(state.changes,['page','restore']);
  }
});

test('lost Pages acknowledgement, lost Worker acknowledgement and denied post-check roll back once',async()=>{
  for(const key of ['publish','post','deny']) {
    const {api,state,deps}=fixture();
    const fn=deps[key];
    let times=0;
    deps[key]=async(...args)=>{
      const result=await fn(...args);
      if(++times===(key==='deny'?3:1)) throw Error('lost');
      return result;
    };
    await assert.rejects(activate(env,api,info,deps),/original_restored/);
    assert.deepEqual(state.changes,key==='publish'?['page','restore']:['page',info.stage.id,originalPublic.id,'restore']);
  }
});

test('a different Pages run, changed deployment, or unrelated Worker cannot be rolled back',async()=>{
  for(const change of ['version','tag','race']) {
    const {api,state,deps}=fixture();
    await activate(env,api,info,deps);
    if(change==='race') deps.live=async()=>randomUUID();
    else state[change]=randomUUID();
    await assert.rejects(close(stop,api,info,deps));
    assert.deepEqual(state.changes,['page',info.stage.id]);
  }
});

test('close reads one digest-verified archive from the exact protected activation run',async()=>{
  const bytes=execFileSync('python3',['-I','-c',
    'import sys,zipfile\nwith zipfile.ZipFile(sys.stdout.buffer,"w") as z: z.writestr("private-reader.json",sys.stdin.buffer.read())'],
  {input:JSON.stringify(info)});
  const run={id:123,head_sha:info.sha,repository:{id:1010752912},actor:{id:211295889},triggering_actor:{id:211295889},
    head_branch:'main',path:'.github/workflows/private-reader-beta.yml',event:'workflow_dispatch',run_attempt:1,status:'completed'};
  const artifact={id:122,workflow_run:run,expired:false,name:'private-reader-receipt',digest:'sha256:'+sha256(bytes)};
  const read=async path=>path.includes('artifacts')?{total_count:1,artifacts:[artifact]}:run;
  assert.deepEqual(await priorReceipt(stop,read,async()=>bytes),info);
  await assert.rejects(priorReceipt(stop,read,async()=>Buffer.alloc(8)));
  artifact.expired=true;
  assert.equal(await priorReceipt(stop,read,async()=>{throw Error('expired');}),null);
  run.run_attempt=2;
  await assert.rejects(priorReceipt(stop,read,async()=>bytes));
});

test('only a matching live deployment may stand in for a retired archive',async()=>{
  assert.notEqual(receiptTag(info),receiptTag({...info,ui:{...info.ui,run:'122'}}));
  const {api,state,deps}=fixture();
  await activate(env,api,info,deps);
  assert.equal(state.version,info.stage.id);
  const read=async name=>{
    if(name==='reader_module') return {annotations:{'workers/tag':info.sha},modules:[{content_base64:'YQ=='}]};
    if(name==='latest'){
      const data=await api(name);
      data.deployments[0].annotations={'workers/message':receiptTag(info)};
      return data;
    }
    return api(name);
  };
  await assert.rejects(priorRelease(stop,read,async()=>null),/reader_retained_receipt/);
});

test('an approved invitation sync swaps only the Worker, retaining the original app until explicit closure',async()=>{
  const {api,state,deps}=fixture();
  await activate(env,api,info,deps);
  const sync={...stop,GITHUB_SHA:'d'.repeat(40),BETA_OPERATION:'sync'};
  const roster=[...names,'reader@example.invalid'];
  const candidate={...info,run:sync.GITHUB_RUN_ID,sha:sync.GITHUB_SHA,approval:approval(sync),count:2,
    previous:{...info,page},prior:state.id,stage:{...info.stage,id:randomUUID(),module:'2'.repeat(64)}};
  candidate.roster=sha256(candidate.stage.id+':'+JSON.stringify(roster));
  await assert.rejects(activate(sync,api,candidate,deps),/reader_roster_changed/);
  deps.boundary=async()=>({team:'fixture.cloudflareaccess.com',names:roster});
  await activate(sync,api,candidate,deps);
  assert.deepEqual(state.changes,['page',info.stage.id,candidate.stage.id]);
  await close({...stop,GITHUB_RUN_ID:'125',BETA_OPEN_RUN:'124'},api,candidate,deps);
  assert.deepEqual(state.changes,['page',info.stage.id,candidate.stage.id,originalPublic.id,'restore']);
});

test('PR code receives no environment secrets, production archives rollback before either change',()=>{
  const workflow=readFileSync('.github/workflows/private-reader-beta.yml','utf8');
  const [checks,release]=workflow.split('\n  release:');
  assert.doesNotMatch(checks,/secrets\.|environment: production|: write/);
  assert.match(release,/github.event_name == 'workflow_dispatch'/);
  assert.match(release,/github.ref_protected/);
  assert.match(release,/environment: production/);
  assert.doesNotMatch(workflow,/BETA_HOURS|BETA_INVITES|BETA_AUDIENCE|inputs\.hours/);
  assert.match(release,/release\.mjs prepare[\s\S]+name: private-reader-receipt[\s\S]+release\.mjs activate/);
});
