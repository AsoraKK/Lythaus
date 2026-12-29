import assert from 'node:assert/strict';
import { test,before } from 'node:test';
import { createHash,randomUUID } from 'node:crypto';
import { registerHooks } from 'node:module';
import { pins,stagedSettings,verifyModule as verifyBytes } from '../ci/new-core-candidates.mjs';
import { checkManifest } from '../ci/new-core-release-guard.mjs';
import { correctedTarget } from '../ci/new-core-corrected-window.mjs';
import { browserHosts as verifyBrowser } from '../ci/new-core-owner-edge.mjs';
import { originalPage,originalPublic,verifyPlacement } from '../private-beta/placement.mjs';

const {accountId,workers}=checkManifest();
const base='/accounts/'+accountId;
const prior=correctedTarget();
const control={id:'b604246d-9690-4bdb-85a5-05afce214896',sha:'4d5302aa62bb380937d15d782a2c4b2ca54f815b'};
const admin={id:'00e3f959-df3e-4aea-9f78-66593ab9dc19',deployment:'84c9f7b7-d582-47bf-a5b5-1f1cd07cc35f',
  module:'b3cfbd9e499a5dc7add8656778aedc0e83c59136470ffd18b79a5d19f93ceba6',sha:control.sha,run:51974029362};
const historical=[originalPublic,admin,...[2,3].map(i=>({...prior.candidates[i],deployment:prior.placement.deployments[i],
  sha:prior.executableSha,run:prior.restrictedStageRunId}))];
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const messages=['public','admin','jobs','coordinator'];
const emailKey='TRANSACTIONAL_EMAIL_ENCRYPTION_KEY_V1';
const secrets=[
  ['AUTH_PASSWORD_PEPPER_V1','JWT_PRIVATE_KEY','JWT_KEY_ID','JWT_PUBLIC_JWKS','PII_ENCRYPTION_KEY_V1','PII_HMAC_KEY_V1',emailKey,'TURNSTILE_SECRET_KEY'],
  ['ACCESS_SUBJECT_HMAC_KEY','PII_ENCRYPTION_KEY_V1','OWNER_PIN'],
  ['DATABASE_READINESS_TOKEN',emailKey],
  ['DATABASE_READINESS_TOKEN','AUTH_ACCEPTANCE_STATE_ENCRYPTION_KEY_V1'],
];
const drives=Object.values(workers).map(map=>Object.entries(map).map(([name,id])=>({type:'hyperdrive',name,id})));
function version(i,pin=historical[i]) {
  const source=pin.id===historical[i].id?messages[i]:'new reader';
  return {id:pin.id,main_module:'index.js',compatibility_date:'2026-01-01',compatibility_flags:[],urls:[],
    annotations:{'workers/tag':pin.sha,'workers/message':'New-Core restricted '+pin.run},
    modules:[{name:'index.js',content_base64:Buffer.from(source).toString('base64')}],
    bindings:[...secrets[i].map(name=>({name,type:'secret_text'})),...structuredClone(drives[i])]};
}

// No production bundle or private control-panel alias belongs in a fixture.
// Substitute only these test dependencies for a second, isolated module import.
// The real module/secret, immutable binding and deployment validators still run.
export {pins};
export function verifyModule(i,v,pin,sha,message,owner) {
  const known=pin.id===historical[i].id;
  if(known) assert.equal(pin.module,historical[i].module);
  assert.equal(pin.settings,prior.candidates[i].settings);
  verifyBytes(i,v,{...pin,module:known?hash(messages[i]):pin.module,settings:stagedSettings(version(i))},sha,message,owner);
}
export function browserHosts(i,page,id,sha) {
  if(i===0) return verifyBrowser(i,page,id,sha);
  assert.deepEqual({id,sha},control);
  assert.equal(page.canonical_deployment.id,id);
  assert.equal(page.canonical_deployment.deployment_trigger.metadata.commit_hash,sha);
  return ['https://admin.lythaus.co','https://control.invalid','https://immutable.invalid'];
}
let fixture;
before(async()=>{
  const path=new URL('../private-beta/placement.mjs?synthetic',import.meta.url).href;
  const hook=registerHooks({resolve(name,context,next){
    if(context.parentURL===path && ['../ci/new-core-candidates.mjs','../ci/new-core-owner-edge.mjs'].includes(name))
      return {url:import.meta.url,shortCircuit:true};
    return next(name,context);
  }});
  try {fixture=await import(path);} finally {hook.deregister();}
});

function provider(publicPin=originalPublic,app=originalPage) {
  const reads=[],rows=new Map(),live=[publicPin,...historical.slice(1)];
  const services=live.map((pin,i)=>{
    const p=pins[i],v=version(i,pin),identity={id:p.id,name:p.name,subdomain:{enabled:false,previews_enabled:false}};
    const immutable={id:pin.id,resources:{bindings:structuredClone(v.bindings)}};
    const active={id:pin.deployment,versions:[{version_id:pin.id,percentage:100}]};
    const worker=base+'/workers/workers/'+p.id,script=base+'/workers/scripts/'+p.name;
    rows.set(worker,identity);
    rows.set(worker+'/versions/'+pin.id+'?include=modules',v);
    rows.set(script+'/deployments',{deployments:[active]});
    rows.set(script+'/versions/'+pin.id,immutable);
    return {v,active,identity,immutable};
  });
  const pages=[app,control].map(({id,sha},i)=>{
    const name=i?'lythaus-control-panel':'lythaus-web',alias='lythaus-web.pages.dev';
    const page={name,id:'d00dfa8e-e4e1-47e0-8387-e3bc24de3493',subdomain:alias,domains:['app.lythaus.co',alias],
      production_branch:'main',canonical_deployment:{id,url:'https://'+id.slice(0,8)+'.'+alias,environment:'production',
        aliases:['https://app.lythaus.co'],latest_stage:{status:'success'},deployment_trigger:{metadata:{branch:'main',commit_hash:sha}}}};
    rows.set(base+'/pages/projects/'+name,page);
    return page;
  });
  const api=async(stage,path,...body)=>{
    assert.equal(body.length,0);
    assert.ok(rows.has(path));
    reads.push(path);
    return rows.get(path);
  };
  return {services,pages,api,reads};
}

