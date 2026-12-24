import {isDeepStrictEqual as same} from 'node:util';
import {inlineDigest} from './new-core-inline-review.mjs';
import {baseline,compareWritten} from './new-core-written-state.mjs';
import {planetScaleServiceTokenAuthorizationHeader} from '../planetscale/service-token-auth.mjs';

const base='https://api.planetscale.com/v1/organizations/lythaus/databases/lythaus-new-core';
const observed='2026-12-24T13:53:14.999Z';
const staged='2026-12-23T07:58:35.353Z';
export const priorObservation={run:51598412137,at:observed,
  digest:'e0a67f8ab2f88d08b6e21a5397b2bbb6632f95ad62ab1390dc033f39f2837197'};
const iso=t=>typeof t==='string' && Number.isFinite(Date.parse(t)) ? new Date(t).toISOString():null;
const format=t=>t instanceof Date?t.toISOString():iso(t);
const safeCount=n=>typeof n==='string' && /^\d{1,20}$/.test(n)?n:null;

export function resetProjection(boot) {
  const counts={...baseline.facts.counts,boot,ins:'0',upd:'0'};
  return inlineDigest({...baseline,facts:{...baseline.facts,counts}});
}

export function restartSample(marker,now,after=observed) {
  const {boot,reset,ins,upd,del}=marker.facts.counts;
  const report=compareWritten(marker,now,after);
  const start=format(boot);
  const matches=staged<start && start<=observed && report.snapshotAt>observed && report.digest===priorObservation.digest
    && report.digest===resetProjection(start)
    && same(report.differences,['digest','boot','ins','upd']);
  return {...report,boot:start,reset:reset===null?null:format(reset),ins:safeCount(ins),upd:safeCount(upd),del:safeCount(del),matches};
}

export function eventCovers(event,boot) {
  return !!event && ['restart','maintenance'].includes(event.kind) && /^[a-f0-9]{64}$/.test(event.reference)
    && [event.start,boot,event.end].every(t=>typeof t==='string' && iso(t)===t)
    && staged<event.start && event.start<=boot && boot<=event.end && event.end<=observed;
}

export async function restartHistory(token,request=fetch) {
  const headers={Authorization:planetScaleServiceTokenAuthorizationHeader(token),Accept:'application/json'};
  async function list(path,maintenance) {
    try {
      const response=await request(base+path,{method:'GET',headers,redirect:'error',signal:AbortSignal.timeout(10000)});
      if(!response.ok) return {status:response.status,events:[]};
      const body=await response.json();
      if(!Array.isArray(body.data) || body.data.length>100 || body.next_page!==null) return {status:'incomplete',events:[]};
      const events=[];
      for(const row of body.data) {
        if(maintenance && (row.branch?.id!=='xwkb9quljkzd' || row.branch.name!=='main' || row.branch.deleted_at!==null))
          return {status:'wrong_branch',events:[]};
        const start=iso(maintenance?row.scheduled_at:row.started_at),end=iso(row.completed_at);
        if((end && end<staged) || ['canceled','expired'].includes(row.state)) continue;
        if(maintenance && row.state==='scheduled' && start>new Date().toISOString()) continue;
        if(!start || !end || start>end || typeof row.id!=='string' || !row.id ||
          (maintenance?row.state!=='completed':row.state!=='succeeded'||row.method!=='restart'))
          return {status:'conflict',events:[]};
        events.push({kind:maintenance?'maintenance':'restart',reference:inlineDigest(row.id),start,end});
      }
      return {status:'complete',events};
    } catch {return {status:'unavailable',events:[]};}
  }
  const [moves,maintenance]=await Promise.all([
    list('/branches/main/switchovers?per_page=100',false),list('/maintenance-events?branch=main&per_page=100',true)
  ]);
  return {moves,maintenance};
}

export function matchingEvent(history,boot) {
  const {moves,maintenance}=history;
  if([moves,maintenance].some(r=>r.status!=='complete')) return null;
  const events=[...moves.events,...maintenance.events];
  if(!events.length || events.some(e=>!eventCovers(e,boot))) return null;
  if(moves.events.length>1 || maintenance.events.length>1) return null;
  return {events};
}

export function restartDecision(first,second,history,runId) {
  const evidence=matchingEvent(history,first.boot);
  if(!first.matches || !second.matches || first.boot!==second.boot || !(first.snapshotAt<second.snapshotAt)
    || !evidence || !Number.isSafeInteger(runId) || runId<=0) return null;
  return {runId,boot:first.boot,...evidence};
}
