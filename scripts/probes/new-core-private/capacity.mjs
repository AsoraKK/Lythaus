import { describe } from './ramp.mjs';
import { pools, requireSafe } from './control.mjs';

const names=Object.keys(pools);
const ids=id=>Array.from({length:6},(_,i)=>id+'-'+i);
const terminal=status=>['complete','errored','terminated'].includes(status);

function checkRoles(timings,wanted) {
  requireSafe(Array.isArray(timings) && timings.length===wanted.length
    && names.every(name=>timings.filter(t=>t.role===name).length===wanted.filter(n=>n===name).length));
}

export function qualify(samples,now=Date.now(),report=()=>{}) {
  const hashes=new Set(), timings=[];
  let start=0,end=Infinity;
  requireSafe(samples.length===6);
  for (const [i,s] of samples.entries()) {
    const wanted=i===5?Array(5).fill('ISOLATED'):names;
    report('held_sample_'+i);
    requireSafe(s.status==='POOL_CAPACITY_SAMPLE' && s.roles===wanted.length
      && s.distinctBackends===wanted.length && s.maxConnections===50 && s.reservedConnections===3
      && s.backendHashes.length===wanted.length && s.timings.length===wanted.length
      && Number.isSafeInteger(s.windowStartMs) && Number.isSafeInteger(s.windowEndMs)
      && s.windowStartMs>=now-120000 && s.windowEndMs<=now+5000
      && s.overlapMs===s.windowEndMs-s.windowStartMs && s.overlapMs>=10000);
    report('held_distinct_backends_'+i);
    for (const hash of s.backendHashes) {
      requireSafe(typeof hash==='string' && /^[a-f0-9]{64}$/.test(hash) && !hashes.has(hash));
      hashes.add(hash);
    }
    start=Math.max(start,s.windowStartMs);
    end=Math.min(end,s.windowEndMs);
    report('held_roles_'+i);
    checkRoles(s.timings,wanted);
    report('held_timing_'+i);
    for (const {role,connectMs,totalMs} of s.timings) {
      requireSafe(Number.isFinite(connectMs) && connectMs>=0 && Number.isFinite(totalMs)
        && totalMs>=connectMs && totalMs<=45000);
      timings.push({role,connectMs,totalMs});
    }
  }
  report('held_global_overlap');
  requireSafe(hashes.size===35 && end-start>=5000);
  const values=timings.map(t=>t.connectMs).sort((a,b)=>a-b);
  return {status:'POOL_OVERLAP_VERIFIED',sessions:35,overlapMs:end-start,start,end,
    connectP95Ms:values[Math.ceil(values.length*0.95)-1],maxConnectMs:values.at(-1),
    byRole:names.map(role=>{
      const group=timings.filter(t=>t.role===role);
      return {role,count:group.length,maxConnectMs:Math.max(...group.map(t=>t.connectMs)),
        maxTotalMs:Math.max(...group.map(t=>t.totalMs))};
    })};
}

