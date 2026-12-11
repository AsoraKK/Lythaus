import assert from 'node:assert/strict';
import test from 'node:test';
import { assessOneCutoverRecovery, oneCutoverRehearsalDigest } from '../ci/one-cutover-recovery-policy.mjs';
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

test('a successful rehearsal cannot carry its signed artifact forward to a different release slot or window', () => {
  const p=JSON.parse(fixture().packet);
  const receipt=oneCutoverRehearsalDigest(p);
  for (const canonical of [
    {...p,workflowRunNumber:'135'}, {...p,windowEnd:time('11:20')}, {...p,windowStart:time('09:01')},
    {...p,transitionSha256:hash('unreviewed connection change')},
  ]) assert.notEqual(oneCutoverRehearsalDigest(canonical),receipt);
});

test('native backup start must cover the entire approved window', () => {
  const f=fixture();
  const end=Date.parse(JSON.parse(f.packet).windowEnd);
  f.nativeAssessment.backup.createdAt=new Date(end-25*60*60*1000).toISOString();
  f.nativeAssessment.backup.startedAt=new Date(end-24*60*60*1000).toISOString();
  assert.equal(assessOneCutoverRecovery(f).ok,true);
  for(const started of [new Date(end-24*60*60*1000-1).toISOString(),undefined,null,'invalid',time('08:01')]) {
    f.nativeAssessment.backup.startedAt=started;
    assert.equal(assessOneCutoverRecovery(f).ok,false);
  }
  f.nativeAssessment.backup.startedAt=time('06:01');
  f.nativeAssessment.backup.expiresAt=new Date(end).toISOString();
  assert.equal(assessOneCutoverRecovery(f).ok,false);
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

test('an evidenced empty encrypted inventory requires recovered keys and an honest zero read count',()=>{
  const empty = p => {
    for (const lane of ['native','r2']) {
      p.restores[lane].state.protectedFieldsPresent=0;
      p.restores[lane].state.protectedFieldReads=0;
    }
    p.restores.r2.archive.protectedFieldReads=0;
  };
  assert.equal(assessOneCutoverRecovery(fixture(empty)).ok,true);
  noGo(fixture(p=>{empty(p);p.restores.r2.archive.protectedFieldReads=1;}));
  noGo(fixture(p=>{empty(p);p.restores.native.state.recoveredKeys=0;}));
  noGo(fixture(p=>{empty(p);p.restores.native.state.protectedFieldsPresent=1;}));
});

test('zero allowed recovery-point age requires measured zero on both actual snapshots',()=>{
  const at = time('08:00');
  const zero = p => {
    p.objectives.maxRpoSeconds=0;
    p.reconciliation.cutoff=at;
    p.restores.native.snapshotAt=at;
    p.restores.r2.archive.snapshotAt=at;
    p.restores.r2.archive.recoveryReferenceAt=at;
  };
  assert.equal(assessOneCutoverRecovery(fixture(zero)).ok,true);
  noGo(fixture(p=>{zero(p);p.restores.native.snapshotAt=time('07:59');}));
  noGo(fixture(p=>{zero(p);p.objectives.maxRpoSeconds=-1;}));
});

test('both distinct new-core restores must establish readable and contained destination state', () => {
  for (const lane of ['native','r2']) {
    for (const check of JSON.parse(fixture().packet).restores[lane].state.verifiedChecks) {
      noGo(fixture(p => {p.restores[lane].state.verifiedChecks=p.restores[lane].state.verifiedChecks.filter(item => item !== check);}),check);
    }
    for (const change of [s => {s.target=source;},s => {s.activeAdministrators=0;},s => {s.totalMemberships=2;},
      s => {s.completionEvents=2;},s => {s.consumedLatches=0;},s => {s.externalDispatches=1;},
      s => {s.missingObjects=1;},s => {s.recoveredKeys=0;},s => {s.protectedFieldReads=0;},
      s => {s.unexplainedDifferences=1;}]) noGo(fixture(p => change(p.restores[lane].state)));
  }
  for (const check of JSON.parse(fixture().packet).restores.r2.archive.verifiedChecks)
    noGo(fixture(p => {p.restores.r2.archive.verifiedChecks=p.restores.r2.archive.verifiedChecks.filter(i => i!==check);}),check);
  for (const edit of [
    r => {r.dataClass='synthetic';},r => {r.target=source;},r => {r.restoredBranchId=source.branchId;},
    r => {r.retrievedVersion='another-version';},r => {r.retrievedBytes--;}, r => {r.decryptedDumpSha256=hash('wrong');},r => {r.retrievedSha256=hash('wrong');},
    r => {r.restoredInventorySha256=hash('wrong');},r => {r.foreignKeysVerified=0;},r => {r.missingRequiredObjects++;},
    r => {r.missingKeyVersions++;},r => {r.outboundDispatches++;},r => {r.objectKey='routine/mixed.age';},
    r => {r.objectKey='held/synthetic/fixture.age';},r => {r.verifiedObjectVersions--;},r => {r.recoveredKeyVersions--;},
    r => {r.restoredActiveHolds++;},r => {r.unapprovedExportContents='fixture';},r => {r.nativeBackupProtected=false;},
    r => {r.nativeBackupCompletedAt='2026-11-29T08:00:00Z';},r => {r.nativeBackupExpiresAt=time('10:00');},
    r => {r.restoreFinishedAt=time('10:01');},r => {r.recoveryReferenceAt=time('08:06');},
    r => {r.restoreFinishedAt=time('08:16');},
  ]) noGo(fixture(p => edit(p.restores.r2.archive)));
  for (const edit of [
    p => {p.operation='lythaus-core-to-lythaus-new-core';}, p => {p.schemaVersion='lythaus-one-cutover-recovery-v1';},
    p => {p.restores.source=p.restores.r2;}, p => {p.workflowRunNumber='133';},
    p => {p.restores.r2.archive.restoredBranchId=p.restores.native.restoredBranchId;},
    p => {p.storage.bucket='other';},p => {p.storage.routineLockDays=34;},p => {p.storage.heldLock='35 days';},
    p => {p.storage.verifiedChecks.pop();},p => {p.storage.servingBindings=1;},
    p => {p.restores.native.state.schemaSha256=hash('changed-under-fence');},
    p => {p.restores.native.snapshotAt=time('07:58');},p => {p.restores.native.restoreFinishedAt=time('08:16');},
    p => {p.reconciliation.oldCoreImported=true;},p => {p.reconciliation.unappliedCommits=1;},
    p => {p.reconciliation.method='unknown';},p => {p.reconciliation.cutoff=time('08:01');},
    p => {p.reconciliation.sourceHoldCustodySha256='';},p => {p.objectives.maxRpoSeconds='300';},
  ]) noGo(fixture(edit));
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
