import { createHash } from 'node:crypto';
import { isDeepStrictEqual as equal } from 'node:util';
import { TARGET, accessEvidence } from '../ci/lythaus-new-core-isolation-review.mjs';
import { ACCOUNT, ZONE, SCRIPT, RECORDED_WORKER, RECORDED_WORKER_ID, RECORDED_ROUTE_ID,
  ROUTED_PARENT_ID, ROUTED_CHILD_ID, ROUTED_REPAIR_ID, ROUTED_BINDING_ID } from '../ci/new-core-isolated-cloudflare.mjs';
import { workerBoundaryEvidence, scriptLoggingEvidence } from '../ci/new-core-isolated-worker-boundary.mjs';
import { checkOrigin, pools } from '../probes/new-core-private/control.mjs';

export const parentId = '260d15e3-dd61-47db-bbf4-5dd3839141a5';
const prior = [ROUTED_PARENT_ID, ROUTED_CHILD_ID, ROUTED_REPAIR_ID, ROUTED_BINDING_ID, parentId,
  'b1335f16-727c-484a-a8eb-a96154a0fb03'];
const deploymentId = '9a2ebdb2-33e2-4c8c-8315-010140aeb6c0';
const accessId = 'edd1c92d-bb85-4cd3-b31b-5971a7b12d13';
const versions = RECORDED_WORKER+'/versions';
const deployments = SCRIPT+'/deployments';
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const key = {name:'ACCESS_SUBJECT_HMAC_KEY',type:'secret_text'};
export const hash = bytes => createHash('sha256').update(bytes).digest('hex');
export class Refusal extends Error {}
export function requireCheck(ok,stage) {
  if (!ok) throw new Refusal(stage);
}

export function client(token) {
  requireCheck(token,'credentials');
  return async function request(stage,path,body) {
    const method = body ? 'POST' : 'GET';
    requireCheck(!body || path === versions+'?deploy=false' || path === deployments,'write_scope');
    let response, data;
    try {
      response = await fetch('https://api.cloudflare.com/client/v4'+path,{
        method,redirect:'error',signal:AbortSignal.timeout(20000),
        headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(body),
      });
      data = await response.json();
    } catch { throw new Refusal(stage+'_transport'); }
    requireCheck(response.ok && data.success === true,stage+'_http_'+response.status);
    if (path.includes('per_page=')) {
      const info = data.result_info;
      requireCheck(Array.isArray(data.result) && info?.page === 1 && info.total_count === data.result.length
        && (info.total_pages ?? 1) === 1,stage+'_pagination');
    }
    return data.result;
  };
}

export function candidate({sha,runId,owner,team,aud,bytes}) {
  requireCheck(/^[a-f0-9]{40}$/.test(sha) && /^[1-9][0-9]+$/.test(runId)
    && /^[^@\s]+@[^@\s]+$/.test(owner) && /^[a-z0-9-]+\.cloudflareaccess\.com$/.test(team)
    && /^[a-f0-9]{64}$/.test(aud) && Buffer.isBuffer(bytes) && bytes.length>0,'build_scope');
  return {
    annotations:{'workers/tag':sha,'workers/message':'isolated owner read '+runId},
    compatibility_date:'2026-07-27',compatibility_flags:['nodejs_compat'],main_module:'panel.js',
    modules:[{name:'panel.js',content_type:'application/javascript+module',content_base64:bytes.toString('base64')}],
    bindings:[
      {name:key.name,type:'inherit',version_id:parentId},
      {name:'OWNER_PIN',type:'secret_text',text:hash('lythaus:owner-panel:v1:'+sha+':'+owner.toLowerCase())},
      {name:'OWNER_SOURCE',type:'plain_text',text:sha},
      {name:'ACCESS_TEAM_DOMAIN',type:'plain_text',text:team},
      {name:'ACCESS_AUDIENCES',type:'plain_text',text:aud},
      {name:'WORKER_VERSION',type:'version_metadata'},
      {name:'DB_ADMIN_FRESH',type:'hyperdrive',id:pools.ADMIN},
      {name:'DB_PRIVACY_FRESH',type:'hyperdrive',id:pools.PRIVACY},
    ],
  };
}

export function verifyChild(child,id,wanted) {
  const expected = wanted.bindings.map(b => ['inherit','secret_text'].includes(b.type)
    ? {name:b.name,type:'secret_text'} : b);
  requireCheck(uuid.test(id) && !prior.includes(id) && child?.id === id && child.number === prior.length+1
    && Object.keys(wanted.annotations).every(k=>child.annotations?.[k] === wanted.annotations[k])
    && child.compatibility_date === wanted.compatibility_date && equal(child.compatibility_flags,wanted.compatibility_flags)
    && equal(child.urls,[]) && child.assets == null && child.main_module === wanted.main_module
    && child.modules?.length === 1 && Object.entries(wanted.modules[0]).every(([k,v])=>child.modules[0][k]===v),
  'module_readback');
  requireCheck(child.bindings?.length === expected.length
    && expected.every(b=>child.bindings.some(actual=>equal(actual,b))),'bindings_readback');
}

