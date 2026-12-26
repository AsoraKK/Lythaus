/**
 * Private, offline projection only. No client-controlled inputs, provider calls,
 * account privileges or rewards points. All money is in integer minor units.
 */
export const COMPENSATION_VERSION = 'fellowship-compensation-proposal-v1';
const dimensions = ['originalWork','quality','constructiveParticipation','peerSupport'] as const;
type Dimension = typeof dimensions[number];
type Measures = Record<Dimension,number>;
export const COMPENSATION_WEIGHTS = Object.freeze({
  originalWork:40, quality:30, constructiveParticipation:20, peerSupport:10,
});
interface FellowEvidence {
  fellowId:string;
  discipline:string;
  active:boolean;
  verified:boolean;
  measures:Measures;
}
interface Quarter {
  period:string;
  netProfitMinor:number;
  closed:boolean;
}
export interface ProfitPool {
  currency:string;
  previous:Quarter;
  current:Quarter;
  fundedMinor:number;
  financeApproved:boolean;
  targets:Record<string,Measures>;
  evidence:FellowEvidence[];
}
interface Allocation {
  key:string;
  fellowId:string;
  rank:number;
  score:number;
  amountMinor:number;
  currency:string;
}
function ordinal(period:string):number {
  const match=/^([1-9]\d{3})-Q([1-4])$/.exec(period);
  if(!match) throw new Error('invalid_compensation_quarter');
  return Number(match[1])*4+Number(match[2]);
}
function validate(values:Measures, minimum:number){
  if(!values || Object.keys(values).length!==dimensions.length ||
      dimensions.some(k=>!Number.isSafeInteger(values[k]) || values[k]<minimum)){
    throw new Error('invalid_compensation_evidence');
  }
}

/** Approved targets represent comparable effort per discipline. Quality counts
 * independently substantiated contributions. Never feed in raw engagement. */
export function projectFellowCompensation(pool:ProfitPool) {
  const {previous,current,fundedMinor,currency}=pool;
  const blocked = (reason:string)=>({state:'blocked' as const, reason, allocations:[] as Allocation[]});
  if (![previous.netProfitMinor,current.netProfitMinor,fundedMinor].every(Number.isSafeInteger) ||
      !/^[A-Z]{3}$/.test(currency) || fundedMinor<0) throw new Error('invalid_compensation_pool');
  if (ordinal(current.period)!==ordinal(previous.period)+1 ||
      previous.closed!==true || current.closed!==true || previous.netProfitMinor<=0 || current.netProfitMinor<=0) {
    return blocked('two_profitable_quarters_required');
  }
  if (pool.financeApproved!==true || !fundedMinor) return blocked('funding_required');
  const seen=new Set<string>();
  const entries=pool.evidence.map(f=>{
    if(!/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(f.fellowId) ||
       seen.has(f.fellowId)) throw new Error('duplicate_or_invalid_fellow');
    seen.add(f.fellowId);
    if(f.active!==true || f.verified!==true) return null;
    if(!Object.hasOwn(pool.targets,f.discipline)) throw new Error('missing_discipline_targets');
    const target=pool.targets[f.discipline];
    validate(target,1);
    validate(f.measures,0);
    // Cap each dimension independently. No volume substitutes for quality.
    const score=dimensions.reduce((sum,k)=>sum+Number(
      BigInt(COMPENSATION_WEIGHTS[k]*100)*BigInt(Math.min(f.measures[k],target[k]))/BigInt(target[k]),
    ),0);
    return score ? {fellowId:f.fellowId,score} : null;
  }).filter(e=>e!==null);
  if(!entries.length) return blocked('no_verified_contributions');
  entries.sort((a,b)=>b.score-a.score || (a.fellowId < b.fellowId ? -1:1));
  const total=BigInt(entries.reduce((sum,e)=>sum+e.score,0));
  let rank=0;
  const rows=entries.map(({fellowId,score},i)=>{
    if (!i || entries[i-1].score!==score) rank=i+1;
    const value=BigInt(fundedMinor)*BigInt(score);
    const row:Allocation={key:`fellow:${current.period}:${fellowId}`,fellowId,score,rank,currency,amountMinor:Number(value/total)};
    return {row, remainder:value%total};
  });
  const pennies=fundedMinor-rows.reduce((sum,x)=>sum+x.row.amountMinor,0);
  // Stable remainder allocation even when ingest order changes.
  for(const entry of [...rows].sort((a,b)=>a.remainder===b.remainder?0:a.remainder>b.remainder?-1:1).slice(0,pennies)){
    entry.row.amountMinor++;
  }
  return {state:'preview' as const, version:COMPENSATION_VERSION, period:current.period,
    allocations:rows.map(x=>x.row), automaticTransfers:false as const};
}

interface Receipt {key:string; reference:string; amountMinor:number; currency:string}
export function reconcileFellowPayments(allocations:readonly Allocation[], receipts:readonly Receipt[]) {
  const due=new Map(allocations.map(a=>[a.key,a]));
  if (due.size!==allocations.length) throw new Error('duplicate_award');
  const paid=new Map<string,Receipt>();
  const ids=new Set<string>();
  for(const item of receipts){
    const award=due.get(item.key);
    if(!award || !item.reference.trim() || award.amountMinor<=0 ||
        award.amountMinor!==item.amountMinor || award.currency!==item.currency) throw new Error('payment_mismatch');
    if(paid.get(item.key)?.reference===item.reference) continue;
    if(paid.has(item.key) || ids.has(item.reference)) throw new Error('duplicate_payment');
    paid.set(item.key,item);
    ids.add(item.reference);
  }
  return {paid:[...paid.values()],outstanding:allocations.filter(a=>a.amountMinor>0 && !paid.has(a.key))};
}