test('the protected receipt is the only original parent and rejects synthetic bytes without test dependencies',async()=>{
  assert.equal(originalPublic.id,'39a7e53c-deba-42aa-86e7-ca5701341d06');
  assert.equal(originalPublic.deployment,'0269d4be-c86e-48ee-b00c-5bafc54aae61');
  assert.equal(originalPublic.module,'7305699ea32eaf7bb16b6c027debf0f591a879d11ee975f78cdf0bab9d752464');
  assert.equal(originalPublic.run,51974029362);
  assert.equal(originalPublic.sha,control.sha);
  await assert.rejects(verifyPlacement(provider().api),/prior_module/);
});

test('only GETs, all four active Workers, six bindings and both canonical projects are verified',async()=>{
  const f=provider();
  const result=await fixture.verifyPlacement(f.api);
  assert.equal(new Set(f.reads).size,18);
  assert.equal(result.parent,f.services[0].v);
  assert.deepEqual(result.publicPin,originalPublic);
  assert.equal(result.publicDeployment,originalPublic.deployment);
  assert.equal(result.pageId,originalPage.id);
  assert.deepEqual(result.hosts.map(h=>h[0]),['https://app.lythaus.co','https://admin.lythaus.co']);
});

test('only a new Public module under unchanged settings and an exact app commit may replace the pins',async()=>{
  const candidate={...originalPublic,id:randomUUID(),deployment:randomUUID(),module:hash('new reader'),sha:'b'.repeat(40),run:'9912'};
  const page={id:randomUUID(),sha:candidate.sha};
  const f=provider(candidate,page);
  const placed=await fixture.verifyPlacement(f.api,candidate,page);
  assert.equal(placed.publicPin.id,candidate.id);
  assert.equal(placed.pageId,page.id);
  for(const delta of [{settings:hash('changed')},{id:originalPublic.id},{workerId:pins[1].id},{sha:control.sha},
    {run:'0'},{id:'../another'},{module:originalPublic.module},{deployment:originalPublic.deployment}]) {
    await assert.rejects(verifyPlacement(f.api,{...candidate,...delta},page),/beta_public_target/);
  }
  await assert.rejects(fixture.verifyPlacement(f.api,{...candidate,module:hash('wrong')},page),/prior_module/);
  await assert.rejects(fixture.verifyPlacement(f.api,candidate,{...page,sha:'c'.repeat(40)}),/window_pages/);
});

test('stale, split, exposed, unbound, unrelated or replaced services and Pages cannot satisfy placement',async()=>{
  for(const change of [
    f=>{f.services[0].active.versions[0].percentage=99;},
    f=>{f.services[0].active.versions.push({version_id:randomUUID(),percentage:0});},
    f=>{f.services[0].identity.subdomain.previews_enabled=true;},
    f=>{f.services[1].identity.subdomain.enabled=true;},
    f=>{f.services[1].v.modules[0].content_base64='AAAA';},
    f=>{f.services[1].immutable.resources.bindings.shift();},
    f=>{f.services[2].immutable.resources.bindings.at(-1).id='f'.repeat(32);},
    f=>{f.services[2].v.bindings.push({name:'OTHER',type:'secret_text'});},
    f=>{f.services[3].active.id=randomUUID();},
    f=>{f.services[3].v.annotations['workers/tag']='b'.repeat(40);},
    f=>{f.pages[0].domains.push('extra.invalid');},
    f=>{f.pages[0].canonical_deployment.aliases=[];},
    f=>{f.pages[0].canonical_deployment.deployment_trigger.metadata.branch='preview';},
    f=>{f.pages[1].canonical_deployment.deployment_trigger.metadata.commit_dirty=true;},
    f=>{f.pages[1].canonical_deployment.id=randomUUID();},
  ]) {
    const f=provider();
    change(f);
    await assert.rejects(fixture.verifyPlacement(f.api));
  }
});

test('closure may rediscover only the deployment of the exact original parent',async()=>{
  const deployment=randomUUID(),f=provider({...originalPublic,deployment});
  await assert.rejects(fixture.verifyPlacement(f.api),/beta_deployment/);
  assert.equal((await fixture.inspectClosedParent(f.api)).publicDeployment,deployment);
  assert.equal((await fixture.verifyPlacement(f.api,{closedParent:true,deployment})).publicPin.id,originalPublic.id);
  await assert.rejects(verifyPlacement(f.api,{closedParent:true,deployment,id:randomUUID()}),/beta_closed_deployment/);
  f.services[0].active.versions[0].version_id=randomUUID();
  await assert.rejects(fixture.inspectClosedParent(f.api),/weight/);
});
