import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pins, prepare, freshKeys, upload, cloudflare, preflight, reconcileStaged, stagedSettings, verifyRestrictedSet,
  verifyStagedParent } from '../ci/new-core-candidates.mjs';
import { authorize, authorizeAdminRelease, authorizeForwardStage, widgetRead, emptySql } from '../ci/new-core-candidate-run.mjs';
import { closedParent } from '../ci/new-core-forward-stage.mjs';
import { legacyPresent } from '../ci/new-core-owner-placement.mjs';
import { Refusal } from '../owner-check/provider.mjs';
import { expectedOrigin } from '../ci/new-core-admin-hyperdrive-inventory.mjs';
import { capacityLogins } from '../ci/new-core-physical-capacity-budget.mjs';
import { pools } from '../probes/new-core-private/control.mjs';
import { SCHEMA_SHA } from '../ci/lythaus-new-core-secret-preflight.mjs';

const owner='owner@example.net';
const widget={sitekey:'A'.repeat(26),name:'Lythaus Website Waitlist',mode:'managed',secret:'fixture-secret',
  domains:['admin.lythaus.co','lythaus.co','www.lythaus.co']};
const env={CODEX_TEST_EMAIL:owner,CODEX_TEST_SECONDARY_EMAIL:'secondary@example.org',DATABASE_READINESS_TOKEN:'fixture-ready'};
const sha='a'.repeat(40);
const modules=Object.fromEntries([0,4,2,3].map(i=>[pins[i].name,'ZXhwb3J0IGRlZmF1bHQge307']));
const access={ACCESS_AUDIENCES:'a'.repeat(64)+','+'b'.repeat(64),ACCESS_TEAM_DOMAIN:'test.cloudflareaccess.com',
  ACCESS_JWKS_URL:'https://test.cloudflareaccess.com/cdn-cgi/access/certs'};
const make=keys=>prepare({modules,sha,runId:'42',sitekey:widget.sitekey,access,keys});

test('post-switch inspection permits a removed predecessor but rejects a replacement or incomplete inventory',async()=>{
  const serving=pins.slice(0,4);
  assert.equal(await legacyPresent(async()=>pins),true);
  assert.equal(await legacyPresent(async()=>serving),false);
  await assert.rejects(legacyPresent(async()=>[]),/inventory/);
  await assert.rejects(legacyPresent(async()=>[...serving,{...pins[4],id:pins[1].id}]),/legacy_identity/);
  await assert.rejects(legacyPresent(async()=>[...serving,{...pins[4],name:'unexpected'}]),/legacy_identity/);
});

test('forward staging binds the expired authority and both existing mailboxes to the deployed release',()=>{
  const hash=x=>createHash('sha256').update(x).digest('hex');
  const ownerEnv={...env,LYTHAUS_NEW_CORE_OWNER_EMAIL:owner};
  const versions=Object.fromEntries(['public','admin','jobs','coordinator'].map(k=>[k,randomUUID()]));
  const policy={scope:'owner_only_new_core',ownerTestingOnly:true,publicTraffic:false,ordinaryBackground:false,
    ordinaryDelivery:false,expiresAt:'2026-12-21T14:20:00Z',database:'87dbkhprjh30',branch:'xwkb9quljkzd',sha,
    versions,ownerPin:hash('lythaus:owner-panel:v1:'+sha+':'+owner),
    mailPins:[env.CODEX_TEST_EMAIL,env.CODEX_TEST_SECONDARY_EMAIL].map(v=>hash('lythaus:owner-mail:v1:'+sha+':'+v))};
  const bytes=Buffer.from(JSON.stringify(policy)), now=Date.parse(policy.expiresAt)+1;
  const parent={sha,versions,expiredPolicySha256:hash(bytes)};
  assert.deepEqual(closedParent(bytes,ownerEnv,now,parent),policy);
  assert.throws(()=>closedParent(bytes,ownerEnv,now-2,parent));
  assert.throws(()=>closedParent(bytes,ownerEnv,now,{...parent,versions:{}}));
  assert.throws(()=>closedParent(Buffer.concat([bytes,Buffer.from(' ')]),ownerEnv,now,parent));
  for(const name of ['LYTHAUS_NEW_CORE_OWNER_EMAIL','CODEX_TEST_EMAIL','CODEX_TEST_SECONDARY_EMAIL'])
    assert.throws(()=>closedParent(bytes,{...ownerEnv,[name]:'other@example.net'},now,parent));
});