export function qualifyBurst(samples,now=Date.now(),report=()=>{}) {
  requireSafe(samples.length===6);
  const timings=[];
  let start=0,end=Infinity;
  for (const [i,s] of samples.entries()) {
    const wanted=i===5?Array(5).fill('ISOLATED'):names;
    report('short_sample_'+i);
    requireSafe(s.status==='POOL_BURST_SAMPLE' && s.roles===wanted.length
      && s.maxConnections===50 && s.reservedConnections===3 && s.timings.length===wanted.length
      && Number.isSafeInteger(s.windowStartMs) && Number.isSafeInteger(s.windowEndMs)
      && s.windowStartMs>=now-120000 && s.windowEndMs<=now+5000
      && s.overlapMs===s.windowEndMs-s.windowStartMs && s.overlapMs>0);
    start=Math.max(start,s.windowStartMs);
    end=Math.min(end,s.windowEndMs);
    report('short_roles_'+i);
    checkRoles(s.timings,wanted);
    report('short_timing_'+i);
    for (const {role,connectMs,totalMs,roundMs} of s.timings) {
      requireSafe(Number.isFinite(connectMs) && connectMs>=0 && Number.isFinite(totalMs)
        && totalMs>=connectMs && totalMs<=45000 && Array.isArray(roundMs) && roundMs.length===3
        && roundMs.every(value=>Number.isFinite(value) && value>=0 && value<=totalMs));
      timings.push({role,connectMs,roundMs});
    }
  }
  report('short_global_overlap');
  requireSafe(timings.length===35 && start<end);
  const p95=values=>values.sort((a,b)=>a-b)[Math.ceil(values.length*0.95)-1];
  const durations=timings.flatMap(t=>t.roundMs);
  return {status:'SHORT_TRANSACTIONS_VERIFIED',clients:35,rounds:durations.length,clientOverlapMs:end-start,
    start,end,connectP95Ms:p95(timings.map(t=>t.connectMs)),roundP95Ms:p95(durations),maxRoundMs:Math.max(...durations),
    byRole:names.map(role=>{
      const group=timings.filter(t=>t.role===role);
      return {role,clients:group.length,roundP95Ms:p95(group.flatMap(t=>t.roundMs))};
    })};
}

export async function batch({api,flow,flowId,id,version,wait,report,scope='full'}) {
  requireSafe(['full','burst'].includes(scope));
  const expected=ids(id);
  const launched=await api(flow+'/instances/batch','POST',expected.map(instance_id=>({instance_id})));
  requireSafe(launched.length===6 && expected.every(name=>launched.some(row=>
    row.id===name && row.workflow_id===flowId && row.version_id===version)));
  report('capacity_readback');
  const limit=Date.now()+90000;
  await wait(13000);
  for (let i=0;i<22 && Date.now()<limit;i++) {
    const rows=[];
    for (const name of expected) {
      report('capacity_instance_read_'+rows.length);
      rows.push(await api(flow+'/instances/'+name));
    }
    report('capacity_instance_state');
    rows.forEach((row,index)=>{
      if (terminal(row.status) && !row.success) console.log(JSON.stringify({index,...describe(row)}));
    });
    for (const row of rows) {
      if (terminal(row.status) && !row.success) {
        const reason=row.error?.message;
        const code=typeof reason==='string' && reason.match(/\bpool_(identity|overlap|rollback|recovery|close|connect|negative|admission)_failed\b/);
        report('capacity_'+rows.indexOf(row)+'_'+row.status+'_'+(code?code[0]:describe(row).stage));
        throw Error('capacity_instance_failed');
      }
    }
    if (rows.every(row=>row.status==='complete')) {
      report('capacity_validation');
      requireSafe(rows.every(r=>r.success===true && !r.error && r.versionId===version));
      report('capacity_output_format');
      const samples=rows.map(r=>typeof r.output==='string'?JSON.parse(r.output):r.output);
      return (scope==='burst'?qualifyBurst:qualify)(samples,Date.now(),report);
    }
    await wait(3000);
  }
  throw Error('capacity_timeout');
}

export async function cleanBatch({api,flow,flowId,id,wait}) {
  const rows=await api(flow+'/instances');
  requireSafe(Array.isArray(rows) && rows.length<=6 && rows.every(r=>r.workflow_id===flowId && ids(id).includes(r.id)));
  const results=await Promise.allSettled(rows.map(async row=>{
    const path=flow+'/instances/'+row.id;
    if (!terminal(row.status)) {
      if (!terminal((await api(path)).status)) {
        await api(path+'/status','PATCH',{status:'terminate'});
        await wait(3000);
        requireSafe(terminal((await api(path)).status));
      }
    }
    await api(path,'DELETE');
  }));
  requireSafe(results.every(r=>r.status==='fulfilled') && (await api(flow+'/instances')).length===0);
}
