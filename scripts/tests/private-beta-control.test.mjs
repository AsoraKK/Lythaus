import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { SCHEMA_SHA } from '../ci/lythaus-new-core-secret-preflight.mjs';
import { anonymousDenied } from '../ci/new-core-owner-edge.mjs';
import { application,approval,authorize,checkAccess,prepareWorker,readers } from '../private-beta/control.mjs';
import { verifyDenials } from '../private-beta/edge.mjs';

const owner='owner@example.invalid',reader='reader@example.invalid',names=[owner,reader];
const hash=list=>createHash('sha256').update(JSON.stringify(list)).digest('hex');
const roster={LYTHAUS_NEW_CORE_OWNER_EMAIL:owner.toUpperCase(),BETA_INVITES:JSON.stringify([reader.toUpperCase()]),
  BETA_AUDIENCE:hash(names)};
const aud='a'.repeat(64),sha='d'.repeat(40),team='fixture.cloudflareaccess.com';
const path='.github/workflows/private-reader-beta.yml';
const repo='AsoraKK/Lythaus',actor=repo.split('/')[0];
const now=Date.parse('2026-12-29T08:00:00Z');
const env={...roster,BETA_HOURS:'24',BETA_OPERATION:'activate',BETA_OPEN_RUN:'',
  GITHUB_ACTIONS:'true',GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_JOB:'release',
  GITHUB_REPOSITORY:repo,GITHUB_REPOSITORY_ID:'1010752912',GITHUB_RUN_ID:'92',
  GITHUB_ACTOR:actor,GITHUB_ACTOR_ID:'211295889',GITHUB_TRIGGERING_ACTOR:actor,
  GITHUB_RUN_ATTEMPT:'1',GITHUB_REF:'refs/heads/main',GITHUB_REF_PROTECTED:'true',
  GITHUB_SHA:sha,GITHUB_WORKFLOW_SHA:sha,GITHUB_WORKFLOW_REF:repo+'/'+path+'@refs/heads/main',
  REQUESTED_CONTROL_SHA:sha,REQUESTED_SCHEMA_SHA:SCHEMA_SHA,REQUESTED_TARGET:'lythaus/lythaus-new-core/main'};
const closing={...env,BETA_OPERATION:'close',BETA_OPEN_RUN:'83'};

test('owner access is explicit and a cohort binds the exact sorted, lowercased addresses including owner',()=>{
  assert.deepEqual(readers({...roster,BETA_AUDIENCE:'owner'}),[owner]);
  assert.deepEqual(readers(roster),names);
  const extra=Array.from({length:49},(_,i)=>'a'+i+'@example.invalid');
  const list=[...extra,owner].sort();
  assert.deepEqual(readers({...roster,BETA_INVITES:JSON.stringify(extra),BETA_AUDIENCE:hash(list)}),list);
  for(const values of [[],[reader,reader.toUpperCase()],[owner],[reader+' '],['bad address'],[null],{},[...extra,reader]]) {
    assert.throws(()=>readers({...roster,BETA_INVITES:JSON.stringify(values)}));
  }
  for(const delta of [{BETA_INVITES:'{'},{BETA_INVITES:'x'.repeat(15001)},{BETA_AUDIENCE:hash([reader])},
    {BETA_AUDIENCE:'everyone'},{LYTHAUS_NEW_CORE_OWNER_EMAIL:''}]) {
    assert.throws(()=>readers({...roster,...delta}));
  }
});

function access() {
  const apps=[{id:application,type:'self_hosted',domain:'app.lythaus.co',aud}];
  const allow={decision:'allow',precedence:1,include:[{email:{email:reader.toUpperCase()}},{email:owner}]};
  const deny={decision:'deny',precedence:2,include:[{everyone:{}}]};
  const policies=[allow,deny];
  return {apps,policies,allow,deny,validate:()=>checkAccess(apps,policies,names,aud)};
}

