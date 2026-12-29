import { requireCheck as check } from '../owner-check/provider.mjs';
import { checkInputs,physicalWorker } from '../ci/new-core-release-guard.mjs';
import { correctedTarget } from '../ci/new-core-corrected-window.mjs';
import { pins,verifyModule } from '../ci/new-core-candidates.mjs';
import { deployment,bindingsFor } from '../ci/new-core-owner-placement.mjs';
import { browserHosts } from '../ci/new-core-owner-edge.mjs';

const {accountId,workers}=checkInputs();
const account='/accounts/'+accountId;
const prior=correctedTarget();
const uuid=value=>typeof value==='string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
const sha=value=>typeof value==='string' && /^[a-f0-9]{40}$/.test(value);

// Protected Admin release, run 51974029362, job 160695202605. Its final
// readback replaced Public, Admin and the control panel only. The settings,
// other Workers and application Pages deployment retain their reviewed pins.
const release={sha:'4d5302aa62bb380937d15d782a2c4b2ca54f815b',run:51974029362};
export const originalPublic=Object.freeze({...prior.candidates[0],...release,
  id:'39a7e53c-deba-42aa-86e7-ca5701341d06',deployment:'0269d4be-c86e-48ee-b00c-5bafc54aae61',
  module:'7305699ea32eaf7bb16b6c027debf0f591a879d11ee975f78cdf0bab9d752464'});
const admin={...prior.candidates[1],...release,
  id:'00e3f959-df3e-4aea-9f78-66593ab9dc19',deployment:'84c9f7b7-d582-47bf-a5b5-1f1cd07cc35f',
  module:'b3cfbd9e499a5dc7add8656778aedc0e83c59136470ffd18b79a5d19f93ceba6'};
const unchanged=[2,3].map(i=>({...prior.candidates[i],deployment:prior.placement.deployments[i],
  sha:prior.executableSha,run:prior.restrictedStageRunId}));
export const originalPage=Object.freeze({id:prior.pages[0],sha:prior.pagesSha});
const controlPage={id:'b604246d-9690-4bdb-85a5-05afce214896',sha:release.sha};

function publicTarget(expected) {
  if (expected===undefined) return originalPublic;
  if (expected?.closedParent===true) {
    check(uuid(expected.deployment) && Object.keys(expected).length===2,'beta_closed_deployment');
    return {...originalPublic,deployment:expected.deployment};
  }
  const {id,workerId,module,settings,deployment:placed,sha:commit,run}=expected??{};
  check(workerId===originalPublic.workerId && uuid(id) && id!==originalPublic.id && uuid(placed)
    && placed!==originalPublic.deployment && settings===originalPublic.settings && typeof module==='string'
    && /^[a-f0-9]{64}$/.test(module) && module!==originalPublic.module && sha(commit) && commit!==release.sha
    && ['string','number'].includes(typeof run) && /^[1-9]\d{0,15}$/.test(String(run))
    && Number.isSafeInteger(Number(run)) && Number(run)!==release.run,'beta_public_target');
  return {id,workerId,module,settings,deployment:placed,sha:commit,run};
}

// Never infer a trusted version from a latest upload. The caller supplies only
// the new protected Public deployment and/or the reviewed app Pages receipt.
export async function verifyPlacement(api,expectedPublic,expectedPage=originalPage) {
  const publicPin=publicTarget(expectedPublic);
  check(uuid(expectedPage?.id) && sha(expectedPage.sha) && expectedPage.id!==controlPage.id
    && (expectedPage.id!==originalPage.id || expectedPage.sha===originalPage.sha),'beta_page_target');
  const targets=[publicPin,admin,...unchanged];
  check(new Set(targets.map(t=>t.id)).size===4 && new Set(targets.map(t=>t.deployment)).size===4,'beta_targets');
  const versions=await Promise.all(Object.keys(workers).map(async (logical,i)=>{
    const p=pins[i],pin=targets[i];
    check(physicalWorker(logical)===p.name && pin.workerId===p.id,'beta_identity');
    const v=await api('version',account+'/workers/workers/'+p.id+'/versions/'+pin.id+'?include=modules');
    verifyModule(i,v,pin,pin.sha,'New-Core restricted '+pin.run,true);
    bindingsFor(logical,{id:v.id,resources:{bindings:v.bindings}},pin.id);
    check(await deployment(api,p,pin.id,false)===pin.deployment,'beta_deployment');
    const immutable=await api('immutable',account+'/workers/scripts/'+p.name+'/versions/'+pin.id);
    return {version:v,bindings:bindingsFor(logical,immutable,pin.id)};
  }));
  check(versions.flatMap(v=>v.bindings).length===6,'beta_binding_count');
  const hosts=await Promise.all(['lythaus-web','lythaus-control-panel'].map(async (project,i)=>{
    const page=await api('pages',account+'/pages/projects/'+project);
    const expected=i===0?expectedPage:controlPage;
    const origins=browserHosts(i,page,expected.id,expected.sha);
    const metadata=page.canonical_deployment.deployment_trigger.metadata;
    check(metadata.branch==='main' && metadata.commit_dirty!==true && page.canonical_deployment.is_skipped!==true,
      'beta_pages_source');
    return origins;
  }));
  // Keep the returned version in memory for inheritVersion. Never log its module or bindings.
  return {parent:versions[0].version,publicPin,publicDeployment:publicPin.deployment,pageId:expectedPage.id,hosts};
}

// Discovery for a later review after an emergency closure. Only the deployment
// ID may be rediscovered. The version and contents stay pinned to the release.
export async function inspectClosedParent(api,expectedPage) {
  const id=await deployment(api,pins[0],originalPublic.id,false);
  return verifyPlacement(api,{closedParent:true,deployment:id},expectedPage);
}
