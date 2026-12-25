import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash,createHmac,randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {parse} from 'yaml';
import {opening,policyFor,publish} from '../ci/new-core-owner-window.mjs';
import {correctedPlan,correctedTarget,correctedPacket,correctedAudit} from '../ci/new-core-corrected-window.mjs';
import {inlineDigest,releaseContext} from '../ci/new-core-inline-review.mjs';
import {anonymousDenied,browserHosts,ownerRoutes} from '../ci/new-core-owner-edge.mjs';
import {pins} from '../ci/new-core-candidates.mjs';
import {checkWindow} from '../owner-check/application-authority.mjs';

const sha='b'.repeat(40), hash=value=>createHash('sha256').update(value).digest('hex');
const stamp=ms=>new Date(ms).toISOString();
const now=Date.parse('2026-12-20T21:00:00.000Z');
const env={CODEX_TEST_EMAIL:'first@example.invalid',CODEX_TEST_SECONDARY_EMAIL:'second@test.invalid',
  LYTHAUS_NEW_CORE_OWNER_EMAIL:'owner@example.invalid',CF_ACCESS_CLIENT_SECRET:randomUUID()};
const observed={initial:'google',resend:'microsoft',observedAt:stamp(now-30000),source:'dns_mx_observation'};
const window={action:'OPEN_OWNER_ONLY',placementRunId:2,placementDigest:hash('deployment'),pages:[randomUUID(),randomUUID()],
  publicTraffic:false,ordinaryBackground:false,ordinaryDelivery:false,exclusiveChangeWindow:true,observed,
  allowControlledWrites:true,allowTestMail:true,authorizedAt:stamp(now+90000),expiresAt:stamp(now+240000)};
const mailPins=[env.CODEX_TEST_EMAIL,env.CODEX_TEST_SECONDARY_EMAIL].map(s=>hash('lythaus:owner-mail:v1:'+sha+':'+s));
const plan={releaseRunId:2,sha,approvedAt:stamp(now-100000),expiresAt:window.expiresAt,accessRotationRunId:3,restrictedStageRunId:4,
  ownerPin:hash('lythaus:owner-panel:v1:'+sha+':'+env.LYTHAUS_NEW_CORE_OWNER_EMAIL),appAudience:hash('app'),audience:hash('admin'),
  accessInstallationChallenge:createHmac('sha256',env.CF_ACCESS_CLIENT_SECRET).update('lythaus:access-install:v1:'+sha+':3').digest('hex'),
  versions:Object.fromEntries(['admin','jobs','public','coordinator'].map(name=>[name,randomUUID()])),
  mailboxProofDigest:hash(JSON.stringify({sha,run:'4',observed,mailPins})+'\n'),
  successorId:'r1xiwtlstl6h',successorStartedAt:stamp(now-3600000),successorExpiresAt:stamp(now+86400000)};
const policy=policyFor(plan,window,5,env,{...observed,observedAt:stamp(now)});

const target=correctedTarget();
const later=Date.parse('2026-12-25T10:00:00.000Z');
const next={...window,placementRunId:target.placement.run,placementDigest:target.placementDigest,
  pages:target.pages,observed:target.observed,authorizedAt:stamp(later+90000),expiresAt:stamp(later+240000)};
const decision={sha,approvedAt:stamp(later-1000),auditRunId:10,auditArtifactId:11,auditDigest:hash('audit'),
  scheduledCheckpoint:{id:'sample123456',started:stamp(later-3600000),completed:stamp(later-3000000),expires:stamp(later+86400000)},
  recoveryDecisionDigest:hash('recovery'),acceptSuccessorRisk:true};