export async function inspect(api,ctx,id,active = false) {
  const page = '?per_page=100&page=1';
  const apps = ACCOUNT+'/access/apps';
  const [worker,settings,routes,inventory,schedule,applications,policies,org,parent,history] = await Promise.all([
    api('worker',RECORDED_WORKER),api('logging',SCRIPT+'/script-settings'),api('routes',ZONE+'/workers/routes'),
    api('versions',versions+page),api('cron',SCRIPT+'/schedules'),api('apps',apps+page),
    api('policies',apps+'/'+accessId+'/policies'+page),api('issuer',ACCOUNT+'/access/organizations'),
    api('parent',versions+'/'+parentId+'?include=modules'),api('deployments',deployments),
  ]);
  const boundary = workerBoundaryEvidence(worker,RECORDED_WORKER_ID,TARGET.worker);
  requireCheck(Object.values(boundary.checks).every(Boolean) && scriptLoggingEvidence(settings,boundary).disabled,'boundary');
  const attached = routes.filter(r=>r.script === TARGET.worker || r.pattern.includes(TARGET.hostname));
  requireCheck(attached.length === 1 && attached[0].script === TARGET.worker && attached[0].id === RECORDED_ROUTE_ID
    && attached[0].pattern === TARGET.hostname+'/*' && attached[0].request_limit_fail_open === false
    && equal(schedule.schedules,[]),'route');
  const evidence = accessEvidence(applications,policies,ctx.owner);
  const app = applications.find(a=>a.id === accessId);
  requireCheck(evidence.intendedOwnerVerified && evidence.applicationId === accessId
    && app.session_duration === '1h','owner_policy');
  const plain = name=>parent.bindings.find(b=>b.type==='plain_text' && b.name===name)?.text;
  requireCheck(parent.id === parentId && parent.number === 5 && equal(parent.urls,[])
    && parent.annotations?.['workers/tag'] === 'fc1dce9683219edee3312cf339526b2850385aa2'
    && parent.bindings.some(b=>equal(b,key)) && plain('ACCESS_TEAM_DOMAIN') === org.auth_domain
    && plain('ACCESS_AUDIENCES') === app.aud && plain('EXPECTED_HOSTNAMES') === TARGET.hostname
    && parent.bindings.some(b=>b.name==='DB_ADMIN_FRESH' && b.type==='hyperdrive' && b.id===pools.ISOLATED),'parent');
  for (const name of ['ADMIN','PRIVACY','ISOLATED']) {
    const config = await api('pool_'+name,ACCOUNT+'/hyperdrive/configs/'+pools[name]);
    try { checkOrigin(name,config); } catch { throw new Refusal('origin_'+name); }
  }
  const ids = id ? [...prior,id] : prior;
  requireCheck(inventory.length === ids.length && ids.every(i=>inventory.some(v=>v.id===i)),'version_inventory');
  const live = (history.deployments ?? history)[0];
  requireCheck((active ? uuid.test(live?.id) && live.id!==deploymentId : live?.id===deploymentId)
    && live.versions?.length===1 && live.versions[0].percentage===100
    && live.versions[0].version_id===(active ? id : parentId),'active_deployment');
  const wanted = candidate({...ctx,aud:app.aud,team:org.auth_domain});
  if (id) verifyChild(await api('child',versions+'/'+id+'?include=modules'),id,wanted);
  return {wanted,deployment:live.id};
}

export async function deploy(api,ctx,recheck,read = inspect) {
  const {wanted} = await read(api,ctx);
  await recheck();
  const child = await api('stage',versions+'?deploy=false',wanted);
  const id = child?.id;
  requireCheck(uuid.test(id) && !prior.includes(id),'stage_identity');
  console.log('Non-serving version '+id);
  const before = await read(api,ctx,id);
  requireCheck(equal(wanted,before.wanted),'staged_scope_changed');
  await recheck();
  const switched = await api('activate',deployments,{strategy:'percentage',
    versions:[{version_id:id,percentage:100}],annotations:{'workers/message':wanted.annotations['workers/message']}});
  const live = await read(api,ctx,id,true);
  requireCheck(equal(wanted,live.wanted) && switched.id===live.deployment,'activation_readback');
  return {worker:TARGET.worker,version:id,source:ctx.sha,moduleSha256:hash(ctx.bytes),
    deployment:live.deployment,isolatedPercent:100,canonicalWorkersChanged:0};
}