test('only exact protected owner reviews authorize storage outside deployments',async()=>{
  const path='.github/workflows/new-core-private-stage.yml', actor={id:211295889};
  const repository='AsoraKK/Lythaus', [owner]=repository.split('/');
  const ctx={GITHUB_ACTIONS:'true',GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_REPOSITORY:repository,
    GITHUB_REPOSITORY_ID:'1010752912',GITHUB_REF:'refs/heads/main',GITHUB_REF_PROTECTED:'true',GITHUB_RUN_ATTEMPT:'1',
    GITHUB_RUN_ID:'42',GITHUB_ACTOR:owner,GITHUB_ACTOR_ID:'211295889',GITHUB_TRIGGERING_ACTOR:owner,
    REQUESTED_SCHEMA_SHA:SCHEMA_SHA,REQUESTED_TARGET:'lythaus/lythaus-new-core/main',GITHUB_SHA:sha,
    REQUESTED_CONTROL_SHA:sha,GITHUB_WORKFLOW_SHA:sha,GITHUB_JOB:'stage',GITHUB_WORKFLOW_REF:repository+'/'+path+'@refs/heads/main'};
  const run={id:42,head_sha:sha,head_branch:'main',path,event:'workflow_dispatch',repository:{id:1010752912},actor,
    triggering_actor:actor,run_attempt:1,status:'in_progress',created_at:new Date().toISOString()};
  const read=async p=>p.startsWith('/git/')?{ref:ctx.GITHUB_REF,object:{sha}}:run;
  const gate=async o=>({existing_owner_review_gate_verified:o.environmentId===18972418184,owner_approval_recorded:o.requireApproval});
  await authorize(ctx,read,gate);
  const forwardPath='.github/workflows/new-core-forward-stage.yml';
  const forward={...ctx,GITHUB_WORKFLOW_REF:repository+'/'+forwardPath+'@refs/heads/main'};
  const ci={...run,path:'.github/workflows/ci.yml',event:'push',status:'completed',conclusion:'success'};
  const forwardRead=async p=>p.startsWith('/git/')?read(p):p.includes('ci.yml/runs?')?{workflow_runs:[ci]}:{...run,path:forwardPath};
  await assert.rejects(authorizeForwardStage(ctx,read,gate));
  await assert.rejects(authorizeForwardStage(forward,read,gate));
  await authorizeForwardStage(forward,forwardRead,async options=>{
    assert.equal(options.approvalComment,'Stage code only 42 '+sha);
    return gate(options);
  });
  const inspect={...forward,INVENTORY_ONLY:'true'};
  const approve=comment=>async options=>options.approvalComment===comment?gate(options):{};
  await authorizeForwardStage(inspect,forwardRead,approve('Inspect written state 42 '+sha));
  await assert.rejects(authorizeForwardStage(inspect,forwardRead,approve('Stage code only 42 '+sha)));
  await assert.rejects(authorizeForwardStage(forward,forwardRead,approve('Inspect written state 42 '+sha)));
  await assert.rejects(authorizeForwardStage({...forward,GITHUB_RUN_ATTEMPT:'2'},forwardRead,gate));
  ci.conclusion='failure';
  await assert.rejects(authorizeForwardStage(forward,forwardRead,gate),/protected_main_ci/);
  const [forwardWorkflow,adminWorkflow]=readFileSync(forwardPath,'utf8').split(/\n  admin:\r?\n/);
  assert.match(forwardWorkflow,/!inputs\.admin_release/);
  assert.match(adminWorkflow,/inputs\.admin_release && !inputs\.stage_only && !inputs\.inventory_only/);
  assert.match(adminWorkflow,/environment: production/);
  assert.match(adminWorkflow,/new-core-admin-release\.mjs primary[\s\S]+new-core-admin-release\.mjs release/);
  assert.doesNotMatch(adminWorkflow,/secrets: inherit|: write|CODEX_TEST|ACCESS_SUBJECT_HMAC_KEY/);
  const admin={...forward,GITHUB_JOB:'admin',ADMIN_RELEASE:'true',STAGE_ONLY:'false',INVENTORY_ONLY:'false'};
  const jobs=['ci','codeql','dependency-review','native-secret-scan','historical-branch-reconciliation']
    .map((name,i)=>({...ci,conclusion:'success',event:i===4?'workflow_dispatch':'push',path:'.github/workflows/'+name+'.yml'}));
  const adminRead=async path=>path.includes('?head_sha=')?{workflow_runs:jobs}:forwardRead(path);
  const consent=approve('Deploy Admin 42 '+sha);
  await authorizeAdminRelease(admin,adminRead,consent);
  await assert.rejects(authorizeAdminRelease(admin,adminRead,approve('Stage code only 42 '+sha)));
  for(const patch of [{STAGE_ONLY:'true'},{INVENTORY_ONLY:'true'},{GITHUB_RUN_ATTEMPT:'2'},{GITHUB_JOB:'stage'}])
    await assert.rejects(authorizeAdminRelease({...admin,...patch},adminRead,consent));
  jobs[1].head_sha='b'.repeat(40)===sha?'c'.repeat(40):'b'.repeat(40);
  await assert.rejects(authorizeAdminRelease(admin,adminRead,consent),/admin_check_codeql/);
  assert.match(forwardWorkflow,/inputs\.stage_only != inputs\.inventory_only && inputs\.control_sha == github\.sha/);
  assert.match(forwardWorkflow,/INVENTORY_ONLY: \$\{\{ inputs\.inventory_only \}\}/);
  const steps=forwardWorkflow.split(/\n      - /);
  const privileged=steps.filter(s=>/new-core-candidate-build|CLOUDFLARE_API_TOKEN|new-core-forward-stage\.mjs stage/.test(s));
  assert.equal(privileged.length,2);
  for(const step of privileged) assert.match(step,/if: inputs\.stage_only && !inputs\.inventory_only/);
  const snapshot=steps.find(s=>s.includes('new-core-forward-stage.mjs inventory'));
  assert.match(snapshot,/LEDGER_DATABASE_URL/);
  assert.doesNotMatch(snapshot,/CLOUDFLARE|OWNER_EMAIL|ACCESS_CLIENT|CODEX_TEST/);
  assert.match(forwardWorkflow,/environment: production/);
  assert.doesNotMatch(forwardWorkflow,/upload-artifact|secrets: inherit|wrangler deploy|: write|DATABASE_READINESS_TOKEN/);
  await assert.rejects(authorize(ctx,read,async()=>({})));
  await assert.rejects(authorize({...ctx,GITHUB_RUN_ATTEMPT:'2'},read,gate));
  run.head_sha='b'.repeat(40);
  await assert.rejects(authorize(ctx,read,gate));
  assert.doesNotMatch(emptySql,/\b(?:insert|update|delete|grant|alter|set|drop|truncate)\b/i);
  assert.match(emptySql,/transaction_read_only/);
  const workflow=readFileSync(path,'utf8');
  assert.match(workflow,/environment: production/);
  assert.doesNotMatch(workflow,/upload-artifact|secrets: inherit|wrangler deploy|: write/);
});

