import test from 'node:test';
import assert from 'node:assert/strict';
import { assessPhysicalCapacity } from '../ci/new-core-physical-capacity-assessment.mjs';
import { servicePin } from '../ci/new-core-service-hyperdrive-create.mjs';
import { TARGET } from '../ci/lythaus-new-core-isolation-review.mjs';

const pin={connectorId:'6'.repeat(32),managedRoleId:'c00000000001'};
function fixture() {
  const roles=['isolated','admin','runtime','jobs','privacy','coordinator'];
  return {databaseId:'87dbkhprjh30',branchId:TARGET.branch,maxConnections:46,superReserved:3,reserved:0,
    restartVerified:true,monitoringVerified:true,paths:roles.map((role,i)=>({role,connectorId:role==='isolated'?TARGET.hyperdrive:
      role==='admin'?'03fc521e96be4ec8a614745a48d09b0d':String(i+1).repeat(32),
      limit:role==='isolated'?10:5,roleVerified:true,targetVerified:true,tlsVerified:true,cacheDisabled:true,
      sessionUser:['runtime','jobs','privacy'].includes(role)?servicePin(role).user:
        role==='coordinator'?'pscale_api_'+pin.managedRoleId+'.'+TARGET.branch:
        (role==='isolated'?'pscale_api_1rggg2c6gwtc.':'pscale_api_llz7lfnin3rf.')+TARGET.branch})),
    responderPids:[101,102,103],
    samples:['2026-12-10T12:00:00Z','2026-12-10T12:00:15Z'].map((at,i)=>({at,primaryObserved:true,poolObserved:true,
      waiters:0,errors:0,ordinaryUsed:i===0?40:43,responderPids:i===0?[]:[101,102,103],
      activeByRole:{isolated:10,admin:5,runtime:5,jobs:5,privacy:5,coordinator:5}})),simultaneous:{isolated:10,admin:5,runtime:5,jobs:5,privacy:5,coordinator:5},
    baselineOrdinary:5,ordinaryRespondersAdmitted:3,responderSessionsIndependent:true,workloadFailures:0,responderFailures:0};
}
test('43 ordinary slots require measured 40-session overlap and three independent responders',()=>{
  assert.equal(assessPhysicalCapacity(fixture(),pin).responseSlots,3);
});
test('missing monitoring, insufficient headroom, drift, waiters or errors stop admission',()=>{
  for (const mutate of [e=>e.monitoringVerified=false,e=>e.restartVerified=false,e=>e.maxConnections=25,e=>e.maxConnections=41,e=>e.paths.pop(),
    e=>e.samples[1].ordinaryUsed=36,e=>e.samples[0].waiters=1,e=>e.samples[1].errors=1,
    e=>e.samples[1].at='2026-12-10T12:00:16Z',e=>e.paths[2].sessionUser='wrong',
    e=>e.paths[3].connectorId=e.paths[2].connectorId,e=>e.ordinaryRespondersAdmitted=2,
    e=>e.simultaneous.privacy=4,e=>e.workloadFailures=1,e=>e.samples[1].responderPids=[101,101,103],
    e=>e.samples[1].responderPids=[101,102,999],e=>e.samples[1].activeByRole.privacy=4,
    e=>e.samples.reverse(),e=>e.samples[0].activeByRole.jobs=0,e=>delete e.samples[1].waiters,
    e=>e.samples[1].ordinaryUsed=39,e=>delete e.responderPids]) {
    const e=fixture(); mutate(e); assert.throws(()=>assessPhysicalCapacity(e,pin));
  }
});