test('corrective opening binds the exact deployment, browser builds, executable and reviewed source separately',()=>{
  const selected=correctedPlan(decision,next);
  assert.equal(selected.placementDigest,'f11cc10920d289389acfe24956b7f40dde59e9629845d5be0d3242fb97252cef');
  assert.equal(new Set([selected.sha,selected.pagesSha,selected.executableSha,selected.placement.sha]).size,4);
  assert.equal(selected.versions.admin,'8a52d764-37ba-4acc-8608-7449f8b60f20');
  assert.equal(selected.candidates[1].workerId,pins[1].id);
  assert.equal(Object.values(selected.workers).flatMap(Object.keys).length,6);
  for(const change of [{placementRunId:1},{placementDigest:hash('parent')},{pages:next.pages.toReversed()},
    {observed:{...target.observed,resend:'zoho'}}])
    assert.throws(()=>correctedPlan(decision,{...next,...change}),/corrected_target/);
  assert.throws(()=>correctedPlan({...decision,auditRunId:target.placement.run},next),/corrected_target/);
  assert.throws(()=>correctedPlan({...decision,scheduledCheckpoint:{started:stamp(now)}},next),/corrected_target/);
  assert.notEqual(releaseContext(selected),releaseContext(correctedPlan(decision,{...next,authorizedAt:stamp(later+95000)})));
  assert.throws(()=>correctedPacket({decision,window:next,projection:{verifiedAt:stamp(later)},files:{review:{}}},12),/rehearsal_projection/);
  assert.throws(()=>opening({...next,publicTraffic:true},selected,12,later));
});

test('the installed challenge is recomputed and only the live executable can consume the resulting policy',()=>{
  const selected=correctedPlan(decision,next);
  const tag=selected.executableSha;
  const mailPins=[env.CODEX_TEST_EMAIL,env.CODEX_TEST_SECONDARY_EMAIL].map(s=>hash('lythaus:owner-mail:v1:'+tag+':'+s));
  const proof={sha:tag,run:String(selected.restrictedStageRunId),observed:target.observed,mailPins};
  const runtime={...selected,sha:tag,ownerPin:hash('lythaus:owner-panel:v1:'+tag+':'+env.LYTHAUS_NEW_CORE_OWNER_EMAIL),
    audience:plan.audience,appAudience:plan.appAudience,mailboxProofDigest:hash(JSON.stringify(proof)+'\n')};
  const commitment=hash(createHmac('sha256',env.CF_ACCESS_CLIENT_SECRET)
    .update('lythaus:access-install:v1:6001852b9c8fcf1d6ace9e0ed9e48b9e1dce2169:50716769874').digest('hex'));
  const build=key=>policyFor(runtime,next,12,{...env,CF_ACCESS_CLIENT_SECRET:key},target.observed,commitment,selected);
  const active=build(env.CF_ACCESS_CLIENT_SECRET);
  assert.equal('Open owner 12 '+active.releaseDigest,opening(next,selected,12,later));
  assert.throws(()=>build(randomUUID()),/credentials/);
  assert.throws(()=>policyFor(runtime,next,12,env,target.observed,hash('wrong'),selected),/credentials/);
  const admin={id:active.versions.admin,tag};
  for(const [key,id] of Object.entries(active.versions)) {
    assert.equal(checkWindow(active,{id,tag},key,admin,later+90000),later+240000);
    for(const wrong of [selected.sha,selected.pagesSha,selected.placement.sha])
      assert.throws(()=>checkWindow(active,{id,tag:wrong},key,admin,later+90000));
  }
});

test('a changed prior policy prevents replacement and a failed write never removes a foreign policy',async()=>{
  const expired=Buffer.from('expired'),conflict=Buffer.from('other');
  let value=expired;
  const writes=[];
  const object=async(method,body)=>{
    if(method==='GET') return value;
    writes.push(method);
    value=body;
  };
  const run=(verify,write=object)=>publish(policy,verify,async()=>!value,write,()=>now,async()=>expired.equals(value));
  await assert.rejects(run(async()=>{value=conflict;}),/precondition/);
  await assert.rejects(run(async()=>{}),/occupied/);
  assert.deepEqual(writes,[]);
  value=expired;
  await assert.rejects(run(async()=>{},async method=>method==='GET'?conflict:undefined),/uncertain/);
  assert.deepEqual(writes,[]);
  const receipt=await run(async()=>{});
  assert.equal(receipt.policyDigest,inlineDigest(policy));
  assert.deepEqual(writes,['PUT']);
});