function mockRead(stage,path) {
  const i=pins.findIndex(x=>path.includes(x.id)||path.includes('/'+x.name+'/'));
  const p=pins[i];
  if(stage==='fence') return {rules:[{id:'9a433ad8fbc84b9697bad88c927b552f',enabled:true,action:'block',last_updated:'2026-12-18T07:31:55.654578Z'}]};
  if(stage==='queue') return ['audit','email-lifecycle','feed','moderation','privacy'].map(n=>({queue_name:'lythaus-'+n+'-dev',settings:{delivery_paused:true}}));
  if(stage==='cron') return {schedules:[]};
  if(stage==='apps') return ['admin','admin-api','admin-new-core-test'].map((h,n)=>({domain:h+'.lythaus.co',type:'self_hosted',
    id:['2d440b64-6cde-48d7-b3cb-132129ee036f','fa6906cc-3daf-4beb-82b5-143e708eca0d','edd1c92d-bb85-4cd3-b31b-5971a7b12d13'][n],
    aud:'abc'[n].repeat(64)}));
  if(stage==='issuer') return {auth_domain:access.ACCESS_TEAM_DOMAIN};
  if(stage==='owner') return [{decision:'allow',include:[{email:{email:owner}}],precedence:1},{decision:'deny',include:[{everyone:{}}],precedence:2}];
  if(stage==='worker') return {...p,subdomain:{enabled:false,previews_enabled:false}};
  if(stage==='deployment') return {deployments:[{id:p.deploy,versions:[{version_id:p.version,percentage:100}]}]};
  if(stage==='latest') return [{id:p.version}];
  if(stage==='anchor') return {id:p.version,urls:[],annotations:{'workers/tag':'ca37dfd71a44017267ef385bf6b0c9595fc79adf'},
    bindings:['ACCESS_SUBJECT_HMAC_KEY','OWNER_PIN'].map(name=>({name,type:'secret_text'}))};
  if(stage.startsWith('pool_')){
    const role=stage.slice(5);
    return {id:pools[role],origin:{...expectedOrigin,user:capacityLogins()[role.toLowerCase()]+'.xwkb9quljkzd'},
      caching:{disabled:true},mtls:{sslmode:'verify-full',ca_certificate_id:'a8f4efa8-595d-4a9b-ac9d-2e05f3c60d96'},origin_connection_limit:5};
  }
  throw Error('unexpected');
}

