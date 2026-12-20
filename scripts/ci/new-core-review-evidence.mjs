import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { reassessment } from './new-core-inline-review.mjs';

export const reviewedPacket='bb5f6705ed5bd50bdce1e862e2a6076410fbf42929b66548c506bdafee7a467c';
const reviewedRecord='854007b576c8cc05600327497804b494e96d7cea16787d77464d1054442de849';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const check=(ok,reason)=>{if(!ok) throw Error('review_evidence_'+reason);};

export function registeredReview(bytes=readFileSync('docs/runbooks/receipts/restricted-review-50636675247.json')) {
  check(sha(bytes)===reviewedRecord,'unreviewed_record');
  const review=JSON.parse(bytes.toString('utf8'));
  check(review.kind==='AI_TECHNICAL' && review.humanApproval===false && review.packetSha256===reviewedPacket,'scope');
  return Object.freeze(review);
}

export function verifyReviewFiles({native,record,findings,disposition}) {
  check([native,record,findings,disposition].every(Buffer.isBuffer),'bytes');
  check(native.length===10882 && sha(native)===reviewedPacket,'native');
  const review=registeredReview(record);
  check(sha(findings)===review.findingsSha256 && sha(disposition)===review.dispositionSha256,'content');
  return review;
}

export function requireReassessment(files,review) {
  const verified=verifyReviewFiles(files);
  check(isDeepStrictEqual(verified,review),'record_mismatch');
  check(verified.openBlockers===0,'open_blockers');
}

export function verifyCustody(directory,files) {
  const review=verifyReviewFiles(files);
  const load=stem=>readFileSync(join(directory,'native-1220-'+stem+'-50636675247.json'));
  const compact=value=>sha(JSON.stringify(value));
  const evidence=JSON.parse(load('verified')),retention=JSON.parse(load('finite-retention'));
  const envelope=JSON.parse(load('original-artifacts'));
  check(compact(evidence)==='dcff1081799a5534cdbea9e46b462e4cad5dd3b5c60e5bae64fdeb03060037d4'
    && compact(retention)==='d701223bf13c8b87bcf5f24a4e79ba331607a6c15c01d86dadd311d169519ca9'
    && compact(envelope)===retention.independent.proof && envelope.recordDigest===compact(evidence),'custody');
  const source=readFileSync(join(directory,'native-1220-operator-a38bt7i7cryq.mjs.txt'),'utf8');
  check(sha(source.trim())===evidence.operatorSha256,'operator');
  const {packet,packetHash}=JSON.parse(load('operation')).reservation;
  check(compact(packet)===packetHash && packetHash===evidence.packetSha256 && packet.operatorSha===evidence.operatorSha256,'operation');
  const artifacts=envelope.archives.map(({key,id,digest,zip})=>{
    const observed=evidence.readback.out[key];
    check(observed.id===id && observed.sha256===digest && sha(Buffer.from(zip,'base64'))===digest,'artifact');
    return {key,id,digest};
  });
  check(artifacts.length===4 && new Set(artifacts.map(x=>x.id)).size===4,'inventory');
  return {packetBytes:files.native.length,recordSha256:sha(files.record),review,
    original:compact(evidence),retention:compact(retention),operator:evidence.operatorSha256,
    operation:packetHash,artifacts,activationAuthorized:false};
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  const [root,reviewDir]=process.argv.slice(2);
  try {
    if (root==='--release') {
      const original=registeredReview();
      const {review}=reassessment();
      check(review.packetSha256===original.packetSha256 && review.humanApproval===false,'lineage');
      console.log('Restricted technical review at '+review.reviewedAt+' has '+review.openBlockers+' unresolved blocker groups.');
      check(review.openBlockers===0,'open_blockers');
    } else {
      const read=name=>readFileSync(join(reviewDir,name));
      const files={native:readFileSync(join(root,'native-recovery-review-50636675247.md')),
        record:read('review-record.json'),findings:read('findings.md'),disposition:read('disposition.md')};
      console.log(JSON.stringify(verifyCustody(join(root,'receipts'),files)));
    }
  } catch(e) {
    console.error(/^review_evidence_\w+$/.test(e.message)?e.message:'review_evidence_unreadable');
    process.exitCode=1;
  }
}