test('opening requires a first-attempt production audit after checkpoint completion on the new controller',async()=>{
  const selected=correctedPlan(decision,next);
  const actor={id:211295889};
  const audit={id:10,head_sha:sha,head_branch:'main',repository:{id:1010752912},actor,triggering_actor:actor,
    path:'.github/workflows/planetscale-account-audit.yml',event:'workflow_dispatch',run_attempt:1,
    status:'completed',conclusion:'success',created_at:stamp(later-90000),updated_at:stamp(later-50000)};
  const artifact={id:11,expired:false,workflow_run:{id:10},digest:'sha256:'+decision.auditDigest,name:'planetscale-account-audit-'+sha};
  const approvals=[{user:actor,environments:[{id:18972418184,name:'production'}],state:'approved'}];
  const read=async path=>({'/actions/runs/10':audit,'/actions/runs/10/approvals':approvals,'/actions/artifacts/11':artifact})[path];
  const verify=()=>correctedAudit(read,selected,stamp(later-10000),{updated_at:target.placement.completed});
  await verify();
  await assert.rejects(correctedAudit(read,selected,stamp(later-10000),{updated_at:stamp(later-86400000)}));
  for(const [object,key,value] of [[artifact,'expired',true],[artifact,'digest','sha256:'+hash('unrelated')],
    [audit,'run_attempt',2],[audit,'head_sha',target.executableSha],[audit,'created_at',stamp(later-7200000)]]) {
    const previous=object[key];
    object[key]=value;
    await assert.rejects(verify());
    object[key]=previous;
  }
});

test('owner opening rechecks the exact Zoho and Gmail recipients and their ordered observation',()=>{
  const sample={...observed,initial:'zoho',resend:'google'};
  const current={...sample,observedAt:stamp(now)};
  const proof=hash(JSON.stringify({sha,run:'4',observed:sample,mailPins})+'\n');
  const pinned={...plan,mailboxProofDigest:proof},request={...window,observed:sample};
  assert.equal(policyFor(pinned,request,5,env,current).mailboxProofDigest,proof);
  assert.throws(()=>policyFor(plan,request,5,env,current));
  for(const altered of [{initial:'google',resend:'zoho'},{initial:'microsoft'},{resend:'zoho'},{initial:'other'}])
    assert.throws(()=>policyFor(pinned,request,5,env,{...current,...altered}));
  for(const key of ['CODEX_TEST_EMAIL','CODEX_TEST_SECONDARY_EMAIL'])
    assert.throws(()=>policyFor(pinned,request,5,{...env,[key]:'substitute@one.invalid'},current));
});

test('opening binds a fresh operation to its placement, owner and two mailbox providers',()=>{
  const comment=opening(window,plan,5,now);
  assert.match(comment,/^Open owner 5 [a-f0-9]{64}$/);
  assert.notEqual(comment,opening({...window,pages:window.pages.toReversed()},plan,5,now));
  for(const change of [{action:'place'},{publicTraffic:true},{ordinaryDelivery:true},{ordinaryBackground:true},
    {placementRunId:6},{exclusiveChangeWindow:false},{authorizedAt:stamp(now)},{expiresAt:stamp(now+240001)}])
    assert.throws(()=>opening({...window,...change},plan,5,now));
  for(const id of [2,3,4]) assert.throws(()=>opening(window,plan,id,now));
  for(const name of Object.keys(env)) {
    assert.throws(()=>policyFor(plan,window,5,{...env,[name]:'wrong'},observed));
    assert.ok(!JSON.stringify(policy).includes(env[name]));
  }
  assert.throws(()=>policyFor(plan,window,5,env,{...observed,resend:'google'}));
  assert.throws(()=>policyFor(plan,{...window,observed:{...observed,observedAt:stamp(now)}},5,env,observed));
  for(const [service,id] of Object.entries(plan.versions)) {
    const check=t=>checkWindow(policy,{id,tag:sha},service,{id:plan.versions.admin,tag:sha},now+t);
    assert.throws(()=>check(89999));
    assert.equal(check(90000),now+240000);
    assert.throws(()=>check(235000));
  }
});

