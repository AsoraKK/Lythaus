import assert from 'node:assert/strict';
import test from 'node:test';
import { assessOneCutoverRecovery } from '../ci/one-cutover-recovery-policy.mjs';
import { destination, fixture, hash, independent, owner, source, time } from './fixtures/one-cutover-recovery.mjs';

function noGo(input, label) {
  const result = assessOneCutoverRecovery(input);
  assert.equal(result.ok,false,label);
  assert.equal(result.status,'NO_GO',label);
  assert.equal(result.independentRecoveryStatus,'UNVERIFIED');
  assert.deepEqual(result.unresolvedGates,[independent]);
}

test('only the exact operation can proceed, with the native independent requirement still unresolved', () => {
  const input = fixture();
  assert.deepEqual(input.nativeAssessment.blockers,['restore_evidence_scope_missing:' + independent,'restore_evidence_has_unresolved_gates']);
  const pass = assessOneCutoverRecovery(input);
  assert.deepEqual(pass,{ok:true,status:'ONE_CUTOVER_RISK_ACCEPTED',blockers:[],independentRecoveryStatus:'UNVERIFIED',unresolvedGates:[independent]});
  assert.deepEqual(assessOneCutoverRecovery({...input,now:Date.parse(time('10:30'))}),pass);
  assert.equal(input.nativeAssessment.restoreEvidence.independentRecovery.status,'BLOCKED');
  noGo({});
});

test('a different SHA, branch, workflow, release slot, rerun, or UTC window cannot reuse the packet', () => {
  for (const [key,value] of Object.entries({releaseSha:'b'.repeat(40),repository:'someone/fork',ref:'refs/heads/dev',
    eventName:'pull_request',workflowRef:'wrong',workflowId:'1',runNumber:'135',runAttempt:'2',runId:'55124',transitionSha256:hash('different tree')})) {
    const f = fixture(); f.context[key] = value; noGo(f,key);
  }
  for (const at of [time('08:59'),time('11:00'),'2026-12-03T10:00:00Z']) noGo({...fixture(),now:Date.parse(at)},at);
  for (const change of [p => {p.windowStart='2026-11-29T00:00:00Z';},p => {p.windowStart='2026-11-31T09:00:00Z';},
    p => {p.runAttempt='2';},p => {p.operation='public-launch';},p => {p.rehearsal.runId=p.runId;},
    p => {delete p.rehearsal.controlSha;},p => {p.transitionSha256=hash('other release');}]) noGo(fixture(change));
});

test('native backup, restore, scope, review and artifact checks remain mandatory', () => {
  for (const change of [
    (p,n) => {n.backup.protected=false;},(p,n) => {n.backup.expires_at=time('09:50');},
    (p,n) => {n.restoreEvidenceRecord.review=null;},(p,n) => {n.restoreEvidenceArtifact.bytes=Buffer.from('modified');},
    (p,n) => {n.restoreEvidenceRecord.verifiedScope.pop();},(p,n) => {n.restoreEvidenceRecord.unresolvedGates.push('smoke');},
    (p,n) => {n.restoreEvidenceRecord.verifiedScope.push(independent);},p => {p.native.recordSha256=hash('different record');},
    p => {p.native.artifactSha256=hash('other bytes');},p => {p.native.restoredBranchId=destination.branchId;},
  ]) noGo(fixture(change));
});

test('real distinct restore results must cover retrieval, decrypt, protected objects, application reads and holds', () => {
  for (const target of ['source','destination']) {
    const p = JSON.parse(fixture().packet);
    for (const check of p.restores[target].verifiedChecks) {
      noGo(fixture(q => {q.restores[target].verifiedChecks=q.restores[target].verifiedChecks.filter(item => item !== check);}),check);
    }
    for (const edit of [
      r => {r.dataClass='synthetic';},r => {r.target={...r.target,databaseId:'incorrect'};},r => {r.restoredBranchId=source.branchId;},
      r => {r.retrievedBytes--;},r => {r.decryptedDumpSha256=hash('wrong');},r => {r.retrievedSha256=hash('wrong');},
      r => {r.restoredInventorySha256=hash('wrong');},r => {r.foreignKeysVerified=0;},r => {r.missingRequiredObjects++;},
      r => {r.missingKeyVersions++;},r => {r.outboundDispatches++;},r => {r.objectKey='routine/mixed.age';},
      r => {r.objectKey='held/synthetic/fixture.age';},r => {r.verifiedObjectVersions--;},r => {r.recoveredKeyVersions--;},
      r => {r.restoredActiveHolds++;},r => {r.unapprovedExportContents='fixture';},
      r => {r.nativeBackupProtected=false;},r => {r.nativeBackupCompletedAt='2026-11-29T08:00:00Z';},
      r => {r.nativeBackupExpiresAt=time('10:00');},r => {r.restoreFinishedAt=time('10:01');},
      r => {r.recoveryReferenceAt=time('08:06');},r => {r.restoreFinishedAt=time('08:16');},
    ]) noGo(fixture(q => edit(q.restores[target])));
  }
  for (const edit of [p => {p.restores.destination.restoredBranchId=p.restores.source.restoredBranchId;},
    p => {p.storage.bucket='other';},p => {p.storage.routineLockDays=34;},p => {p.storage.heldLock='35 days';},
    p => {p.storage.verifiedChecks.pop();},p => {p.storage.servingBindings=1;},p => {p.projection.heldDependenciesMissing=1;},
    p => {p.projection.activeHolds=0;},p => {p.restores.source.protectedFieldReads=0;},
    p => {p.projection.legacyMemberships=1;},p => {p.projection.verifiedChecks.pop();},p => {p.projection.completionEvents=2;},
    p => {p.projection.historicalTrustEvents=1;},p => {p.objectives.maxRpoSeconds='300';}]) noGo(fixture(edit));
});

test('requires independent evidence review and distinct owner decisions within the window bound to the exact bytes', () => {
  for (const edit of [
    f => {f.packet=Buffer.concat([f.packet,Buffer.from('\n')]);}, f => {f.packetSha256='';}, f => {f.packet=JSON.parse(f.packet);},
    f => {f.evidenceReview=null;}, f => {f.evidenceReview.reviewedAt=time('06:00');},f => {f.evidenceReview.reviewerId=owner;},
    f => {f.evidenceReview.comment='Reviewed';},f => {f.approvals.pop();},f => {f.approvals[0].ownerId++;},
    f => {f.approvals[0].environmentId++;},f => {f.approvals[1].state='rejected';},
    f => {f.approvals[1].comment=f.approvals[0].comment;},f => {f.approvals[0].approvedAt=time('08:59');},
    f => {f.approvals[0].approvedAt=time('09:11');},f => {f.approvals[1].approvedAt=time('10:01');},
    f => {f.approvals[1].id=f.approvals[0].id;},f => {f.evidenceReview.id=f.approvals[0].id;},
    f => {f.approvals[1].comment=f.approvals[1].comment.replace('55123','55124');},
  ]) { const f=fixture();edit(f);noGo(f); }
  noGo(fixture(p => {p.reviewerId=p.operatorId;}));
});
