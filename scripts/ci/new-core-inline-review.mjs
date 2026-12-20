import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual as same } from 'node:util';

const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
export const priorDigest='d3c68f2b7dca616f9c7744fda1ac369e2557cc34c8443d1b7d00a68f08f243f8';
const requireFact=(ok,code)=>{if(!ok) throw Error('inline_review_'+code);};
export function reassessment(bytes=readFileSync(new URL('../../docs/runbooks/receipts/restricted-reassessment-59ceec7ff.json',import.meta.url))) {
  requireFact(sha(bytes)===priorDigest,'prior_record');
  return JSON.parse(bytes);
}

function sorted(value) {
  if(Array.isArray(value)) return value.map(sorted);
  if(value && Object.getPrototypeOf(value)===Object.prototype)
    return Object.fromEntries(Object.keys(value).sort().map(k=>[k,sorted(value[k])]));
  requireFact(value===null || ['string','boolean'].includes(typeof value) || Number.isSafeInteger(value),'encoding');
  return value;
}
export const inlineBytes=value=>Buffer.from(JSON.stringify(sorted(value))+'\n','utf8');
export const inlineDigest=value=>sha(inlineBytes(value));
const valid=h=>typeof h==='string' && /^[a-f0-9]{64}$/.test(h) && !/^0+$/.test(h);

export function releaseContext(plan) {
  const {reviewDigest,releaseRunId,...material}=plan;
  requireFact(material.application===true && /^[a-f0-9]{40}$/.test(material.sha)
    && Number.isSafeInteger(material.auditRunId) && Number.isSafeInteger(material.restrictedStageRunId)
    && material.auditRunId>0 && material.restrictedStageRunId>0 && material.auditRunId!==material.restrictedStageRunId
    && material.candidates?.length===4 && material.candidates.every(c=>valid(c.settings)&&valid(c.module))
    && valid(material.stageAuditDigest) && valid(material.accessServiceDigest)
    && valid(material.recoveryDecisionDigest) && valid(material.credentialDigest) && valid(material.capacityDigest)
    && valid(material.auditDigest) && valid(material.routeDigest),'target');
  return inlineDigest(material);
}

export function reviewInline(input,plan) {
  const prior=reassessment();
  const {review,findings,disposition}=input;
  requireFact(review?.kind==='AI_TECHNICAL' && review.humanApproval===false
    && review.packetSha256===prior.review.packetSha256 && review.priorDigest===priorDigest
    && review.contextDigest===releaseContext(plan),'lineage');
  const at=Date.parse(review.reviewedAt);
  requireFact(Number.isFinite(at) && new Date(at).toISOString()===review.reviewedAt
    && at>Date.parse(prior.review.reviewedAt) && at<=Date.parse(plan.approvedAt) && at<=Date.now(),'time');
  requireFact(review.findingsSha256===inlineDigest(findings) && review.dispositionSha256===inlineDigest(disposition)
    && Array.isArray(findings) && Array.isArray(disposition) && same(findings.map(f=>f.id),prior.open)
    && same(disposition.map(d=>d.id),prior.open),'content');
  for(const [i,f] of findings.entries()){
    const d=disposition[i];
    requireFact(typeof f.finding==='string' && f.finding.trim().length>0 && valid(f.evidenceSha256)
      && typeof d.reason==='string' && d.reason.trim().length>0 && ['OPEN','CLOSED'].includes(d.status),'resolution');
  }
  const count=disposition.filter(d=>d.status==='OPEN').length;
  requireFact(review.openBlockers===count && plan.reviewDigest===inlineDigest(review),'count');
  return {review,openBlockers:count,activationAuthorized:false};
}
