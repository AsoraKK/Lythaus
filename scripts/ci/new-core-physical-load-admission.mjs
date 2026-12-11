import {poolLimits as commitments, maxConnections, ordinarySlots, originSessions, workloadSessions} from './new-core-physical-capacity-budget.mjs';
function check(ok,reason) { if (!ok) throw Error(reason); }
async function bounded(operation,ms,reason) {
  let timer;
  try {
    return await Promise.race([operation,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error(reason)),ms);})]);
  } finally { clearTimeout(timer); }
}
function sampleOk(sample,now,responderPids=[]) {
  const at=Date.parse(sample?.at);
  const present=sample?.responderPids ?? [];
  check(Array.isArray(present) && new Set(present).size===present.length && present.every(pid=>responderPids.includes(pid)),
    'unexpected_responder');
  check(Number.isFinite(at) && now>=at && now-at<=15000 && sample.primaryObserved===true && sample.poolObserved===true
    && sample.maxConnections===maxConnections && sample.superReserved===3 && sample.reserved===0
    && Number.isSafeInteger(sample.ordinaryUsed) && sample.ordinaryUsed>=present.length && sample.ordinaryUsed-present.length<=workloadSessions
    && sample.waiters===0 && sample.errors===0,'capacity_monitor_stop');
}
// This orchestrator only accepts reviewed adapters. It does not authenticate or
// deploy Workers, acquire credentials, or turn on load. Those are separate gates.
export async function runPhysicalAdmission({observe,launch,launchResponder,sleep,now=Date.now}) {
  check([observe,launch,sleep].every(f=>typeof f==='function'),'adapters_missing');
  const controller=new AbortController();
  let pending=[];
  const handles=[],responderAttempts=[],samples=[];
  let responderPids;
  const fullLoad=sample=>Object.entries(commitments).every(([role,count])=>sample.activeByRole?.[role]===count);
  const quiet=sample=>Number.isSafeInteger(sample.otherClients) && sample.otherClients>=0 && sample.otherClients<=5
    && sample.loadTransactions===0 && Object.keys(commitments).every(role=>sample.activeByRole?.[role]===0);
  async function closeResponders() {
    const closed=await bounded(Promise.allSettled(handles.map(h=>h.close())),5000,'responder_cleanup_unconfirmed');
    check(closed.every(r=>r.status==='fulfilled'),'responder_cleanup_unconfirmed');
  }
  try {
    const first=await bounded(observe(controller.signal),5000,'observation_timeout'); sampleOk(first,now());
    check(quiet(first),'load_baseline_busy');
    await bounded(sleep(7500,controller.signal),10000,'baseline_wait_timeout');
    const middle=await bounded(observe(controller.signal),5000,'observation_timeout'); sampleOk(middle,now());
    check(quiet(middle),'load_baseline_busy');
    await bounded(sleep(7500,controller.signal),10000,'baseline_wait_timeout');
    const second=await bounded(observe(controller.signal),5000,'observation_timeout'); sampleOk(second,now());
    check(quiet(second),'load_baseline_busy');
    check(Date.parse(second.at)-Date.parse(first.at)>=15000,'baseline_samples_too_close');
    const baselineGap=[Date.parse(middle.at)-Date.parse(first.at),Date.parse(second.at)-Date.parse(middle.at)];
    check(baselineGap.every(gap=>gap>0 && gap<=15000),'monitor_sampling_gap');
    samples.push(first,middle,second);
    let overlap=false,last=Date.parse(second.at);
    pending=Object.entries(commitments).flatMap(([role,count])=>Array.from({length:count},async()=>{
      const handle=await bounded(launch(role,controller.signal),10000,'load_launch_timeout');
      check(handle && handle.completion && typeof handle.completion.then==='function','load_handle_invalid');
      return handle.completion;
    }));
    const completed=Promise.all(pending);
    // Attach a handler immediately so a failed connection cannot go unobserved.
    let failure;
    completed.catch(error=>{failure=error;});
    for (let i=0;i<4;i++) {
      await bounded(sleep(5000,controller.signal),7000,'monitor_wait_timeout');
      if (failure) throw Error('load_connection_failed');
      const sample=await bounded(observe(controller.signal),5000,'observation_timeout'); sampleOk(sample,now());
      const at=Date.parse(sample.at);
      check(at>last && at-last<=15000,'monitor_sampling_gap');
      last=at;
      samples.push(sample);
      if (sample.ordinaryUsed===workloadSessions && fullLoad(sample)) {
        overlap=true;
        if (launchResponder && !responderPids) {
          for (let j=0;j<3;j++) responderAttempts.push(Promise.resolve().then(async()=>{
            const handle=await launchResponder(controller.signal);
            check(typeof handle?.close==='function','responder_handle_invalid');
            handles.push(handle);
            if (controller.signal.aborted) await handle.close();
            check(Number.isSafeInteger(handle.pid) && handle.pid>0,'responder_handle_invalid');
            return handle.pid;
          }));
          responderPids=await bounded(Promise.all(responderAttempts),5000,'responder_acquisition_timeout');
          check(new Set(responderPids).size===3,'responder_sessions_reused');
          const measured=await bounded(observe(controller.signal,responderPids),3000,'responder_observation_timeout');
          sampleOk(measured,now(),responderPids);
          const measuredAt=Date.parse(measured.at);
          check(measuredAt>last && measuredAt-last<=15000 && measured.ordinaryUsed===ordinarySlots
            && measured.responderPids?.length===3 && fullLoad(measured),'simultaneous_responders_not_observed');
          last=measuredAt;
          samples.push(measured);
          await closeResponders();
        }
      }
    }
    const results=await bounded(completed,30000,'load_completion_timeout');
    check(overlap && results.length===originSessions && results.every(r=>r?.completed===true),'simultaneous_origin_not_proved');
    if (responderPids) {
      const after=await bounded(observe(controller.signal,responderPids),5000,'load_cleanup_unconfirmed');
      sampleOk(after,now());
      check(quiet(after) && Array.isArray(after.responderPids) && after.responderPids.length===0
        && Date.parse(after.at)>last && Date.parse(after.at)-last<=15000,'load_cleanup_unconfirmed');
      samples.push(after);
    }
    return responderPids
      ? {status:'ORIGIN_AND_RESPONDER_OVERLAP_OBSERVED',connections:originSessions,responders:3,responderPids,samples}
      : {status:'ORIGIN_OVERLAP_OBSERVED',connections:originSessions,responders:'NOT_TESTED'};
  } catch (error) {
    controller.abort();
    try {
      await bounded(Promise.allSettled([...pending,...responderAttempts]),25000,'load_cleanup_unconfirmed');
      await closeResponders();
    }
    catch { throw Error('load_cleanup_unconfirmed'); }
    throw error;
  }
}
