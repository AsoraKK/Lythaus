import { verifyProxy } from './tls.mjs';
import { ramp,cleanRamp,describe } from './ramp.mjs';
import { batch, cleanBatch } from './capacity.mjs';
import { readFileSync } from 'node:fs';
import { randomUUID, createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { account, authorize, checkOrigin, checkSmoke, pools, requireSafe } from './control.mjs';

let stage = 'approval';
const env = process.env;
async function api(path, method='GET', body, absent=false) {
  const multipart = body instanceof FormData;
  const response = await fetch('https://api.cloudflare.com/client/v4/accounts/'+account+path,{
    method,redirect:'error',signal:AbortSignal.timeout(15000),
    headers:{authorization:'Bearer '+env.CLOUDFLARE_API_TOKEN,...(multipart?{}:{'content-type':'application/json'})},
    body:multipart?body:JSON.stringify(body),
  });
  if (absent) {
    requireSafe(response.status===404);
    return;
  }
  if (response.status===204 && method==='DELETE') return;
  const data = await response.json();
  requireSafe(response.ok && data.success===true);
  return data.result;
}

export async function execute(env, api, authorize, bundle, wait=delay, tls=verifyProxy) {
  requireSafe(env.GITHUB_JOB==='probe' && env.CLOUDFLARE_API_TOKEN);
  const id = 'pool-'+env.GITHUB_RUN_ID+'-'+randomUUID().slice(0,12);
  const name = 'lythaus-'+id;
  const grouped = env.POOL_SCOPE==='full' || env.POOL_SCOPE==='burst';
  const worker = '/workers/scripts/'+name, flow = '/workflows/'+name, instance = flow+'/instances/'+id;
  requireSafe(/export\s*\{\s*PoolCheck\s*\};/.test(bundle.toString()) && !/export default/.test(bundle.toString()));
  console.log(name,createHash('sha256').update(bundle).digest('hex'));
  stage='origin_inventory';
  for (const [binding,config] of Object.entries(pools)) checkOrigin(binding,await api('/hyperdrive/configs/'+config));
  stage='proxy_tls';
  await tls();
  stage='name_availability';
  await api(worker+'/settings','GET',undefined,true);
  await api(flow,'GET',undefined,true);
  await authorize(env);
  const expiry = new Date(Date.now()+480000).toISOString();
  const bindings = Object.entries(pools).filter(([role])=>env.POOL_SCOPE!=='ramp' || role!=='ISOLATED').map(([name,id])=>({name,id,type:'hyperdrive'}));
  bindings.push({name:'PROBE_ID',type:'plain_text',text:id},{name:'EXPIRES_AT',type:'plain_text',text:expiry});
  if (grouped || env.POOL_SCOPE==='ramp') bindings.push({name:'CAPACITY',type:'plain_text',text:env.POOL_SCOPE});
  const form = new FormData();
  form.set('metadata',JSON.stringify({main_module:'worker.js',compatibility_date:'2026-07-27',
    compatibility_flags:['nodejs_compat'],bindings,observability:{enabled:false}}));
  form.set('worker.js',new Blob([bundle],{type:'application/javascript+module'}),'worker.js');
  let failed=false;
  let scriptId, flowId, started=false, terminal=false, flowAttempted=false;
  const owned = async () => {
    const state = await api(worker+'/deployments');
    const versions = state.deployments[0].versions;
    requireSafe(state.deployments.length===1 && versions.length===1 && versions[0].percentage===100);
    const version = await api(worker+'/versions/'+versions[0].version_id);
    requireSafe(version.id===versions[0].version_id && version.resources.bindings.length===bindings.length
      && bindings.every(b=>version.resources.bindings.some(v=>Object.entries(b).every(([k,val])=>v[k]===val))));
    return version.id;
  };
  try {
    stage='private_upload';
    await api(worker,'PUT',form);
    stage='binding_readback';
    scriptId=await owned();
    console.log('Private Worker version',scriptId);
    stage='disable_ingress';
    await api(worker+'/subdomain','POST',{enabled:false,previews_enabled:false});
    const access=await api(worker+'/subdomain');
    requireSafe(access.enabled===false && access.previews_enabled===false);
    stage='workflow_creation';
    flowAttempted=true;
    const created=await api(flow,'PUT',{script_name:name,class_name:'PoolCheck',schedules:[]});
    requireSafe(created.id && created.version_id && created.script_name===name && created.class_name==='PoolCheck');
    flowId=created.id;
    stage='module_readback';
    const matches=(await api('/workers/workers')).filter(w=>w.name===name);
    requireSafe(matches.length===1 && /^[a-f0-9-]{32,36}$/.test(matches[0].id));
    const uploaded=await api('/workers/workers/'+matches[0].id+'/versions/'+scriptId+'?include=modules');
    requireSafe(uploaded.id===scriptId && uploaded.main_module==='worker.js' && uploaded.modules.length===1
      && uploaded.modules[0].name==='worker.js' && uploaded.modules[0].content_type==='application/javascript+module'
      && Buffer.from(uploaded.modules[0].content_base64,'base64').equals(bundle));
    stage='final_review';
    await authorize(env);
    stage='recheck_origins';
    for (const [binding,config] of Object.entries(pools)) checkOrigin(binding,await api('/hyperdrive/configs/'+config));
    const ingress=await api(worker+'/subdomain');
    requireSafe(ingress.enabled===false && ingress.previews_enabled===false);
    const current=await api(flow);
    const cron=await api(worker+'/schedules');
    const versions=await api(flow+'/versions');
    requireSafe(current.id===flowId && current.script_name===name && current.class_name==='PoolCheck'
      && !current.script_deleted && (current.schedules===undefined || current.schedules?.length===0)
      && cron.schedules?.length===0 && versions.length===1 && versions[0].workflow_id===flowId
      && versions[0].id===created.version_id && versions[0].class_name==='PoolCheck');
    requireSafe(await owned()===scriptId && Date.parse(expiry)-Date.now()>90000);
    stage='single_invocation';
    started=true;
    if (env.POOL_SCOPE==='ramp') {
      return await ramp({api,flow,flowId,id,version:created.version_id,wait,expires:Date.parse(expiry),report:code=>{stage=code;}});
    }
    if (grouped) {
      stage='capacity_batch';
      return await batch({api,flow,flowId,id,version:created.version_id,scope:env.POOL_SCOPE,wait,report:code=>{stage=code;}});
    }
    const invocation=await api(flow+'/instances','POST',{instance_id:id});
    requireSafe(invocation.id===id && invocation.workflow_id===flowId && invocation.version_id===created.version_id);
    stage='physical_readback';
    const deadline=Date.now()+75000;
    for (let i=0;i<30 && Date.now()<deadline;i++) {
      await wait(2000);
      const result=await api(instance);
      if (!['complete','errored','terminated'].includes(result.status)) continue;
      terminal=true;
      stage='workflow_terminal_status';
      if (!result.success || result.error) console.log(JSON.stringify(describe(result)));
      const reason=result.error?.message;
      if (typeof reason==='string' && /^pool_(identity|overlap|rollback|recovery|close|connect|negative|admission)_failed$/.test(reason)) stage=reason;
      requireSafe(result.status==='complete' && result.success===true && !result.error && result.versionId===created.version_id);
      stage='result_validation';
      return checkSmoke(result.output);
    }
    throw Error();
  } catch (error) {
    failed=true;
    console.error('Primary failure at '+stage);
    throw error;
  } finally {
    const previous=stage;
    stage='cleanup_requires_reconciliation';
    try {
      let observed;
      try { observed=await owned(); }
      catch { await wait(1500); observed=await owned(); }
      requireSafe(!scriptId || observed===scriptId);
      if (!flowId && flowAttempted) {
        const candidate=await api(flow);
        requireSafe(candidate.id && candidate.script_name===name && candidate.class_name==='PoolCheck'
          && (await api(flow+'/instances')).length===0);
        flowId=candidate.id;
      }
      if (flowId) {
        requireSafe((await api(flow)).id===flowId);
        if (started && grouped) await cleanBatch({api,flow,flowId,id,wait});
        if (started && env.POOL_SCOPE==='ramp') await cleanRamp({api,flow,flowId,id,wait});
        else if (started && !grouped) {
          if (!terminal) {
            const result=await api(instance);
            if (!['complete','terminated','errored'].includes(result.status)) {
              await api(instance+'/status','PATCH',{status:'terminate'});
              await wait(3000);
              requireSafe((await api(instance)).status==='terminated');
            }
          }
          await api(instance,'DELETE');
        }
        await api(flow,'DELETE');
      }
      await api(flow,'GET',undefined,true);
      requireSafe(await owned()===observed);
      await api(worker,'DELETE');
      await api(worker+'/settings','GET',undefined,true);
      console.log('Private resources removed');
    } catch (cleanup) {
      console.error('Private cleanup requires reconciliation');
      if (!failed) throw cleanup;
    }
    stage=previous;
  }
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) try {
  const comment=await authorize(env);
  if (env.GITHUB_JOB==='plan') console.log(comment);
  else if (process.argv[2]==='run') console.log(JSON.stringify(await execute(env,api,authorize,
    readFileSync('node_modules/.pool-dry-run/worker.js'))));
} catch {
  console.error('Private pool check stopped at '+stage);
  process.exitCode=1;
}
