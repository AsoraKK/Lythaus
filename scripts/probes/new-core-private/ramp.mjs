import { pools,requireSafe } from './control.mjs';

const roles=Object.keys(pools).filter(r=>r!=='ISOLATED');
const levels=[1,2,3,4,5,7];
const done=s=>['complete','errored','terminated'].includes(s);
const names=(id,n)=>Array.from({length:n},(_,i)=>id+'-'+n+'-'+i);
const valid=(n,max)=>Number.isSafeInteger(n) && n>=0 && n<=max;
const p95=a=>[...a].sort((a,b)=>a-b)[Math.ceil(a.length*.95)-1];
const decode=o=>typeof o==='string'?JSON.parse(o):o;

function failure(sample) {
  if (!Array.isArray(sample?.sessions)) return [];
  return sample.sessions.slice(0,6).map(s=>{
    const issue=s?.issue;
    return {
      role:Object.hasOwn(pools,s?.role)?s.role:'invalid',
      rounds:valid(s?.rounds,8)?s.rounds:null,
      cleanup:s?.cleanup===true,
      phase:['connect','acquire','admission','identity','overlap','application','pressure','negative','rollback','recovery','close'].includes(issue?.phase)?issue.phase:null,
      category:['admission','memory_pressure','connection_limit','refused','pool_timeout','canceled','connect_timeout','begin_timeout','query_timeout','postgres','disconnect','connection','cleanup','unclassified'].includes(issue?.category)?issue.category:null,
      state:/^(08|22|25|28|40|42|53|55|57|XX)[0-9A-Z]{3}$/.test(issue?.state)?issue.state:null,
    };
  });
}

export function describe(row) {
  const steps=Array.isArray(row.steps)?row.steps:[];
  const attempts=steps.flatMap(s=>Array.isArray(s?.attempts)?s.attempts:[]);
  const sources=[row,...steps,...attempts].filter(Boolean);
  for (const item of sources) {
    let sample;
    try { sample=decode(item.output); } catch { continue; }
    if (sample?.status==='SESSION_FAILED') return {stage:'client',sessions:failure(sample)};
  }
  for (const item of sources) {
    const message=item.error?.message;
    if (typeof message!=='string') continue;
    const match=message.match(/\bpool_(identity|overlap|rollback|recovery|close|connect|negative|admission|acquire|pressure|application)_(failed|denied)\b/);
    if (match) return {stage:match[0]};
    if (/memory limit|out of memory/i.test(message)) return {stage:'workflow_memory'};
    if (/cpu time|cpu limit/i.test(message)) return {stage:'workflow_cpu'};
    if (/timeout|timed out/i.test(message)) return {stage:'workflow_timeout'};
  }
  return {stage:!done(row.status)?'pending':row.status==='complete' && row.success?'validation':
    attempts.length?'workflow_attempt':steps.length?'workflow_step':'workflow_no_step_evidence'};
}

export function assess(samples,n,now=Date.now()) {
  requireSafe(levels.includes(n) && samples.length===n);
  for (const s of samples) {
    requireSafe(s.status==='RAMP_SAMPLE' && Number.isSafeInteger(s.windowStartMs) &&
      Number.isSafeInteger(s.windowEndMs) && s.windowStartMs>=now-120000 && s.windowEndMs<=now+5000 &&
      s.windowEndMs>s.windowStartMs && Array.isArray(s.timings) && s.timings.length===5 &&
      roles.every(r=>s.timings.some(t=>t.role===r)));
    for (const t of s.timings) requireSafe(valid(t.connectMs,45000) && valid(t.totalMs,45000) &&
      t.totalMs>=t.connectMs && valid(t.peak,44) && t.peak>0 && Array.isArray(t.roundMs) &&
      t.roundMs.length===8 && t.roundMs.every(ms=>valid(ms,45000)));
  }
  const overlapMs=Math.min(...samples.map(s=>s.windowEndMs))-Math.max(...samples.map(s=>s.windowStartMs));
  requireSafe(overlapMs>0);
  const clients=samples.flatMap(s=>s.timings);
  return {clients:n*5,rounds:n*40,overlapMs,peakVisibleOrMaskedSessions:Math.max(...clients.map(t=>t.peak)),
    pools:roles.map(role=>{
      const group=clients.filter(t=>t.role===role);
      return {role,connectP95:p95(group.map(t=>t.connectMs)),firstP95:p95(group.map(t=>t.roundMs[0])),
        repeatP95:p95(group.flatMap(t=>t.roundMs.slice(1)))};
    })};
}

export async function ramp({api,flow,flowId,id,version,wait,report,expires,log=console.log}) {
  const summary=[];
  for (const n of levels) {
    const ids=names(id,n);
    const prefix='ramp_'+n*5+'_';
    report(prefix+'admission');
    requireSafe(expires-Date.now()>105000);
    const start=Date.now();
    const launched=await api(flow+'/instances/batch','POST',ids.map(instance_id=>({instance_id})));
    requireSafe(launched.length===n && ids.every(name=>launched.some(row=>
      row.id===name && row.workflow_id===flowId && row.version_id===version)));
    report(prefix+'readback');
    await wait(11000);
    let rows=[];
    for(let i=0;i<18 && Date.now()-start<65000;i++) {
      rows=await Promise.all(ids.map(name=>api(flow+'/instances/'+name)));
      if(rows.every(r=>done(r.status))) break;
      await wait(2500);
    }
    report(prefix+'workflow');
    requireSafe(rows.length===n);
    const samples=rows.map((row,index)=>{
      let sample;
      try { sample=decode(row.output); } catch { sample=null; }
      const diagnostic=describe(row);
      const ok=row.versionId===version && row.status==='complete' && row.success===true && !row.error && sample?.status==='RAMP_SAMPLE';
      if(!ok) log(JSON.stringify({clients:n*5,index,...diagnostic,versionMatches:row.versionId===version}));
      else {
        try { log(JSON.stringify({clients:n*5,index,validatedInstance:assess([sample],1)})); }
        catch { log(JSON.stringify({clients:n*5,index,stage:'result_validation'})); }
      }
      return ok?sample:null;
    });
    requireSafe(samples.every(Boolean));
    report(prefix+'validation');
    const result=assess(samples,n);
    const elapsedMs=Date.now()-start;
    requireSafe(elapsedMs>0);
    summary.push({...result,elapsedMs,roundsPerSecond:Math.round(1000*n*40/elapsedMs*100)/100});
    log(JSON.stringify(summary.at(-1)));
    report(prefix+'drain');
    await cleanRamp({api,flow,flowId,id,wait});
  }
  return {status:'READ_ONLY_RAMP_OBSERVED',summary};
}

export async function cleanRamp({api,flow,flowId,id,wait}) {
  const rows=await api(flow+'/instances');
  const allowed=levels.flatMap(n=>names(id,n));
  requireSafe(Array.isArray(rows) && rows.length<=7 && rows.every(r=>r.workflow_id===flowId && allowed.includes(r.id)));
  const deleted=await Promise.allSettled(rows.map(async row=>{
    const path=flow+'/instances/'+row.id;
    if (!done(row.status) && !done((await api(path)).status)) {
      await api(path+'/status','PATCH',{status:'terminate'});
      await wait(3000);
      requireSafe(done((await api(path)).status));
    }
    await api(path,'DELETE');
  }));
  requireSafe(deleted.every(r=>r.status==='fulfilled') && (await api(flow+'/instances')).length===0);
}
