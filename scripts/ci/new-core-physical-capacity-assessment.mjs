import { TARGET } from './lythaus-new-core-isolation-review.mjs';
import transition from '../../infrastructure/cloudflare/production-database-transition.json' with {type:'json'};
import { check } from './new-core-admin-hyperdrive-inventory.mjs';

import {capacityLogins,poolLimits,maxConnections,workloadSessions,ordinarySlots} from './new-core-physical-capacity-budget.mjs';

// Assessment only: callers must independently authenticate and bind the evidence
// to the actual protected run and connector readbacks. This does not launch load.
export function assessPhysicalCapacity(evidence,destination=transition.destination) {
  const names = Object.keys(poolLimits);
  const logins = capacityLogins(destination.authAcceptanceCoordinator);
  const connectors = {isolated:destination.isolatedAdminConnector,coordinator:destination.authAcceptanceCoordinator.connectorId,
    admin:destination.connectors.lythaus_admin,runtime:destination.connectors.lythaus_runtime,
    jobs:destination.connectors.lythaus_jobs,privacy:destination.connectors.lythaus_privacy};
  const sourceIds = Object.values(transition.rollback.connectors);
  check(connectors.isolated === TARGET.hyperdrive && connectors.admin === '03fc521e96be4ec8a614745a48d09b0d'
    && names.every(role=>/^[a-f0-9]{32}$/.test(connectors[role]) && !sourceIds.includes(connectors[role]))
    && new Set(Object.values(connectors)).size === names.length,'capacity_connectors_unpinned');
  const limits = poolLimits;
  check(evidence?.databaseId === '87dbkhprjh30' && evidence.branchId === TARGET.branch
    && evidence.maxConnections === maxConnections && evidence.superReserved === 3 && evidence.reserved === 0
    && evidence.restartVerified === true && evidence.monitoringVerified === true,'capacity_target_or_restart_unverified');
  const paths = evidence.paths;
  check(Array.isArray(paths) && paths.length === names.length && new Set(paths.map(p=>p.role)).size === names.length
    && new Set(paths.map(p=>p.connectorId)).size === names.length && names.every(role=>paths.some(p=>
      p.role===role && p.connectorId===connectors[role] && p.limit===limits[role]
      && p.roleVerified===true && p.targetVerified===true && p.tlsVerified===true && p.cacheDisabled===true
      && p.originUser===logins[role]+'.'+TARGET.branch
      && p.sessionUser===logins[role] && p.effectiveUser===logins[role])),
  'physical_paths_unverified');
  const samples = evidence.samples;
  const responders = evidence.responderPids;
  const isPid = pid => Number.isSafeInteger(pid) && pid > 0;
  check(Array.isArray(responders) && responders.length===3 && responders.every(isPid) && new Set(responders).size===3,
    'independent_responder_pids_unverified');
  // The observer supplies one primary snapshot for the pool counts and the
  // independently authenticated responder backends. Never combine separate peaks.
  const overlap = sample => names.every(role=>sample.activeByRole?.[role]===limits[role]);
  const quiet = sample=>sample.loadTransactions===0 && Number.isSafeInteger(sample.otherClients)
    && sample.otherClients>=0 && sample.otherClients<=5 && sample.responderPids?.length===0
    && names.every(role=>sample.activeByRole?.[role]===0);
  check(Array.isArray(samples) && samples.length >= 2 && samples.every(s=>Number.isFinite(Date.parse(s.at))
    && s.primaryObserved===true && s.poolObserved===true && s.waiters===0 && s.errors===0
    && Array.isArray(s.responderPids) && s.responderPids.every(pid=>responders.includes(pid))
    && new Set(s.responderPids).size===s.responderPids.length
    && Number.isSafeInteger(s.ordinaryUsed) && s.ordinaryUsed >= s.responderPids.length && s.ordinaryUsed-s.responderPids.length <= workloadSessions)
    && samples.some((s,i)=>s.ordinaryUsed===workloadSessions && !s.responderPids.length && overlap(s)
      && samples.slice(i+1).some(r=>r.ordinaryUsed===ordinarySlots && r.responderPids.length===3 && overlap(r)))
    && Date.parse(samples.at(-1).at)-Date.parse(samples[0].at) >= 15000
    && samples.every((s,i)=>!i || (Date.parse(s.at)>Date.parse(samples[i-1].at)
      && Date.parse(s.at)-Date.parse(samples[i-1].at)<=15000)),'capacity_samples_unqualified');
  const firstLoad=samples.findIndex(s=>!quiet(s));
  check(firstLoad>=2 && Date.parse(samples[firstLoad-1].at)-Date.parse(samples[0].at)>=15000
    && quiet(samples.at(-1)),'capacity_baseline_or_cleanup_unqualified');
  check(evidence.simultaneous && names.every(role=>evidence.simultaneous[role]===limits[role])
    && evidence.baselineOrdinary === 5 && evidence.ordinaryRespondersAdmitted === 3
    && evidence.responderSessionsIndependent === true && evidence.workloadFailures === 0
    && evidence.responderFailures === 0,'simultaneous_admission_unqualified');
  return {status:'PHYSICAL_CAPACITY_EVIDENCE_ASSESSED',ordinary:ordinarySlots,modeledDemand:workloadSessions,responseSlots:3};
}
