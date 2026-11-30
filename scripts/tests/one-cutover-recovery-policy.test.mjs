import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { assessOneCutoverRecovery, oneCutoverApprovalComments, oneCutoverEvidenceReviewComment,
  oneCutoverRehearsalDigest } from '../ci/one-cutover-recovery-policy.mjs';
import { assessPlanetScaleBackupEvidence, hash0021RestoreEvidenceRecord, REQUIRED_0021_RESTORE_SCOPE } from '../ci/planetscale-0021-only-contract.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const time = hm => '2026-12-01T' + hm + ':00.000Z';
const now = Date.parse(time('10:00'));
const repository = 'AsoraKK/Lythaus', owner = 211295889, environmentId = 18972418184;
const context = { repository, workflowRef:repository + '/.github/workflows/production-release.yml@refs/heads/main',
  eventName:'workflow_dispatch', ref:'refs/heads/main', releaseSha:'a'.repeat(40), runId:'55123', runAttempt:'1',
  workflowId:'340239562', runNumber:'134', transitionSha256:hash('cutover contract fixture') };
const source = { organization:'lythaus', database:'lythaus-core', databaseId:'hzhe0cbn6rxi', branch:'main', branchId:'vqa2g2xc9wsl', logicalDatabase:'postgres' };
const destination = { ...source, database:'lythaus-new-core', databaseId:'87dbkhprjh30', branchId:'xwkb9quljkzd' };
const independent = 'independent_recovery_destination';
const expiry = '2026-12-03T06:00:00Z';

function nativeInputs() {
  const artifact = { path:'docs/evidence/production-cutover/0021-restore-evidence/artifacts/fixture.json',
    bytes:Buffer.from('fixture native evidence') };
  artifact.sha256 = hash(artifact.bytes);
  const branch = { id:source.branchId, name:'main', kind:'postgresql', state:'ready', ready:true, production:true,
    deleted_at:null, deletion_protected:true };
  const backup = { id:'oldbackup123', state:'success', created_at:time('06:00'), completed_at:time('06:10'),
    expires_at:expiry, protected:true, deleted_at:null, database_branch:{id:branch.id,name:'main',deleted_at:null} };
  const record = { schemaVersion:'lythaus-0021-restore-evidence-v1', sourceBranch:{id:branch.id,name:'main'},
    selectedBackupId:backup.id, restoredBranch:{id:'nativetgt123',state:'ready',createdAt:time('06:20')},
    verifiedAt:time('07:00'), review:{reviewedBy:'fixture',reference:'synthetic review',reviewedAt:time('07:30')},
    evidenceSha256:artifact.sha256,artifactPath:artifact.path,verifiedScope:REQUIRED_0021_RESTORE_SCOPE.filter(s => s !== independent),
    unresolvedGates:[independent] };
  record.recordSha256 = hash0021RestoreEvidenceRecord(record);
  return {branch,backup,backupId:backup.id,restoreEvidenceRecord:record,restoreEvidenceArtifact:artifact,now};
}

function restored(target, label) {
  return { target, dataClass:'real-production-data', nativeBackupId:label + 'backup123', nativeBackupProtected:true,
    nativeBackupCompletedAt:time('06:10'), nativeBackupExpiresAt:expiry, restoredBranchId:label + 'branch123',
    objectKey:'held/' + label + '/fixture.age', containsHeldOrUnclassified:true, ciphertextBytes:1000, retrievedBytes:1000,
    ciphertextSha256:hash(label + '-cipher'), retrievedSha256:hash(label + '-cipher'), manifestSha256:hash(label + '-manifest'),
    dumpSha256:hash(label + '-dump'), decryptedDumpSha256:hash(label + '-dump'),
    snapshotInventorySha256:hash(label + '-snapshot'), restoredInventorySha256:hash(label + '-snapshot'),
    tablesVerified:102, foreignKeysVerified:135, migrationsVerified:22, unexplainedDifferences:0, missingRequiredObjects:0,
    sourceActiveHolds:label === 'old' ? 1 : 0, restoredActiveHolds:label === 'old' ? 1 : 0,
    requiredObjectVersions:2, verifiedObjectVersions:2, requiredKeyVersions:1, recoveredKeyVersions:1, protectedFieldReads:1,
    missingKeyVersions:0, outboundDispatches:0, snapshotAt:time('08:00'), recoveryReferenceAt:time('08:04'),
    restoreStartedAt:time('08:05'), restoreFinishedAt:time('08:08'), verifiedChecks:[
      'source_primary_and_verified_tls','read_only_consistent_logical_snapshot','disposable_target_identity_verified',
      'no_serving_bindings_mail_jobs_or_external_dispatch','retrieved_from_private_r2','decrypted_after_retrieval',
      'manifest_dump_and_all_relation_fingerprints_verified','constraints_sequences_and_queued_work_verified',
      'protected_field_read_and_lookup_verified','required_application_key_versions_recovered',
      'required_object_versions_sizes_and_hashes_verified','legal_hold_inventory_and_dependencies_preserved'] };
}

