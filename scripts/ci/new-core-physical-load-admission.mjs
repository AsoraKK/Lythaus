const commitments=Object.freeze({isolated:10,admin:5,runtime:5,jobs:5,privacy:5});
function check(ok,reason) { if (!ok) throw Error(reason); }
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
  const first=await observe(); sampleOk(first,now());
  await sleep(15000);
  const second=await observe(); sampleOk(second,now());
  check(Date.parse(second.at)-Date.parse(first.at)>=15000,'baseline_samples_too_close');
  const controller=new AbortController();
  let pending=[];
  let overlap=false,last=Date.parse(second.at);
  try {
    pending=Object.entries(commitments).flatMap(([role,count])=>Array.from({length:count},async()=>{
      const handle=await launch(role,controller.signal);
      check(handle && handle.completion && typeof handle.completion.then==='function','load_handle_invalid');
      return handle.completion;
    }));
    const completed=Promise.all(pending);
    // Attach a handler immediately so a failed connection cannot go unobserved.
    let failure;
    completed.catch(error=>{failure=error;});
    for (let i=0;i<4;i++) {
      await sleep(5000);
      if (failure) throw Error('load_connection_failed');
      const sample=await observe(); sampleOk(sample,now());
      const at=Date.parse(sample.at);
      check(at>last && at-last<=15000,'monitor_sampling_gap');
      last=at;
      if (sample.ordinaryUsed===35 && Object.entries(commitments).every(([role,count])=>sample.activeByRole?.[role]===count)) overlap=true;
    }
    const results=await completed;
    check(overlap && results.length===30 && results.every(r=>r?.completed===true),'simultaneous_origin_not_proved');
    return {status:'ORIGIN_OVERLAP_OBSERVED',connections:30,responders:'NOT_TESTED'};
  } catch (error) {
    controller.abort();
    await Promise.allSettled(pending);
    throw error;
  }
}
