/** Server-side inputs only. An entitlement is never payment evidence. */
interface BillingEvent {
  receiptId:string;
  memberId:string;
  subscriptionId:string;
  sequence:number;
  state:'paid'|'cancel_at_expiry'|'refunded'|'expired'|'pending';
  tier:'premium'|'black';
  checked:boolean;
  currency:string;
  amountMinor:number;
  periodEndMs:number;
}

export function projectMembershipBilling(memberId:string, subscriptionId:string, nowMs:number, events:readonly BillingEvent[]){
  if(!memberId || !subscriptionId || !Number.isSafeInteger(nowMs)) throw new Error('billing_context_invalid');
  const seen = new Map<string,BillingEvent>();
  const order = new Set<number>();
  let latest: BillingEvent|undefined;
  for(const event of events){
    if(event.memberId!==memberId || event.subscriptionId!==subscriptionId || !event.receiptId ||
      event.checked!==true || !Number.isSafeInteger(event.sequence) || event.sequence<1 ||
      !Number.isSafeInteger(event.periodEndMs) || !Number.isSafeInteger(event.amountMinor) ||
      event.amountMinor<0 || !/^[A-Z]{3}$/.test(event.currency) ||
      !['paid','cancel_at_expiry','refunded','expired','pending'].includes(event.state) ||
      !['premium','black'].includes(event.tier)) throw new Error('billing_evidence_invalid');
    const original=seen.get(event.receiptId);
    if(original && original.sequence===event.sequence && original.tier===event.tier &&
        original.amountMinor===event.amountMinor && original.currency===event.currency &&
        original.periodEndMs===event.periodEndMs && original.state===event.state) continue;
    if(original || order.has(event.sequence)) throw new Error('billing_event_conflict');
    order.add(event.sequence);
    seen.set(event.receiptId,event);
    if(!latest || latest.sequence<event.sequence) latest=event;
  }
  const status=latest?.state ?? 'unavailable';
  const covered=latest && (status==='paid' || status==='cancel_at_expiry') && latest.periodEndMs>nowMs;
  // A dry run never changes user_entitlements or creates a subscription.
  return {status,projectedTier:covered ? latest!.tier : null,checkoutEnabled:false,applied:false};
}

interface Saving {id:string; currency:string; savingMinor:number}
export function totalVerifiedSavings(receipts:readonly Saving[]){
  const totals=new Map<string,number>();
  const seen=new Set<string>();
  for(const r of receipts){
    if(!r.id || seen.has(r.id) || !/^[A-Z]{3}$/.test(r.currency) ||
       !Number.isSafeInteger(r.savingMinor) || r.savingMinor<0) throw new Error('saving_evidence_invalid');
    seen.add(r.id);
    const sum=(totals.get(r.currency)??0)+r.savingMinor;
    if(!Number.isSafeInteger(sum)) throw new Error('saving_limit_exceeded');
    totals.set(r.currency,sum);
  }
  return [...totals].map(([currency,savingMinor])=>({currency,savingMinor}));
}

export function estimateSavingMinor(eligibleBillMinor:number, basisPoints:number){
  if(!Number.isSafeInteger(eligibleBillMinor) || eligibleBillMinor<0 ||
      !Number.isInteger(basisPoints) || basisPoints<1 || basisPoints>10000) throw new Error('discount_input_invalid');
  return Number(BigInt(eligibleBillMinor)*BigInt(basisPoints)/10000n);
}

export function selectionAvailability(input:{
  tier:'free'|'premium'|'black'; maximum:number; variant:string; level:number; family:string;
  selections:readonly {variantId:string;familyId:string;slot:number;state:string}[];
}){
  if(input.maximum<input.level) return 'locked';
  if(input.tier==='black') return 'included';
  const current=input.selections.find(s=>s.variantId===input.variant);
  if(current) return current.state==='eligible'?'selected':'dormant';
  if((input.tier==='free' && input.selections.length>0) ||
    input.selections.some(s=>s.slot===input.level || s.familyId===input.family)) return 'change_pending';
  return 'selectable';
}