test('owner, fence, schedules, existing physical identities and five distinct origins are mandatory',async()=>{
  assert.deepEqual(await preflight(mockRead,owner),access);
  await assert.rejects(preflight(mockRead,'someone@example.net'));
  await assert.rejects(preflight(mockRead,owner,{[pins[2].id]:randomUUID()}));
  for(const [stage,wrong] of [['fence',{rules:[]}],['queue',[]],['cron',{schedules:['*']}],['anchor',{}],['pool_COORDINATOR',{}]]) {
    await assert.rejects(preflight((k,p)=>k===stage?wrong:mockRead(k,p),owner));
  }
});

test('verified staged versions can be latest without replacing the enrolled deployment',async()=>{
  const previous=Object.fromEntries(pins.slice(0,4).map(p=>[p.id,randomUUID()]));
  const read=(stage,path)=>{
    const p=pins.find(pin=>path.includes(pin.id));
    if(stage==='latest' && previous[p.id]) return [{id:previous[p.id]}];
    return mockRead(stage,path);
  };
  assert.deepEqual(await preflight(read,owner,previous),access);
  await assert.rejects(preflight(read,owner,{...previous,[pins[1].id]:pins[4].version}),/worker_drift_1/);
  await assert.rejects(reconcileStaged(async(stage,path,body)=>{
    assert.equal(stage,'prior_0');
    assert.equal(body,undefined);
    assert.ok(path.endsWith('/'+pins[0].id+'/versions/5028c4d6-1573-4581-8717-688e07266e5f?include=modules'));
    return {id:randomUUID()};
  }),/prior_identity_0/);
});

test('private staging binds physical versions to reviewed bytes and all settings',async()=>{
  for (const [i,item] of make(await freshKeys(env,widget)).entries()) {
    const v={...item.payload,id:randomUUID(),bindings:item.expected,urls:[],annotations:{
      'workers/tag':'399b2eec8327ddc0f2495d59990f8ab428c7db30','workers/message':'New-Core staged 50651111480'}};
    const pin={id:v.id,settings:stagedSettings(v),
      module:createHash('sha256').update(Buffer.from(v.modules[0].content_base64,'base64')).digest('hex')};
    verifyStagedParent(i,{...v,bindings:[...v.bindings].reverse()},pin);
    for(const change of [{id:randomUUID()},{annotations:{}},{urls:['preview']},{modules:[]},
      {modules:[{...v.modules[0],content_base64:'Yg=='}]},{compatibility_date:'2026-08-15'},
      {bindings:v.bindings.slice(1)},{bindings:[...v.bindings,{name:'extra',type:'secret_text'}]}])
      assert.throws(()=>verifyStagedParent(i,{...v,...change},pin),/prior_/);
  }
});