test('only one exact application with the reviewed human emails and a trailing deny-all may serve',()=>{
  access().validate();
  for(const change of [
    f=>{f.apps[0].id='different';},f=>{f.apps[0].aud='f'.repeat(64);},
    f=>{f.apps[0].domain='admin.lythaus.co';},f=>{f.apps.push({...f.apps[0],id:'overlap'});},
    f=>{f.allow.include.pop();},f=>{f.allow.include[0]={email:owner};},
    f=>{f.allow.include[1]={email:'other@example.invalid'};},
    f=>{f.allow.include[1]={email:owner,everyone:{}};},f=>{f.allow.enabled=false;},
    f=>{f.allow.require=[{group:{id:'unexpected'}}];},f=>{f.deny.precedence=0;},
    f=>{f.deny.include=[];},f=>{f.policies.pop();},f=>{f.policies.push({decision:'bypass'});},
    f=>{f.policies.push({decision:'non_identity'});},
  ]) {
    const f=access();
    change(f);
    assert.throws(f.validate,/reader_/);
  }
});

test('production comments pin the release, audience and bounded duration or an earlier opening run',()=>{
  assert.equal(approval(env),'Open reader beta 92 '+sha+' '+hash(names)+' 24h');
  assert.equal(approval({...env,BETA_AUDIENCE:'owner',BETA_HOURS:'168'}),'Open reader beta 92 '+sha+' owner 168h');
  assert.equal(approval(closing),'Close reader beta 92 '+sha+' 83');
  for(const delta of [{BETA_HOURS:'48'},{BETA_HOURS:'0'},{BETA_OPERATION:'open'},{BETA_OPEN_RUN:'83'},
    {GITHUB_SHA:'main'},{GITHUB_RUN_ID:'0'},{GITHUB_RUN_ID:'9007199254740993'},{BETA_AUDIENCE:reader}]) {
    assert.throws(()=>approval({...env,...delta}),/reader_/);
  }
  for(const id of ['','0','92','93','83 ']) assert.throws(()=>approval({...closing,BETA_OPEN_RUN:id}),/reader_previous_run/);
});

function review(input=env) {
  const main={ref:env.GITHUB_REF,object:{sha}};
  const run={id:92,path,head_sha:sha,head_branch:'main',repository:{id:1010752912},event:'workflow_dispatch',
    actor:{id:211295889},triggering_actor:{id:211295889},run_attempt:1,status:'in_progress',
    created_at:new Date(now-60000).toISOString()};
  const checks=['ci','codeql','native-secret-scan','dependency-review','historical-branch-reconciliation']
    .map((name,i)=>({...run,path:'.github/workflows/'+name+'.yml',event:i===4?'workflow_dispatch':'push',
      status:'completed',conclusion:'success'}));
  const list={total_count:checks.length,workflow_runs:checks};
  const gate={existing_owner_review_gate_verified:true,owner_approval_recorded:true};
  const calls=[],decisions=[];
  const read=async route=>{
    calls.push(route);
    if(route==='/git/ref/heads/main') return main;
    if(route==='/actions/runs/92') return run;
    assert.equal(route,'/actions/runs?head_sha='+sha+'&per_page=100');
    return list;
  };
  const verify=async options=>{decisions.push(options);return gate;};
  return {main,run,gate,list,checks,calls,decisions,execute:()=>authorize(input,read,verify,now)};
}

test('activation and emergency closure require exact production review, only activation waits on release checks',async()=>{
  for(const input of [env,closing]) {
    const f=review(input);
    await f.execute();
    assert.deepEqual(f.decisions,[{env:input,environmentId:18972418184,requireApproval:true,approvalComment:approval(input)}]);
    assert.equal(f.calls.length,input===env?3:2);
    f.gate.owner_approval_recorded=false;
    await assert.rejects(f.execute(),/reader_approval/);
  }
});

