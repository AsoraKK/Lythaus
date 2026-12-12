import { recoverSnapshot } from './new-core-archive.mjs';
import { isDeepStrictEqual } from 'node:util';
import { readRestoredChild } from './new-core-snapshot.mjs';
import { privateTargetEnvironment, restoreInOneTransaction } from './new-core-targets.mjs';

// The protected caller supplies the admitted child and independently delivered
// reader. A loss of the COMMIT reply never authorizes another restore.
export async function restoreLogicalArchive({
  target,pin,identity,readObject,writerUrl,readerUrl,pgBin,cleanupAt,sourceFacts,
}, {restore=restoreInOneTransaction,readback=readRestoredChild,clock=Date.now}={}) {
  const writer=privateTargetEnvironment(writerUrl,target);
  const reader=privateTargetEnvironment(readerUrl,target);
  if (writer.role===reader.role) throw Error('recovery_target_separate_reader_required');
  const deadline=Date.parse(cleanupAt);
  if (!Number.isFinite(deadline) || deadline-clock()<60000 || deadline-clock()>105*60000)
    throw Error('recovery_target_cleanup_reserve');
  const archive=await recoverSnapshot(pin,identity,readObject);
  try {
    const {manifest,dump}=archive;
    if (sourceFacts?.enrollmentPreserved!==true || sourceFacts.schemaSha256!==manifest.schemaSha256
      || sourceFacts.aclSha256!==manifest.aclSha256 || !Number.isSafeInteger(sourceFacts.activeHolds)
      || sourceFacts.activeHolds<0 || (sourceFacts.activeHolds>0 && manifest.holdClassification!=='held-or-unclassified')) {
      throw Error('recovery_target_source_facts_mismatch');
    }
    const expected={connectionString:readerUrl,target,kind:'r2',expectedInventorySha256:manifest.inventorySha256};
    let uncertain=false;
    try {
      await restore({target,connectionString:writerUrl,pgBin,cleanupAt,now:clock(),manifest,dump});
    } catch(error) {
      if (error.message!=='recovery_target_outcome_requires_independent_readback') throw error;
      uncertain=true;
    }
    const result=await readback(expected);
    const facts=result?.databaseFacts;
    if (result?.branchId!==target.id || result.inventorySha256!==manifest.inventorySha256
      || result.enrollmentPreserved!==true || !isDeepStrictEqual(facts,sourceFacts)) {
      throw Error('recovery_target_readback_mismatch_reconcile');
    }
    if (uncertain) throw Error('recovery_target_ambiguous_commit_contents_match_reconcile');
    if (clock()>=deadline) throw Error('recovery_target_cleanup_due');
    return {branchId:result.branchId,inventorySha256:result.inventorySha256,tables:result.tables,sequences:result.sequences,
      enrollmentPreserved:result.enrollmentPreserved,databaseFacts:facts,objectVersion:pin.version,ciphertextSha256:pin.sha256,
      dumpSha256:manifest.dumpSha256,objectCount:manifest.objects.length};
  } finally {
    archive.dump.fill(0);
    for (const object of archive.objects) object.fill(0);
  }
}