test('restricted readback binds distinct new versions to each physical Worker and rejects egress and drift',async()=>{
  const items=make(await freshKeys(env,widget));
  const data=items.map(item=>({...item.payload,id:randomUUID(),urls:[],
    annotations:{'workers/tag':sha,'workers/message':'New-Core restricted 81'},
    bindings:item.expected.filter(b=>['version_metadata','hyperdrive','plain_text','secret_text'].includes(b.type))}));
  const services=['public','admin','jobs','coordinator'];
  const plan={sha,restrictedStageRunId:81,
    versions:Object.fromEntries(data.map((v,i)=>[services[i],v.id])),
    candidates:data.map((v,i)=>({id:v.id,workerId:pins[i].id,settings:stagedSettings(v),
      module:createHash('sha256').update(Buffer.from(v.modules[0].content_base64,'base64')).digest('hex')}))};
  const verify=(p=plan,items=data)=>verifyRestrictedSet(async(stage,path,body)=>{
    const i=Number(stage.at(-1));
    assert.equal(body,undefined);
    assert.ok(path.endsWith('/'+pins[i].id+'/versions/'+items[i].id+'?include=modules'));
    return items[i];
  },p);
  assert.deepEqual(await verify(),Object.fromEntries(data.map((v,i)=>[pins[i].id,v.id])));
  for(const change of [
    p=>{p.versions.admin=p.versions.jobs;},
    p=>{p.candidates[1].workerId=pins[4].id;},
    p=>{p.sha='f'.repeat(40);},
    p=>{p.candidates[0].module='0'.repeat(64);},
    p=>{p.candidates[0].settings='0'.repeat(64);},
    p=>{p.candidates[0].id=p.versions.public='5028c4d6-1573-4581-8717-688e07266e5f';},
  ]){
    const p=structuredClone(plan);
    change(p);
    await assert.rejects(verify(p),/restricted_|prior_/);
  }
  for(const type of ['service','r2_bucket','send_email','queue','workflow','kv_namespace','hyperdrive']){
    const p=structuredClone(plan),copy=structuredClone(data);
    copy[0].bindings.push({name:'extra',type,id:'0'.repeat(32)});
    p.candidates[0].settings=stagedSettings(copy[0]);
    await assert.rejects(verify(p,copy),/restricted_capabilities/);
  }
  for(const extra of [{name:'UNREVIEWED',type:'secret_text'},{name:'DATABASE_URL',type:'plain_text'},
    {name:'DB_EXTRA',type:'plain_text'}]){
    const p=structuredClone(plan),copy=structuredClone(data);
    copy[1].bindings.push(extra);
    p.candidates[1].settings=stagedSettings(copy[1]);
    await assert.rejects(verify(p,copy),/restricted_capabilities|unexpected_worker_credential/);
  }
});

test('fresh material stays in its permitted scope and only the accepted Admin parent supplies identity',async()=>{
  const keys=await freshKeys(env,widget), items=make(keys);
  assert.equal(items.length,4);
  assert.equal(items.flatMap(x=>x.expected.filter(b=>b.type==='hyperdrive')).length,6);
  assert.deepEqual(items.flatMap(x=>x.payload.bindings.filter(b=>b.type==='inherit')),
    [{name:'ACCESS_SUBJECT_HMAC_KEY',type:'inherit',version_id:pins[1].version}]);
  assert.equal(items[1].p.id,'89391a349e454b3994bd43299c6386ed');
  assert.equal(keys[0].PII_ENCRYPTION_KEY_V1,keys[1].PII_ENCRYPTION_KEY_V1);
  assert.equal(keys[0].TRANSACTIONAL_EMAIL_ENCRYPTION_KEY_V1,keys[2].TRANSACTIONAL_EMAIL_ENCRYPTION_KEY_V1);
  assert.equal(new Set([keys[0].PII_ENCRYPTION_KEY_V1,keys[0].PII_HMAC_KEY_V1,keys[0].AUTH_PASSWORD_PEPPER_V1,
    keys[2].TRANSACTIONAL_EMAIL_ENCRYPTION_KEY_V1,keys[3].AUTH_ACCEPTANCE_STATE_ENCRYPTION_KEY_V1]).size,5);
  assert.doesNotMatch(JSON.stringify(items.map(x=>x.expected)),/OWNER_PIN|fixture-secret|fixture-ready|BEGIN PRIVATE KEY|example.net/);
  for(const [index,name] of [[1,'PII_ENCRYPTION_KEY_V1'],[2,'TRANSACTIONAL_EMAIL_ENCRYPTION_KEY_V1'],
    [3,'DATABASE_READINESS_TOKEN'],[0,'AUTH_PASSWORD_PEPPER_V1']]){
    const changed=structuredClone(keys);
    changed[index][name]=keys[0].PII_HMAC_KEY_V1;
    assert.throws(()=>make(changed),/credential_continuity/);
  }
  keys[2].PII_ENCRYPTION_KEY_V1='wrong';
  assert.throws(()=>make(keys));
  await assert.rejects(freshKeys({...env,CODEX_TEST_SECONDARY_EMAIL:owner},widget));
  const get=async stage=>stage==='turnstile_inventory'?[widget]:widget;
  assert.equal(await widgetRead(get),widget);
  await assert.rejects(widgetRead(async()=>[widget,widget]));
});