test('untrusted dispatch context is rejected before any GitHub call',async()=>{
  for(const delta of [{GITHUB_REF_PROTECTED:'false'},{GITHUB_JOB:'check'},{GITHUB_RUN_ATTEMPT:'2'},
    {GITHUB_WORKFLOW_SHA:'c'.repeat(40)},{GITHUB_WORKFLOW_REF:'other'},{GITHUB_EVENT_NAME:'pull_request'},
    {GITHUB_TRIGGERING_ACTOR:'other'},{REQUESTED_CONTROL_SHA:'f'.repeat(40)},{RUNNER_DEBUG:'1'}]) {
    const f=review({...env,...delta});
    await assert.rejects(f.execute());
    assert.deepEqual([...f.calls,...f.decisions],[]);
  }
});

test('stale or changed owner context and missing, failed or wrong-SHA release checks fail closed',async()=>{
  for(const change of [
    f=>{f.main.object.sha='0'.repeat(40);},f=>{f.run.actor.id=1;},f=>{f.run.triggering_actor.id=1;},
    f=>{f.run.run_attempt=2;},f=>{f.run.status='completed';},f=>{f.run.repository.id=1;},
    f=>{f.run.created_at=new Date(now+1).toISOString();},f=>{f.run.created_at=new Date(now-45*60000).toISOString();},
    f=>{f.gate.existing_owner_review_gate_verified=false;},f=>{f.list.total_count++;},
    f=>{f.checks[4].event='push';},f=>{f.checks[1].head_sha='b'.repeat(40);},
    ...[0,1,2,3,4].map(i=>f=>{f.checks[i].conclusion='failure';}),
  ]) {
    const f=review();
    change(f);
    await assert.rejects(f.execute(),/reader_/);
  }
});

test('preparation rejects missing or duplicate policy slots, untrusted issuers and credential-bearing bundles',()=>{
  const slot='LYTHAUS_PRIVATE_READER_POLICY_PLACEHOLDER';
  const base='OwnerReports /api/beta/session '+slot;
  for(const text of ['',base+slot,base+' CLOUDFLARE_API_TOKEN',base.replace('OwnerReports','')])
    assert.throws(()=>prepareWorker(text,env,team,aud,now),/reader_module/);
  assert.throws(()=>prepareWorker(base,env,'untrusted.invalid',aud,now),/reader_module/);
});

const hosts=[['https://app.lythaus.co','https://app-alias.invalid','https://app-version.invalid'],
  ['https://admin.lythaus.co','https://admin-alias.invalid','https://admin-version.invalid']];
test('anonymous denial covers aliases, immutable builds, app sessions, both APIs and the Admin service',async()=>{
  const calls=[];
  await verifyDenials(hosts,team,async(url,issuer,login)=>calls.push({url,issuer,login}));
  assert.equal(calls.length,24);
  assert.equal(new Set(calls.map(c=>c.url)).size,24);
  for(const call of calls) {
    assert.equal(call.issuer,team);
    assert.equal(call.login,hosts.some(set=>set[0]===new URL(call.url).origin));
  }
  for(const url of [...hosts[0].map(origin=>origin+'/api/beta/session'),'https://api.lythaus.co/api/feed/discover',
    'https://api.lythaus.co/api/beta/session','https://admin-api.lythaus.co/api/admin/health'])
    assert.ok(calls.some(call=>call.url===url));
});

test('the protected host must challenge for Access and a single exposed alias fails the whole check',async()=>{
  const audit=(exposed,status)=>verifyDenials(hosts,team,(url,issuer,login)=>anonymousDenied(url,issuer,login,
    async()=>new Response(null,url===exposed?{status}:login?
      {status:302,headers:{location:'https://'+team+'/cdn-cgi/access/login/fixture'}}:{status:403})));
  await audit(null,200);
  await assert.rejects(audit(hosts[1][0]+'/',403),/anonymous/);
  await assert.rejects(audit(hosts[0][2]+'/api/beta/session',200),/anonymous/);
  await assert.rejects(audit('https://api.lythaus.co/api/feed/discover',200),/anonymous/);
  await assert.rejects(verifyDenials([hosts[0]],team,async()=>assert.fail()),/reader_hosts/);
});
