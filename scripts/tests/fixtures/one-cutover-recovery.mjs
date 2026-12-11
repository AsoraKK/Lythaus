import { createHash } from 'node:crypto';
import { oneCutoverApprovalComments, oneCutoverEvidenceReviewComment,
  oneCutoverRehearsalDigest } from '../../ci/one-cutover-recovery-policy.mjs';
import { assessPlanetScaleBackupEvidence, hash0021RestoreEvidenceRecord, REQUIRED_0021_RESTORE_SCOPE } from '../../ci/planetscale-0021-only-contract.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const time = hm => '2026-12-01T' + hm + ':00.000Z';
const now = Date.parse(time('10:00'));
const repository = new URL('https://github.com/AsoraKK/Lythaus/').pathname.slice(1, -1);
const owner = 211295889, environmentId = 18972418184;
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
  const branch = { id:destination.branchId, name:'main', kind:'postgresql', state:'ready', ready:true, production:true,
    deleted_at:null, deletion_protected:true };
  const backup = { id:'newbackup123', state:'success', created_at:time('06:00'), started_at:time('06:01'),completed_at:time('08:00'),
    expires_at:expiry, protected:true, deleted_at:null, database_branch:{id:branch.id,name:'main',deleted_at:null} };
  const record = { schemaVersion:'lythaus-0021-restore-evidence-v1', sourceBranch:{id:branch.id,name:'main'},
    selectedBackupId:backup.id, restoredBranch:{id:'nativetgt123',state:'ready',createdAt:time('08:06')},
    verifiedAt:time('08:10'), review:{reviewedBy:'fixture',reference:'synthetic review',reviewedAt:time('08:40')},
    evidenceSha256:artifact.sha256,artifactPath:artifact.path,verifiedScope:REQUIRED_0021_RESTORE_SCOPE.filter(s => s !== independent),
    unresolvedGates:[independent] };
  record.recordSha256 = hash0021RestoreEvidenceRecord(record);
  return {branch,backup,backupId:backup.id,restoreEvidenceRecord:record,restoreEvidenceArtifact:artifact,now};
}

function restored(target, label) {
  return { target, dataClass:'real-production-data', nativeBackupId:label + 'backup123', nativeBackupProtected:true,
    nativeBackupCompletedAt:time('08:00'), nativeBackupExpiresAt:expiry, restoredBranchId:label + 'branch123',
    objectKey:'held/' + label + '/fixture.age', objectVersion:'test-object-version', retrievedVersion:'test-object-version', containsHeldOrUnclassified:true, ciphertextBytes:1000, retrievedBytes:1000,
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
      'protected_field_read_and_lookup_or_verified_empty_inventory','required_application_key_versions_recovered',
      'required_object_versions_sizes_and_hashes_verified','legal_hold_inventory_and_dependencies_preserved'] };
}

function fixture(change = () => {}) {
  const native = nativeInputs();
  const archive = restored(destination, 'new');
  const state = {target:destination, verifiedChecks:[
    'restored_schema_and_effective_grants_match','restored_admin_membership_locked_credentialless_audit_principal_and_closed_bootstrap',
    'required_application_keys_recovered_and_required_object_versions_hash_verified','protected_reads_or_evidenced_empty_inventory',
    'subject_mapping_key_version_verified','readable_using_qualified_scoped_role_and_verified_tls',
    'no_serving_bindings_queues_cron_email_cleanup_or_external_dispatch','required_objects_and_hold_dependencies_recoverable'],
    totalMemberships:1,activeAdministrators:1,consumedLatches:1,completionEvents:1,unexplainedDifferences:0,
    missingObjects:0,missingKeys:0,externalDispatches:0,requiredKeys:1,recoveredKeys:1,requiredObjects:2,recoveredObjects:2,
    protectedFieldsPresent:1,protectedFieldReads:1,inventorySha256:archive.snapshotInventorySha256,
    schemaSha256:hash('schema'),aclSha256:hash('grants'),objectVersionsSha256:hash('objects'),keyVersionsSha256:hash('key-versions')};
  const p = { schemaVersion:'lythaus-one-cutover-recovery-v2', operation:'clean-no-import-new-core',
    workflowRunNumber:context.runNumber, releaseSha:context.releaseSha,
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
    restores:{native:{restoredBranchId:native.restoreEvidenceRecord.restoredBranch.id, snapshotAt:time('07:59'),
      restoreStartedAt:time('08:05'),restoreFinishedAt:time('08:10'),state:structuredClone(state)},
      r2:{archive,state:structuredClone(state)}},
    objectives:{maxRpoSeconds:300,maxRtoSeconds:600},
    reconciliation:{method:'verified-write-fence',evidenceSha256:hash('fence'),nativePointSha256:hash('PIT'),
      logicalPointSha256:hash('snapshot'),cutoff:time('08:04'),unappliedCommits:0,oldCoreImported:false,
      sourceHoldCustodySha256:hash('hold and version inventory')} };
  change(p,native);
  p.rehearsal.evidenceSha256 = oneCutoverRehearsalDigest(p);
  const packet = Buffer.from(JSON.stringify(p)), packetSha256 = hash(packet);
  const comments = oneCutoverApprovalComments({...p,packetSha256});
  const approve = (id,comment,approvedAt) => ({id,ownerId:owner,environmentId,state:'approved',comment,approvedAt});
  const nativeAssessment=assessPlanetScaleBackupEvidence(native);
  nativeAssessment.backup.startedAt=native.backup.started_at;
  return { context:{...context}, now, nativeAssessment, packet, packetSha256,
    evidenceReview:{id:100, reviewerId:p.reviewerId,comment:oneCutoverEvidenceReviewComment(packetSha256),reviewedAt:time('08:50')},
    approvals:[approve(101,comments.risk,time('09:05')), approve(102,comments.cutover,time('09:10'))] };
}

export { context, destination, environmentId, fixture, hash, independent, owner, repository, source, time, nativeInputs };
