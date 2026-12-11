import test from 'node:test';
import assert from 'node:assert/strict';
import { runPhysicalAdmission } from '../ci/new-core-physical-load-admission.mjs';
import { TARGET } from '../ci/lythaus-new-core-isolation-review.mjs';

const destination={isolatedAdminConnector:TARGET.hyperdrive,
  authAcceptanceCoordinator:{connectorId:'6'.repeat(32),managedRoleId:'c00000000001'},
  connectors:{lythaus_admin:'03fc521e96be4ec8a614745a48d09b0d',lythaus_runtime:'3'.repeat(32),
    lythaus_jobs:'4'.repeat(32),lythaus_privacy:'5'.repeat(32)}};

function fixture(failure) {
  let clock=Date.parse('2026-12-10T12:00:00Z');
  const launched=[], signals=[];
  const args={destination,now:()=>clock,sleep:async ms=>{clock+=ms;},observe:async()=>({at:new Date(clock).toISOString(),
    responderPids:[],pools:[TARGET.hyperdrive,...Object.values(destination.connectors),destination.authAcceptanceCoordinator.connectorId]
      .map(connectorId=>({connectorId,at:new Date(clock).toISOString(),waiters:0,errors:0})),
    primaryObserved:true,poolObserved:failure!=='monitor',maxConnections:46,superReserved:3,reserved:0,
    otherClients:failure==='busy'?6:5,loadTransactions:launched.length?35:0,
    ordinaryUsed:!launched.length ? (failure==='busy'?6:5) : failure==='headroom' ? 41 : 40,
    waiters:failure==='waiter' && launched.length ? 1 : 0,errors:0,
    activeByRole:!launched.length?{isolated:0,admin:0,runtime:0,jobs:0,privacy:0,coordinator:0}
      :failure==='missing-origin' ? {} : {isolated:10,admin:5,runtime:5,jobs:5,privacy:5,coordinator:5}}),
    launch:async(role,signal)=>{launched.push(role);signals.push(signal);return {completion:Promise.resolve({completed:true})};}};
  return {args,launched,signals};
}
test('admission requires 35 active origin sessions and reports responders untested',async()=>{
  const f=fixture(); const result=await runPhysicalAdmission(f.args);
  assert.equal(f.launched.length,35); assert.equal(result.responders,'NOT_TESTED');
});
test('monitor loss, headroom loss, waiters and unobserved overlap stop',async()=>{
  for (const mode of ['monitor','headroom','waiter','missing-origin','busy']) {
    const f=fixture(mode); await assert.rejects(()=>runPhysicalAdmission(f.args));
    if (f.launched.length) assert.ok(f.signals.every(s=>s.aborted));
  }
});
test('inconsistent primary totals and missing pool evidence stop before responder acquisition',async()=>{
  for(const mutate of [s=>s.otherClients=4,s=>s.loadTransactions=34,s=>s.pools.pop(),s=>delete s.pools[0].waiters,
    s=>s.pools[4].waiters=1,s=>s.pools[2].connectorId=s.pools[3].connectorId,s=>s.pools[5].at='2026-12-10T12:00:00Z']){
    const f=fixture(), base=f.args.observe;
    let responders=0;
    f.args.observe=async()=>{const s=await base();if(f.launched.length)mutate(s);return s;};
    f.args.launchResponder=async()=>{responders++;};
    await assert.rejects(()=>runPhysicalAdmission(f.args));
    assert.equal(responders,0);
  }
});
test('responder identities must overlap the workload in one observed sample and then disappear',async()=>{
  for(const fault of ['none','reused','missing','drained','unclosed','inconsistent','waiter']) {
    const f=fixture(), base=f.args.observe;
    const closed=new Set();
    let created=0;
    f.args.launchResponder=async()=>{
      const id=++created;
      return {pid:fault==='reused'?100:100+id,close:async()=>{closed.add(id);}};
    };
    f.args.observe=async(signal,pids)=>{
      if (pids) await f.args.sleep(1);
      const sample={...await base(signal),responderPids:[]};
      if (!pids) return sample;
      if (closed.size===3) return {...sample,ordinaryUsed:22,loadTransactions:0,
        responderPids:fault==='unclosed'?pids:[],activeByRole:{isolated:0,admin:0,runtime:0,jobs:0,privacy:0,coordinator:0}};
      if(fault==='waiter') sample.pools[2].waiters=1;
      return {...sample,ordinaryUsed:43,otherClients:fault==='inconsistent'?4:5,responderPids:fault==='missing'?pids.slice(1):pids,
        activeByRole:{...sample.activeByRole,admin:fault==='drained'?4:5}};
    };
    if(fault==='none') assert.equal((await runPhysicalAdmission(f.args)).responders,3);
    else await assert.rejects(()=>runPhysicalAdmission(f.args));
    assert.equal(created,3);assert.equal(closed.size,3);
  }
});
test('failed observation aborts and drains in-flight abort-aware requests',async()=>{
  const f=fixture(); let observations=0,drained=0;
  const base=f.args.observe;
  f.args.observe=async signal=>{
    assert.equal(signal.aborted,false);
    if (++observations===4) throw Error('fixture monitoring loss');
    return base();
  };
  f.args.launch=async (_role,signal)=>({completion:new Promise(resolve=>{
    signal.addEventListener('abort',()=>{drained++;resolve({completed:false});},{once:true});
  })});
  await assert.rejects(()=>runPhysicalAdmission(f.args),/monitoring loss/);
  assert.equal(drained,35);
});
test('a stalled observation times out and aborts its signal',async()=>{
  const f=fixture(); let signal;
  f.args.observe=s=>{signal=s;return new Promise(()=>{});};
  await assert.rejects(()=>runPhysicalAdmission(f.args),/observation_timeout/);
  assert.equal(signal.aborted,true); assert.equal(f.launched.length,0);
});