test('a future policy is verified once, never replaces an existing object and never deletes a conflicting value',async()=>{
  const calls=[];
  let bytes;
  const empty=async()=>!bytes;
  const object=async(method,body)=>{
    calls.push(method);
    if(method==='PUT') bytes=body;
    if(method==='DELETE') bytes=undefined;
    if(method==='GET') return bytes;
  };
  const run=(verify=async()=>{},write=object)=>publish(policy,verify,empty,write,()=>now);
  await assert.rejects(run(async()=>{throw Error('drift');}),/drift/);
  await assert.rejects(run(async()=>{bytes=Buffer.from('other');}),/precondition/);
  assert.deepEqual(calls,[]);
  await assert.rejects(run(),/occupied/);
  bytes=undefined;
  const receipt=await run();
  assert.equal(hash(bytes),receipt.policyDigest);
  assert.deepEqual(calls,['PUT','GET']);
  bytes=undefined;
  calls.length=0;
  await assert.rejects(run(undefined,async(method,body)=>{
    const result=await object(method,body);
    if(method==='PUT') throw Error('response lost');
    return result;
  }),/refenced/);
  assert.deepEqual(calls,['PUT','GET','DELETE']);
  calls.length=0;
  await assert.rejects(run(undefined,async(method,body)=>{
    if(method==='GET') bytes=Buffer.from('other');
    return object(method,body);
  }),/uncertain/);
  assert.deepEqual(calls,['PUT','GET','GET']);
  assert.equal(bytes.toString(),'other');
});

test('direct hosts, public aliases and login redirects outside the issuer cannot satisfy restricted browser checks',async()=>{
  const id=window.pages[0],url='https://'+id.slice(0,8)+'.lythaus-web.pages.dev';
  const project={id:'d00dfa8e-e4e1-47e0-8387-e3bc24de3493',name:'lythaus-web',subdomain:'lythaus-web.pages.dev',
    domains:['app.lythaus.co','lythaus-web.pages.dev'],production_branch:'main',
    canonical_deployment:{id,url,aliases:['https://app.lythaus.co'],latest_stage:{status:'success'},environment:'production',
      deployment_trigger:{metadata:{commit_hash:sha}}}};
  assert.equal(browserHosts(0,project,id,sha).length,3);
  assert.throws(()=>browserHosts(0,project,id,'a'.repeat(40)));
  assert.throws(()=>browserHosts(0,project,randomUUID(),sha));
  assert.throws(()=>browserHosts(0,{...project,subdomain:'unexpected.pages.dev'},id,sha));
  assert.throws(()=>browserHosts(0,{...project,domains:[...project.domains,'other.invalid']},id,sha));
  const check=(status,location,login=false)=>anonymousDenied(url,'owner.cloudflareaccess.com',login,async(_,o)=>{
    assert.equal(o.redirect,'manual');
    return new Response(null,{status,headers:{location}});
  });
  await check(302,'https://owner.cloudflareaccess.com/cdn-cgi/access/login/app.lythaus.co',true);
  await check(403,'');
  await assert.rejects(check(403,'',true));
  await assert.rejects(check(302,'https://other.invalid/cdn-cgi/access/login/'));
  await assert.rejects(check(200,''));
});

test('routing must replace legacy Admin on both surfaces and keep the direct hosts fenced',()=>{
  const routes=[['admin.lythaus.co/api/admin/production-auth-acceptance/*',3],
    ['admin.lythaus.co/api/admin/*',1],['app.lythaus.co/api/*',0]].map(([pattern,i])=>({pattern,script:pins[i].name}));
  const domains=[{hostname:'api.lythaus.co',service:pins[0].name},{hostname:'admin-api.lythaus.co',service:pins[1].name}];
  const block={id:'9a433ad8fbc84b9697bad88c927b552f',action:'block',enabled:true,expression:'changed'};
  assert.throws(()=>ownerRoutes(routes,domains,block),/edge/);
  assert.throws(()=>ownerRoutes([...routes,routes[0]],domains,block),/routes/);
  assert.throws(()=>ownerRoutes(routes,[domains[0],{...domains[1],service:pins[4].name}],block),/routes/);
  const job=parse(readFileSync('.github/workflows/new-core-owner-window.yml','utf8')).jobs.open;
  assert.equal(job.environment,'production');
  assert.match(job.if,/github\.ref_protected/);
  assert.match(job.if,/github\.run_attempt == 1/);
  assert.equal(job.steps.filter(step=>step.env?.CLOUDFLARE_API_TOKEN).length,1);
  assert.equal(job.steps.at(-1).run,'node --experimental-strip-types scripts/ci/new-core-owner-window.mjs --open');
});
