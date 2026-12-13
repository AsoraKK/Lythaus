import test from 'node:test';
import assert from 'node:assert/strict';
import { assessPhysicalCapacity } from '../ci/new-core-physical-capacity-assessment.mjs';
import { capacityLogins } from '../ci/new-core-physical-capacity-budget.mjs';
import { TARGET } from '../ci/lythaus-new-core-isolation-review.mjs';

const pin={connectorId:'6'.repeat(32),managedRoleId:'c00000000001'};
const destination={isolatedAdminConnector:TARGET.hyperdrive,authAcceptanceCoordinator:pin,
  connectors:{lythaus_admin:'03fc521e96be4ec8a614745a48d09b0d',lythaus_runtime:'3'.repeat(32),
    lythaus_jobs:'4'.repeat(32),lythaus_privacy:'5'.repeat(32)}};
function fixture() {
  const roles=['isolated','admin','runtime','jobs','privacy','coordinator'];
  const logins=capacityLogins(pin);
  return {databaseId:'87dbkhprjh30',branchId:TARGET.branch,maxConnections:46,superReserved:3,reserved:0,
    restartVerified:true,monitoringVerified:true,paths:roles.map((role,i)=>({role,connectorId:role==='isolated'?TARGET.hyperdrive:
      role==='admin'?'03fc521e96be4ec8a614745a48d09b0d':String(i+1).repeat(32),
      limit:role==='isolated'?10:5,roleVerified:true,targetVerified:true,tlsVerified:true,cacheDisabled:true,
      originUser:logins[role]+'.'+TARGET.branch,sessionUser:logins[role],effectiveUser:logins[role]})),
    responderPids:[101,102,103],
    samples:[['00',5],['08',5],['15',5],['20',40],['21',43],['35',5]].map(([sec,used])=>({
      at:'2026-12-10T12:00:'+sec+'Z',primaryObserved:true,poolObserved:true,waiters:0,errors:0,
      maxConnections:46,superReserved:3,reserved:0,
      pools:roles.map((role,i)=>({connectorId:role==='isolated'?TARGET.hyperdrive:
        role==='admin'?destination.connectors.lythaus_admin:String(i+1).repeat(32),
        at:'2026-12-10T12:00:'+sec+'Z',waiters:0,errors:0})),
      ordinaryUsed:used,otherClients:5,loadTransactions:used===5?0:35,responderPids:used===43?[101,102,103]:[],
      activeByRole:Object.fromEntries(roles.map(role=>[role,used===5?0:role==='isolated'?10:5]))})),
    simultaneous:{isolated:10,admin:5,runtime:5,jobs:5,privacy:5,coordinator:5},
    baselineOrdinary:5,ordinaryRespondersAdmitted:3,responderSessionsIndependent:true,workloadFailures:0,responderFailures:0};
}
test('43 ordinary slots require measured 40-session overlap and three independent responders',()=>{
  assert.equal(assessPhysicalCapacity(fixture(),destination).responseSlots,3);
  const missingJobs={...destination,connectors:{...destination.connectors,lythaus_jobs:null}};
  assert.throws(()=>assessPhysicalCapacity(fixture(),missingJobs),/capacity_connectors_unpinned/);
});
test('missing monitoring, insufficient headroom, drift, waiters or errors stop admission',()=>{
  for (const mutate of [e=>e.monitoringVerified=false,e=>e.restartVerified=false,e=>e.maxConnections=25,e=>e.maxConnections=41,e=>e.paths.pop(),
    e=>e.samples[4].ordinaryUsed=36,e=>e.samples[0].waiters=1,e=>e.samples[1].errors=1,
    e=>e.samples[1].at='2026-12-10T12:00:16Z',e=>e.paths[2].sessionUser='wrong',
    e=>e.paths[3].connectorId=e.paths[2].connectorId,e=>e.ordinaryRespondersAdmitted=2,
    e=>e.paths[2].connectorId='9'.repeat(32),e=>e.paths[3].sessionUser=e.paths[3].originUser,
    e=>e.paths[4].originUser=e.paths[4].sessionUser,e=>e.paths[5].effectiveUser='lythaus_admin',
    e=>e.simultaneous.privacy=4,e=>e.workloadFailures=1,e=>e.samples[4].responderPids=[101,101,103],
    e=>e.samples[4].responderPids=[101,102,999],e=>e.samples[4].activeByRole.privacy=4,
    e=>e.samples.reverse(),e=>e.samples[3].activeByRole.jobs=0,e=>delete e.samples[1].waiters,
    e=>e.samples.shift(),e=>e.samples.pop(),e=>e.samples.at(-1).loadTransactions=1,
    e=>e.samples[4].otherClients=4,e=>e.samples[3].loadTransactions=34,e=>e.samples[3].otherClients=6,
    e=>e.samples[0].ordinaryUsed=4,e=>e.samples[2].maxConnections=41,e=>e.samples[4].reserved=1,
    e=>e.samples[4].pools.pop(),e=>e.samples[3].pools[0].waiters=null,e=>e.samples[4].pools[4].errors=1,
    e=>e.samples[3].pools[1].at=e.samples[0].at,e=>e.samples[2].pools[0].at=e.samples[3].at,
    e=>e.samples[0].pools[5].connectorId=e.samples[0].pools[1].connectorId,
    e=>e.samples[1].otherClients=6,e=>e.samples[4].ordinaryUsed=39,e=>delete e.responderPids]) {
    const e=fixture(); mutate(e); assert.throws(()=>assessPhysicalCapacity(e,destination));
  }
});
