import {isDeepStrictEqual as same} from 'node:util';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {assertClean,checkManifest,physicalWorker} from './new-core-release-guard.mjs';
import {pins,cloudflare,verifyRestrictedSet} from './new-core-candidates.mjs';
import {verifyVersionCredentials} from './verify-scoped-worker-secret-bindings.mjs';
import {verifyFenceSettings,verifyIngressAndWorkflows} from './new-core-owner-review.mjs';
import {inlineDigest} from './new-core-inline-review.mjs';

const {accountId,workers}=checkManifest();
const account='/accounts/'+accountId;
const zone='/zones/7bc572c8b7cd3c00be9c655176c29382';
const requireProof=(ok,code)=>{if(!ok) throw Error('restricted_readback_'+code);};
const uuid=x=>typeof x==='string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x);

export async function closedIngress(api) {
  const [rules,queues,cron,objects]=await Promise.all([
    api('edge',zone+'/rulesets/phases/http_request_firewall_custom/entrypoint'),
    api('async',account+'/queues?per_page=100'),
    api('cron',account+'/workers/scripts/'+pins[2].name+'/schedules'),
    api('admission',account+'/r2/buckets/lythaus-audit-archive-dev/objects?prefix=restricted-application%2Fcurrent.json&per_page=2'),
  ]);
  verifyFenceSettings(rules,queues);
  requireProof(same(cron.schedules,[]) && same(objects,[]),'window');
  await verifyIngressAndWorkflows(api);
}

export async function deployment(api,p,expected,previous) {
  requireProof(uuid(expected) && pins.includes(p),'identity');
  const [worker,history]=await Promise.all([
    api('identity',account+'/workers/workers/'+p.id),
    api('weights',account+'/workers/scripts/'+p.name+'/deployments'),
  ]);
  const current=history.deployments?.[0];
  requireProof(worker.id===p.id && worker.name===p.name && worker.subdomain?.enabled===false
    && worker.subdomain.previews_enabled===false,'alternate_url');
  requireProof(uuid(current?.id) && current.versions?.length===1
    && current.versions[0].version_id===expected && current.versions[0].percentage===100
    && (previous ? expected===p.version && current.id===p.deploy : expected!==p.version && current.id!==p.deploy),'weight');
  return current.id;
}

export function bindingsFor(logical,record,id,postSafety=false) {
  const list=record.resources?.bindings;
  requireProof(Object.hasOwn(workers,logical) && record.id===id && Array.isArray(list)
    && new Set(list.map(b=>b.name)).size===list.length,'script_version');
  assertClean(JSON.stringify(list));
  verifyVersionCredentials(logical,list,{exactSecrets:true,ownerApplication:true,postSafety});
  const actual=list.filter(b=>b.type==='hyperdrive').map(b=>[b.name,b.id]).sort();
  requireProof(same(actual,Object.entries(workers[logical]).sort()) && list.every(b=>typeof b.name==='string'
    && !/DATABASE_URL|POSTGRES_URL|PGHOST/i.test(b.name)
    && (!b.name.startsWith('DB_') || b.type==='hyperdrive')),'database');
  return actual;
}

export async function readPlacement(api,plan,placed) {
  return await inspectBindings(api,plan,placed,closedIngress);
}

export async function installedBindings(api,plan) {
  return await inspectBindings(api,plan,Object.values(plan.versions),null);
}

export async function legacyPresent(api) {
  const inventory=await api('retirement_inventory',account+'/workers/workers?per_page=100');
  const legacy=pins[4];
  requireProof(Array.isArray(inventory) && inventory.length<100 && pins.slice(0,4).every(p=>
    inventory.filter(w=>w.name===p.name && w.id===p.id).length===1),'inventory');
  const matches=inventory.filter(w=>w.name===legacy.name || w.id===legacy.id);
  if(!matches.length) return false;
  requireProof(matches.length===1 && matches[0].id===legacy.id && matches[0].name===legacy.name,'legacy_identity');
  return true;
}

async function inspectBindings(api,plan,placed,boundary) {
  requireProof(plan.application===true && plan.publicTraffic===false && plan.ownerTestingOnly===true
    && same(plan.workers,workers) && Array.isArray(placed) && placed.every(uuid)
    && placed.every(id=>plan.candidates.some(c=>c.id===id)) && new Set(placed).size===placed.length,'scope');
  if (boundary) await boundary(api);
  const latest=await verifyRestrictedSet(api,plan);
  const services=[];
  for(const [index,logical] of Object.keys(workers).entries()){
    const p=pins[index],id=latest[p.id];
    requireProof(physicalWorker(logical)===p.name,'physical');
    const active=placed.includes(id);
    const version=active?id:p.version;
    const deploymentId=await deployment(api,p,version,!active);
    const record=await api('immutable',account+'/workers/scripts/'+p.name+'/versions/'+version);
    requireProof(record.id===version && Array.isArray(record.resources?.bindings),'immutable');
    const databases=active?bindingsFor(logical,record,id):[];
    services.push({logical,physical:p.name,version,deploymentId,weight:100,active,databases});
  }
  const legacyAdminStillPresent=boundary!==null || await legacyPresent(api);
  if(legacyAdminStillPresent) {
    const legacy=pins[4];
    await deployment(api,legacy,legacy.version,true);
  }
  if (boundary) await boundary(api);
  for(const [index,row] of services.entries())
    requireProof(await deployment(api,pins[index],row.version,!row.active)===row.deploymentId,'changed');
  const count=services.reduce((n,item)=>n+item.databases.length,0);
  return {sha:plan.sha,services,count,legacyAdminStillPresent,routeSwitchVerified:false,
    placementDigest:inlineDigest(services),activationAuthorized:false};
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  try {
    const plan=JSON.parse(readFileSync(process.argv[2]));
    const receipt=await readPlacement(cloudflare(process.env.CLOUDFLARE_API_TOKEN),plan,Object.values(plan.versions));
    requireProof(receipt.count===6,'incomplete');
    console.log(JSON.stringify(receipt));
  } catch {console.error('Active restricted placement unverified. Preserve the fence.');process.exitCode=1;}
}
