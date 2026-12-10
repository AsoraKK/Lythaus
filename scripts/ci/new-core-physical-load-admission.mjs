const commitments=Object.freeze({isolated:10,admin:5,runtime:5,jobs:5,privacy:5});
function check(ok,reason) { if (!ok) throw Error(reason); }
async function bounded(operation,ms,reason) {
  let timer;
  try {
    return await Promise.race([operation,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error(reason)),ms);})]);
  } finally { clearTimeout(timer); }
}
function sampleOk(sample,now) {
  const at=Date.parse(sample?.at);
  check(Number.isFinite(at) && now>=at && now-at<=15000 && sample.primaryObserved===true && sample.poolObserved===true
    && sample.maxConnections===41 && sample.superReserved===3 && sample.reserved===0
    && Number.isSafeInteger(sample.ordinaryUsed) && sample.ordinaryUsed>=0 && sample.ordinaryUsed<=35
    && sample.waiters===0 && sample.errors===0,'capacity_monitor_stop');
}
// This orchestrator only accepts reviewed adapters. It does not authenticate or
// deploy Workers, acquire credentials, or turn on load. Those are separate gates.
export async function runPhysicalAdmission({observe,launch,sleep,now=Date.now}) {
  check([observe,launch,sleep].every(f=>typeof f==='function'),'adapters_missing');
  const controller=new AbortController();
  let pending=[];
  try {
    const first=await bounded(observe(controller.signal),5000,'observation_timeout'); sampleOk(first,now());
    await bounded(sleep(15000,controller.signal),17000,'baseline_wait_timeout');
    const second=await bounded(observe(controller.signal),5000,'observation_timeout'); sampleOk(second,now());
    check(Date.parse(second.at)-Date.parse(first.at)>=15000,'baseline_samples_too_close');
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
      if (sample.ordinaryUsed===35 && Object.entries(commitments).every(([role,count])=>sample.activeByRole?.[role]===count)) overlap=true;
    }
    const results=await bounded(completed,30000,'load_completion_timeout');
    check(overlap && results.length===30 && results.every(r=>r?.completed===true),'simultaneous_origin_not_proved');
    return {status:'ORIGIN_OVERLAP_OBSERVED',connections:30,responders:'NOT_TESTED'};
  } catch (error) {
    controller.abort();
    try { await bounded(Promise.allSettled(pending),25000,'load_cleanup_unconfirmed'); }
    catch { throw Error('load_cleanup_unconfirmed'); }
    throw error;
  }
}