function fixture(change = () => {}) {
  const native = nativeInputs();
  const p = { schemaVersion:'lythaus-one-cutover-recovery-v1', operation:'lythaus-core-to-lythaus-new-core', releaseSha:context.releaseSha,
    runId:context.runId, runAttempt:'1', windowStart:time('09:00'), windowEnd:time('11:00'),
    transitionSha256:context.transitionSha256, operatorId:owner, reviewerId:1234567,
    native:{ backupId:native.backupId, restoredBranchId:native.restoreEvidenceRecord.restoredBranch.id,
      recordSha256:native.restoreEvidenceRecord.recordSha256, artifactSha256:native.restoreEvidenceArtifact.sha256 },
    rehearsal:{runId:'55120',controlSha:'f'.repeat(40),artifactId:'567800',artifactSha256:hash('fixture artifact')},
    storage:{ accountId:'e5b7ae46e04698f507b7e4b3d4ef1af0', bucket:'lythaus-cutover-recovery-eu',
      jurisdiction:'eu',storageClass:'Standard',publicDevelopmentUrl:false,customDomains:0,servingBindings:0,
      routineLockDays:35,heldLock:'indefinite',verifiedChecks:['verified_separate_decryption_key_custody',
        'recoverable_versioned_application_keys','separate_scoped_upload_and_read_verified',
        'anonymous_read_denied','held_objects_excluded_from_expiry'] },
    restores:{source:restored(source,'old'),destination:restored(destination,'new')},
    objectives:{maxRpoSeconds:300,maxRtoSeconds:600},
    projection:{historicalModerationDecisions:1,historicalEnforcementEvents:1,historicalOutboxEvents:1,historicalTrustEvents:2,
      legacyCredentials:0,legacySessions:0,legacyMemberships:0,totalMemberships:1,activeAdministrators:1,consumedLatches:1,
      completionEvents:1,activeHolds:1,heldDependenciesMissing:0,unexplainedDifferences:0,outboundDispatches:0,
      verifiedChecks:['historical_actor_ids_and_exact_action_keys_preserved','locked_legacy_actor','legacy_sign_in_surfaces_empty',
        'existing_signed_admin_binding_preserved','locked_credentialless_bootstrap_principal','new_core_latch_and_completion_preserved',
        'no_queued_work_lost_duplicated_or_dispatched'] } };
  change(p,native);
  p.rehearsal.evidenceSha256 = oneCutoverRehearsalDigest(p);
  const packet = Buffer.from(JSON.stringify(p)), packetSha256 = hash(packet);
  const comments = oneCutoverApprovalComments({...p,packetSha256});
  const approve = (id,comment,approvedAt) => ({id,ownerId:owner,environmentId,state:'approved',comment,approvedAt});
  return { context:{...context}, now, nativeAssessment:assessPlanetScaleBackupEvidence(native), packet, packetSha256,
    evidenceReview:{id:100, reviewerId:p.reviewerId,comment:oneCutoverEvidenceReviewComment(packetSha256),reviewedAt:time('08:50')},
    approvals:[approve(101,comments.risk,time('09:05')), approve(102,comments.cutover,time('09:10'))] };
}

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
