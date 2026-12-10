import test from 'node:test';
import assert from 'node:assert/strict';
import { runPhysicalAdmission } from '../ci/new-core-physical-load-admission.mjs';

function fixture(failure) {
  let clock=Date.parse('2026-12-10T12:00:00Z'), samples=0;
  const launched=[], signals=[];
  const args={now:()=>clock,sleep:async ms=>{clock+=ms;},observe:async()=>({at:new Date(clock).toISOString(),
    primaryObserved:true,poolObserved:failure!=='monitor',maxConnections:41,superReserved:3,reserved:0,
    ordinaryUsed:failure==='headroom' && samples++>1 ? 36 : 35,waiters:failure==='waiter' && samples++>1 ? 1 : 0,errors:0,
    activeByRole:failure==='missing-origin' ? {} : {isolated:10,admin:5,runtime:5,jobs:5,privacy:5}}),
    launch:async(role,signal)=>{launched.push(role);signals.push(signal);return {completion:Promise.resolve({completed:true})};}};
  return {args,launched,signals};
}
test('admission requires 30 active origin sessions and reports responders untested',async()=>{
  const f=fixture(); const result=await runPhysicalAdmission(f.args);
  assert.equal(f.launched.length,30); assert.equal(result.responders,'NOT_TESTED');
});
test('monitor loss, headroom loss, waiters and unobserved overlap stop',async()=>{
  for (const mode of ['monitor','headroom','waiter','missing-origin']) {
    const f=fixture(mode); await assert.rejects(()=>runPhysicalAdmission(f.args));
    if (f.launched.length) assert.ok(f.signals.every(s=>s.aborted));
  }
});
test('failed observation aborts and drains in-flight abort-aware requests',async()=>{
  const f=fixture(); let observations=0,drained=0;
  const base=f.args.observe;
  f.args.observe=async signal=>{
    assert.equal(signal.aborted,false);
    if (++observations===3) throw Error('fixture monitoring loss');
    return base();
  };
  f.args.launch=async (_role,signal)=>({completion:new Promise(resolve=>{
    signal.addEventListener('abort',()=>{drained++;resolve({completed:false});},{once:true});
  })});
  await assert.rejects(()=>runPhysicalAdmission(f.args),/monitoring loss/);
  assert.equal(drained,30);
});
test('a stalled observation times out and aborts its signal',async()=>{
  const f=fixture(); let signal;
  f.args.observe=s=>{signal=s;return new Promise(()=>{});};
  await assert.rejects(()=>runPhysicalAdmission(f.args),/observation_timeout/);
  assert.equal(signal.aborted,true); assert.equal(f.launched.length,0);
});
