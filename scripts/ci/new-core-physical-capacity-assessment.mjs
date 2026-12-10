import { TARGET } from './lythaus-new-core-isolation-review.mjs';
import { servicePin } from './new-core-service-hyperdrive-create.mjs';
import { check } from './new-core-admin-hyperdrive-inventory.mjs';

// Assessment only: callers must independently authenticate and bind the evidence
// to the actual protected run and connector readbacks. This does not launch load.
export function assessPhysicalCapacity(evidence) {
  const names = ['isolated','admin','runtime','jobs','privacy'];
  const limits = {isolated:10,admin:5,runtime:5,jobs:5,privacy:5};
  check(evidence?.databaseId === '87dbkhprjh30' && evidence.branchId === TARGET.branch
    && evidence.maxConnections === 41 && evidence.superReserved === 3 && evidence.reserved === 0
    && evidence.restartVerified === true && evidence.monitoringVerified === true,'capacity_target_or_restart_unverified');
  const paths = evidence.paths;
  check(Array.isArray(paths) && paths.length === names.length && new Set(paths.map(p=>p.role)).size === names.length
    && new Set(paths.map(p=>p.connectorId)).size === names.length && names.every(role=>paths.some(p=>
      p.role===role && /^[a-f0-9]{32}$/.test(p.connectorId) && p.limit===limits[role]
      && p.roleVerified===true && p.targetVerified===true && p.tlsVerified===true && p.cacheDisabled===true
      && (['runtime','jobs','privacy'].includes(role) ? p.sessionUser===servicePin(role).user
        : role==='isolated' ? p.connectorId===TARGET.hyperdrive && p.sessionUser==='pscale_api_1rggg2c6gwtc.'+TARGET.branch
          : p.connectorId==='03fc521e96be4ec8a614745a48d09b0d' && p.sessionUser==='pscale_api_llz7lfnin3rf.'+TARGET.branch))),
  'physical_paths_unverified');
  const samples = evidence.samples;
  check(Array.isArray(samples) && samples.length >= 2 && samples.every(s=>Number.isFinite(Date.parse(s.at))
    && s.primaryObserved===true && s.poolObserved===true && s.waiters===0 && s.errors===0
    && Number.isSafeInteger(s.ordinaryUsed) && s.ordinaryUsed >= 0 && s.ordinaryUsed <= 35)
    && samples.some(s=>s.ordinaryUsed===35) && Date.parse(samples.at(-1).at)-Date.parse(samples[0].at) >= 15000
    && samples.every((s,i)=>!i || (Date.parse(s.at)>Date.parse(samples[i-1].at)
      && Date.parse(s.at)-Date.parse(samples[i-1].at)<=15000)),'capacity_samples_unqualified');
  check(evidence.simultaneous && names.every(role=>evidence.simultaneous[role]===limits[role])
    && evidence.baselineOrdinary === 5 && evidence.ordinaryRespondersAdmitted === 3
    && evidence.responderSessionsIndependent === true && evidence.workloadFailures === 0
    && evidence.responderFailures === 0,'simultaneous_admission_unqualified');
  return {status:'PHYSICAL_CAPACITY_EVIDENCE_ASSESSED',ordinary:38,modeledDemand:35,responseSlots:3};
}
