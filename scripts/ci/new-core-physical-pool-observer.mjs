import {TARGET} from './lythaus-new-core-isolation-review.mjs';
import {check} from './new-core-admin-hyperdrive-inventory.mjs';
import {capacityConnectorIds, completeCapacitySample} from './new-core-physical-capacity-assessment.mjs';
import {readCapacityPrimary} from './new-core-physical-load-session.mjs';

const url = 'https://api.cloudflare.com/client/v4/accounts/'+TARGET.account+'/analytics/sql';
const poolQuery = 'SELECT configId,timestamp,waitingClients,sampleInterval FROM states.hyperdrivePoolSizes WHERE configId = $id ORDER BY timestamp DESC LIMIT 1025';
const eventQuery = 'SELECT configId,timestamp,eventStatus,sampleInterval FROM events.hyperdriveEvents WHERE configId = $id ORDER BY timestamp DESC LIMIT 1025';
const iso = ms => new Date(ms).toISOString().slice(0,19)+'Z';

// Inspect every returned row in the overlap window. A quiet final row cannot
// clear an earlier wait or failure. Neither stream can substitute for the other.
async function stream({id,query,from,until,token,fetchImpl,signal}) {
  const response = await fetchImpl(url,{
    method:'POST',redirect:'error',cache:'no-store',signal,
    headers:{authorization:'Bearer '+token,'content-type':'application/json',accept:'application/json'},
    body:JSON.stringify({query,scope:{accountTag:TARGET.account},params:{id},
      time_range:{start:iso(from),end:iso(until)}}),
  });
  check(response.status===200 && !response.redirected && response.url===url,'analytics_unavailable');
  const result = await response.json();
  const rows = result?.data;
  check(Array.isArray(rows) && rows.length>0 && rows.length<1025 && rows.length===result.rows
    && !result.errors && !result.truncated,'analytics_incomplete');
  let last = -Infinity;
  for (const row of rows) {
    check(row?.configId===id && row.sampleInterval===1 && typeof row.timestamp==='string'
      && /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(row.timestamp),'analytics_sample_unverified');
    const time = Date.parse(row.timestamp.replace(' ','T')+'Z');
    check(time>=from && time<=until && iso(time)===row.timestamp.replace(' ','T')+'Z','analytics_time_invalid');
    if (query===poolQuery) check(row.waitingClients===0,'waiter_or_unknown');
    else check(row.eventStatus==='complete','checkout_error_or_unknown');
    last = Math.max(last,time);
  }
  return last;
}

// Only the existing read-only observer session and pinned connector IDs are
// accepted. This module never launches probes, changes settings, or creates a
// release receipt. Provider ingestion completeness still needs independent proof.
export function createPoolObserver({destination,observer,token,now=Date.now,fetchImpl=fetch}) {
  const connectors = capacityConnectorIds(destination);
  const ids = Object.values(connectors);
  check(typeof token==='string' && token.trim().length>0,'missing_analytics_reader');
  const pin = {...destination.authAcceptanceCoordinator};
  return async function observe(signal,responderPids=[]) {
    signal.throwIfAborted();
    const until = Math.floor(now()/1000)*1000;
    const options = {from:until-15000,until,token,fetchImpl,
      signal:AbortSignal.any([signal,AbortSignal.timeout(4000)])};
    const pools = await Promise.all(ids.map(async id=>{
      const times = await Promise.all([poolQuery,eventQuery].map(query=>stream({...options,query,id})));
      return {connectorId:id,at:iso(Math.min(...times)),waiters:0,errors:0};
    }));
    options.signal.throwIfAborted();
    const primary = await readCapacityPrimary(observer,responderPids,pin);
    options.signal.throwIfAborted();
    const sample = {...primary,pools,poolObserved:true,waiters:0,errors:0};
    const at = Date.parse(primary.at), finished=now();
    check(until<=at && at<=finished && finished-at<=15000
      && pools.every(pool=>finished-Date.parse(pool.at)<=15000)
      && completeCapacitySample(sample,connectors),
    'capacity_monitor_stop');
    return sample;
  };
}