test('read back exact source and complete settings outside deployments and stop after any drift',async()=>{
  const items=make(await freshKeys(env,widget));
  const fixture=async change=>{
    const writes=[],checks=[],reports=[];
    const api=async(stage,path,body)=>{
      if(body){
        const i=writes.length;
        assert.ok(path.endsWith('/workers/workers/'+pins[i].id+'/versions?deploy=false'));
        assert.equal(body,items[i].payload);
        writes.push(randomUUID());
        return {id:writes[i]};
      }
      const i=writes.length-1;
      const record={...items[i].payload,id:writes[i],bindings:items[i].expected,urls:[]};
      return change?change(record):record;
    };
    await upload(api,items,async seen=>checks.push(Object.keys(seen).length),r=>reports.push(r));
    assert.deepEqual(checks,[0,1,2,3,4]);
    assert.doesNotMatch(JSON.stringify(reports),/fixture|example.net|PRIVATE KEY/);
  };
  await fixture();
  for(const change of [{bindings:[]},{modules:[]},{urls:['preview']},{id:randomUUID()}])
    await assert.rejects(fixture(r=>({...r,...change})),/readback/);
});

test('only a newly uploaded version can retry a delayed 10071 read, never a write',async()=>{
  const [item]=make(await freshKeys(env,widget));
  const id=randomUUID(), missing='readback_0_http_404_code_10071';
  const exercise=async(failures,error,drift=false,postError=false)=>{
    const waits=[],reports=[];
    let posts=0,reads=0;
    const api=async(stage,path,body)=>{
      if(body) {
        posts++;
        if(postError) throw error;
        return {id};
      }
      assert.equal(stage,'readback_0');
      assert.ok(path.endsWith('/workers/'+item.p.id+'/versions/'+id+'?include=modules'));
      if(++reads<=failures) throw error;
      return {...item.payload,id,bindings:drift?[]:item.expected,urls:[]};
    };
    const attempt=upload(api,[item],async()=>{},row=>reports.push(row.status),async ms=>waits.push(ms));
    if(postError || failures>6 || drift || !(error instanceof Refusal) || error.message!==missing) {
      await assert.rejects(attempt,drift?/binding_readback_0/:e=>e===error);
      assert.ok(!reports.includes('VERIFIED_UNDEPLOYED'));
    } else {
      await attempt;
      assert.deepEqual(reports,['UPLOADED_UNVERIFIED','VERIFIED_UNDEPLOYED']);
    }
    assert.equal(posts,1);
    return {waits,reads};
  };
  assert.deepEqual(await exercise(2,new Refusal(missing)),{waits:[500,1000],reads:3});
  assert.deepEqual(await exercise(8,new Refusal(missing)),{waits:[500,1000,2000,4000,8000,12000],reads:7});
  assert.deepEqual(await exercise(1,new Refusal(missing),true),{waits:[500],reads:2});
  assert.deepEqual(await exercise(0,new Refusal(missing),false,true),{waits:[],reads:0});
  for(const e of [new Error(missing),new Refusal('readback_0_http_403_code_10071'),new Refusal('readback_0_http_404_code_1000')])
    assert.deepEqual(await exercise(1,e),{waits:[],reads:1});
});

test('transport allows only version POSTs and suppresses provider bodies and redirects',async()=>{
  const api=cloudflare('fixture-token',async(url,init)=>{
    assert.equal(init.redirect,'error');
    assert.equal(init.method,'GET');
    return Response.json({success:true,result:{ok:true}});
  });
  assert.deepEqual(await api('read','/accounts/test'),{ok:true});
  await assert.rejects(api('send','/accounts/test/deployments',{}),/provider_scope/);
  for(const path of ['/unknown','/versions?deploy=true','/scripts/name/secrets'])
    await assert.rejects(api('send',path,{}),/provider_scope/);
  const bad=cloudflare('fixture-token',async()=>Response.json({errors:[{code:1000,message:'private'}]},{status:403}));
  await assert.rejects(bad('read','/account'),{message:'read_http_403_code_1000'});
});
