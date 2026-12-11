import { createHash } from 'node:crypto';
import { MAX_NATIVE_RECOVERY_EVIDENCE_AGE_MS, REQUIRED_0021_RESTORE_SCOPE } from './planetscale-0021-only-contract.mjs';
import { INDEPENDENT_RECOVERY_SCOPE } from './owner-recovery-exception.mjs';

import { REPOSITORY as repo } from './lythaus-new-core-schema-install-control.mjs';
const workflowRef = repo + '/.github/workflows/production-release.yml@refs/heads/main';
const owner = 211295889;
const environment = 18972418184;
const bucket = 'lythaus-cutover-recovery-eu';
const source = { organization:'lythaus', database:'lythaus-core', databaseId:'hzhe0cbn6rxi', branch:'main', branchId:'vqa2g2xc9wsl', logicalDatabase:'postgres' };
const destination = { ...source, database:'lythaus-new-core', databaseId:'87dbkhprjh30', branchId:'xwkb9quljkzd' };
const missing = 'restore_evidence_scope_missing:' + INDEPENDENT_RECOVERY_SCOPE;
const nativeBlockers = [missing, 'restore_evidence_has_unresolved_gates'];
const nativeScope = REQUIRED_0021_RESTORE_SCOPE.filter(item => item !== INDEPENDENT_RECOVERY_SCOPE);
const storageChecks = [
  'verified_separate_decryption_key_custody', 'recoverable_versioned_application_keys',
  'separate_scoped_upload_and_read_verified', 'anonymous_read_denied', 'held_objects_excluded_from_expiry',
];
const restoreChecks = [
  'source_primary_and_verified_tls', 'read_only_consistent_logical_snapshot', 'disposable_target_identity_verified',
  'no_serving_bindings_mail_jobs_or_external_dispatch', 'retrieved_from_private_r2', 'decrypted_after_retrieval',
  'manifest_dump_and_all_relation_fingerprints_verified', 'constraints_sequences_and_queued_work_verified',
  'protected_field_read_and_lookup_or_verified_empty_inventory', 'required_application_key_versions_recovered',
  'required_object_versions_sizes_and_hashes_verified', 'legal_hold_inventory_and_dependencies_preserved',
];
const restoredStateChecks = [
  'restored_schema_and_effective_grants_match',
  'restored_admin_membership_locked_credentialless_audit_principal_and_closed_bootstrap',
  'required_application_keys_recovered_and_required_object_versions_hash_verified',
  'protected_reads_or_evidenced_empty_inventory', 'subject_mapping_key_version_verified',
  'readable_using_qualified_scoped_role_and_verified_tls',
  'no_serving_bindings_queues_cron_email_cleanup_or_external_dispatch',
  'required_objects_and_hold_dependencies_recoverable',
];

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const hex = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value) && !/^0+$/.test(value);
const gid = value => typeof value === 'string' && /^[1-9][0-9]{0,18}$/.test(value);
const pid = value => typeof value === 'string' && /^[a-z0-9]{12}$/.test(value);
const positive = value => Number.isSafeInteger(value) && value > 0;
const count = value => Number.isSafeInteger(value) && value >= 0;
const object = value => !!value && typeof value === 'object' && !Array.isArray(value);
const sameSet = (items, expected) => Array.isArray(items) && items.length === expected.length && expected.every(item => items.includes(item));
const fields = (value, expected) => object(value) && sameSet(Object.keys(value), expected.split(' '));
const targetMatches = (actual, expected) => object(actual) && Object.keys(actual).length === Object.keys(expected).length
  && Object.entries(expected).every(([name, value]) => actual[name] === value);
const shaPair = (first, second) => hex(first) && first === second;

function stamp(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value)) return NaN;
  const normalized = value.includes('.') ? value : value.replace('Z', '.000Z');
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString() === normalized ? time : NaN;
}

function requireCheck(condition, code) {
  if (!condition) throw new Error('one_cutover_' + code);
}

// This canonical form is shared with the reader of the independently retrieved rehearsal artifact.
function canonicalJson(value) {
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  if (object(value)) return '{' + Object.keys(value).sort().map(k => JSON.stringify(k) + ':' + canonicalJson(value[k])).join(',') + '}';
  return JSON.stringify(value);
}

export function oneCutoverRehearsalBytes({ workflowRunNumber, windowStart, windowEnd, transitionSha256, native, storage, restores, reconciliation, objectives, operatorId }) {
  return Buffer.from(canonicalJson({ workflowRunNumber, windowStart, windowEnd, transitionSha256, native, storage, restores, reconciliation, objectives, operatorId }));
}

export function oneCutoverRehearsalDigest(packet) {
  return hash(oneCutoverRehearsalBytes(packet));
}

export function oneCutoverEvidenceReviewComment(packetSha256) {
  return 'I independently verified both new-core restores for the no-import cutover, including existing Admin, legal holds, key and object recovery, and measured RPO/RTO for packet SHA256 ' + packetSha256 + '.';
}

export function oneCutoverApprovalComments({ releaseSha, runId, windowStart, windowEnd, packetSha256 }) {
  const binding = `${repo} production-release run ${runId} attempt 1, release ${releaseSha}, UTC window ${windowStart} to ${windowEnd}, packet SHA256 ${packetSha256}.`;
  return {
    risk: 'I accept that a Cloudflare account lockout or outage can make same-account R2 recovery unavailable, even with the private keys. Independent recovery is unverified. This one-cutover risk acceptance applies only to ' + binding,
    cutover: 'I separately approve the production database traffic switch from lythaus-core/main hzhe0cbn6rxi/vqa2g2xc9wsl to lythaus-new-core/main 87dbkhprjh30/xwkb9quljkzd, postgres, only for ' + binding,
  };
}

function checkNative(a, pin, now, windowEnd) {
  const proof = a?.restoreEvidence;
  requireCheck(a?.ok === false && sameSet(a.blockers, nativeBlockers) && proof?.ok === false && sameSet(proof.blockers, nativeBlockers)
    && sameSet(proof.verifiedScope, nativeScope) && sameSet(proof.unresolvedGates, [INDEPENDENT_RECOVERY_SCOPE])
    && proof.independentRecovery?.exception === null && proof.independentRecovery.status === 'BLOCKED', 'additional_native_gate');
  requireCheck(fields(pin, 'backupId recordSha256 artifactSha256 restoredBranchId') && a.branch?.id === destination.branchId
    && a.branch.name === source.branch && a.backup?.protected === true
    && pid(pin?.backupId) && pin.backupId === a.backup.id && pin.backupId === proof.selectedBackupId
    && pid(pin.restoredBranchId) && pin.restoredBranchId === proof.restoredBranch?.id
    && ![source.branchId, destination.branchId].includes(pin.restoredBranchId)
    && shaPair(proof.recordSha256, pin.recordSha256) && shaPair(proof.evidenceArtifact?.sha256, pin.artifactSha256)
    && proof.evidenceArtifact.status === 'verified' && shaPair(proof.evidenceSha256, pin.artifactSha256), 'native_pin_mismatch');
  const completed = stamp(a.backup.completedAt), verified = stamp(proof.verifiedAt), reviewed = stamp(proof.review?.reviewedAt);
  const started = stamp(a.backup.startedAt);
  requireCheck(stamp(a.backup.createdAt) <= started && started <= completed
    && windowEnd - started <= MAX_NATIVE_RECOVERY_EVIDENCE_AGE_MS, 'native_start_outside_window');
  requireCheck(completed >= now - MAX_NATIVE_RECOVERY_EVIDENCE_AGE_MS && completed <= verified && verified <= reviewed
    && reviewed <= now && now < stamp(a.backup.expiresAt), 'native_expired');
  return reviewed;
}

function checkStorage(s) {
  requireCheck(fields(s, 'accountId bucket jurisdiction storageClass publicDevelopmentUrl customDomains servingBindings routineLockDays heldLock verifiedChecks')
    && s.accountId === 'e5b7ae46e04698f507b7e4b3d4ef1af0' && s.bucket === bucket && s.jurisdiction === 'eu'
    && s.storageClass === 'Standard' && s.publicDevelopmentUrl === false && s.customDomains === 0 && s.servingBindings === 0
    && Number.isSafeInteger(s.routineLockDays) && s.routineLockDays >= 35 && s.heldLock === 'indefinite'
    && sameSet(s.verifiedChecks, storageChecks), 'r2_storage_or_custody');
}

function checkRestore(r, target, objectives, now) {
  const allowedFields = 'target dataClass nativeBackupId nativeBackupProtected nativeBackupCompletedAt nativeBackupExpiresAt restoredBranchId '
    + 'objectKey objectVersion retrievedVersion containsHeldOrUnclassified ciphertextBytes retrievedBytes ciphertextSha256 retrievedSha256 manifestSha256 dumpSha256 '
    + 'decryptedDumpSha256 snapshotInventorySha256 restoredInventorySha256 tablesVerified foreignKeysVerified migrationsVerified '
    + 'unexplainedDifferences missingRequiredObjects missingKeyVersions outboundDispatches snapshotAt recoveryReferenceAt restoreStartedAt '
    + 'restoreFinishedAt verifiedChecks sourceActiveHolds restoredActiveHolds requiredObjectVersions verifiedObjectVersions '
    + 'requiredKeyVersions recoveredKeyVersions protectedFieldReads';
  requireCheck(fields(r, allowedFields) && targetMatches(r.target, target) && r.dataClass === 'real-production-data'
    && pid(r.restoredBranchId) && ![source.branchId, destination.branchId].includes(r.restoredBranchId)
    && pid(r.nativeBackupId) && r.nativeBackupProtected === true && now < stamp(r.nativeBackupExpiresAt)
    && typeof r.objectKey === 'string' && /^(?:held|routine)\/[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_.-]+)*$/.test(r.objectKey)
    && typeof r.objectVersion === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(r.objectVersion) && r.objectVersion === r.retrievedVersion
    && !r.objectKey.split('/').some(part => part === '.' || part === '..' || part === 'synthetic')
    && typeof r.containsHeldOrUnclassified === 'boolean' && (!r.containsHeldOrUnclassified || r.objectKey.startsWith('held/'))
    && count(r.sourceActiveHolds) && r.sourceActiveHolds === r.restoredActiveHolds
    && (r.sourceActiveHolds === 0 || r.containsHeldOrUnclassified)
    && sameSet(r.verifiedChecks, restoreChecks), 'r2_real_restore_scope');
  requireCheck(positive(r.ciphertextBytes) && r.ciphertextBytes === r.retrievedBytes
    && shaPair(r.ciphertextSha256, r.retrievedSha256) && hex(r.manifestSha256)
    && shaPair(r.dumpSha256, r.decryptedDumpSha256) && shaPair(r.snapshotInventorySha256, r.restoredInventorySha256)
    && positive(r.tablesVerified) && positive(r.foreignKeysVerified) && positive(r.migrationsVerified)
    && count(r.requiredObjectVersions) && r.requiredObjectVersions === r.verifiedObjectVersions
    && count(r.requiredKeyVersions) && r.requiredKeyVersions === r.recoveredKeyVersions && count(r.protectedFieldReads)
    && r.unexplainedDifferences === 0 && r.missingRequiredObjects === 0 && r.missingKeyVersions === 0
    && r.outboundDispatches === 0, 'r2_restore_integrity');
  const snapshot = stamp(r.snapshotAt), reference = stamp(r.recoveryReferenceAt);
  const started = stamp(r.restoreStartedAt), finished = stamp(r.restoreFinishedAt);
  requireCheck(stamp(r.nativeBackupCompletedAt) >= now - MAX_NATIVE_RECOVERY_EVIDENCE_AGE_MS
    && stamp(r.nativeBackupCompletedAt) <= snapshot && snapshot <= reference && reference <= started
    && started < finished && finished <= now && (reference - snapshot) / 1000 <= objectives.maxRpoSeconds
    && (finished - started) / 1000 <= objectives.maxRtoSeconds, 'r2_restore_time_or_objectives');
  return finished;
}

function checkRestoredState(state) {
  const keys = 'target verifiedChecks totalMemberships activeAdministrators consumedLatches completionEvents '
    + 'unexplainedDifferences missingObjects missingKeys externalDispatches requiredKeys recoveredKeys '
    + 'requiredObjects recoveredObjects protectedFieldsPresent protectedFieldReads inventorySha256 '
    + 'schemaSha256 aclSha256 objectVersionsSha256 keyVersionsSha256';
  requireCheck(fields(state, keys) && targetMatches(state.target, destination) && sameSet(state.verifiedChecks, restoredStateChecks)
    && state.totalMemberships === 1 && state.activeAdministrators === 1 && state.consumedLatches === 1 && state.completionEvents === 1
    && state.unexplainedDifferences === 0 && state.missingObjects === 0 && state.missingKeys === 0 && state.externalDispatches === 0
    && positive(state.requiredKeys) && state.requiredKeys === state.recoveredKeys
    && count(state.requiredObjects) && state.requiredObjects === state.recoveredObjects && count(state.protectedFieldsPresent)
    && count(state.protectedFieldReads) && state.protectedFieldReads <= state.protectedFieldsPresent
    && (state.protectedFieldsPresent === 0 || state.protectedFieldReads > 0)
    && [state.inventorySha256,state.schemaSha256,state.aclSha256,state.objectVersionsSha256,state.keyVersionsSha256].every(hex), 'restored_state');
}

function checkPair(p, assessment, now) {
  requireCheck(fields(p.restores, 'native r2') && fields(p.restores.native, 'restoredBranchId snapshotAt restoreStartedAt restoreFinishedAt state')
    && fields(p.restores.r2, 'archive state'), 'restore_pair');
  const native = p.restores.native, logical = p.restores.r2.archive;
  const endLogical = checkRestore(logical, destination, p.objectives, now);
  const completed = stamp(assessment.backup.completedAt);
  const snapshot = stamp(native.snapshotAt), start = stamp(native.restoreStartedAt), end = stamp(native.restoreFinishedAt);
  const reference = stamp(logical.recoveryReferenceAt);
  requireCheck(native.restoredBranchId === p.native.restoredBranchId && native.restoredBranchId !== logical.restoredBranchId
    && logical.nativeBackupId === p.native.backupId && stamp(logical.nativeBackupCompletedAt) === completed
    && stamp(logical.nativeBackupExpiresAt) === stamp(assessment.backup.expiresAt)
    && snapshot >= now - MAX_NATIVE_RECOVERY_EVIDENCE_AGE_MS && snapshot <= completed && completed <= start
    && snapshot <= reference && reference <= start && start < end && end <= now
    && (reference - snapshot) / 1000 <= p.objectives.maxRpoSeconds
    && (end - start) / 1000 <= p.objectives.maxRtoSeconds, 'native_restore_time_or_pair');
  checkRestoredState(native.state);
  checkRestoredState(p.restores.r2.state);
  requireCheck(logical.snapshotInventorySha256 === p.restores.r2.state.inventorySha256
    && logical.requiredKeyVersions === p.restores.r2.state.requiredKeys
    && logical.requiredObjectVersions === p.restores.r2.state.requiredObjects
    && logical.protectedFieldReads === p.restores.r2.state.protectedFieldReads, 'manifest_restore_mismatch');
  const rec = p.reconciliation;
  requireCheck(fields(rec, 'method evidenceSha256 nativePointSha256 logicalPointSha256 cutoff unappliedCommits oldCoreImported sourceHoldCustodySha256')
    && ['verified-write-fence','complete-transaction-record'].includes(rec.method) && hex(rec.evidenceSha256)
    && hex(rec.nativePointSha256) && hex(rec.logicalPointSha256) && hex(rec.sourceHoldCustodySha256)
    && stamp(rec.cutoff) === reference && rec.unappliedCommits === 0 && rec.oldCoreImported === false
    && (rec.method !== 'verified-write-fence' || canonicalJson(native.state) === canonicalJson(p.restores.r2.state)), 'point_reconciliation');
  return Math.max(end, endLogical);
}

function verify({ context:c, nativeAssessment, packet, packetSha256, approvals, evidenceReview, now }) {
  requireCheck(c?.repository === repo && c.ref === 'refs/heads/main' && c.workflowRef === workflowRef && c.eventName === 'workflow_dispatch'
    && c.workflowId === '340239562' && gid(c.runNumber) && c.runAttempt === '1' && gid(c.runId)
    && typeof c.releaseSha === 'string' && /^[a-f0-9]{40}$/.test(c.releaseSha), 'canonical_run');
  requireCheck(packet instanceof Uint8Array && packet.byteLength > 0 && packet.byteLength <= 128 * 1024
    && hex(packetSha256) && hash(packet) === packetSha256, 'packet_digest');
  const p = JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(packet));
  requireCheck(fields(p, 'schemaVersion operation releaseSha runId runAttempt windowStart windowEnd workflowRunNumber native rehearsal transitionSha256 operatorId reviewerId storage restores reconciliation objectives')
    && p.schemaVersion === 'lythaus-one-cutover-recovery-v2' && p.operation === 'clean-no-import-new-core'
    && p.workflowRunNumber === c.runNumber
    && p.releaseSha === c.releaseSha && p.runId === c.runId && p.runAttempt === '1'
    && shaPair(c.transitionSha256, p.transitionSha256), 'release_or_transition_mismatch');
  const start = stamp(p.windowStart), end = stamp(p.windowEnd);
  requireCheck(Number.isSafeInteger(now) && start <= now && now < end && end - start <= MAX_NATIVE_RECOVERY_EVIDENCE_AGE_MS, 'window');
  const nativeReviewed = checkNative(nativeAssessment, p.native, now, end);
  requireCheck(fields(p.rehearsal, 'runId controlSha artifactId artifactSha256 evidenceSha256') && gid(p.rehearsal.runId)
    && typeof p.rehearsal.controlSha === 'string' && /^[a-f0-9]{40}$/.test(p.rehearsal.controlSha)
    && p.rehearsal.runId !== c.runId && gid(p.rehearsal.artifactId) && hex(p.rehearsal.artifactSha256)
    && p.rehearsal.evidenceSha256 === oneCutoverRehearsalDigest(p), 'rehearsal_binding');
  requireCheck(fields(p.objectives, 'maxRpoSeconds maxRtoSeconds') && count(p.objectives.maxRpoSeconds) && positive(p.objectives.maxRtoSeconds)
    && positive(p.operatorId) && positive(p.reviewerId) && p.operatorId !== p.reviewerId && p.reviewerId !== owner, 'reviewer_or_objectives');
  checkStorage(p.storage);
  requireCheck(end < stamp(nativeAssessment.backup.expiresAt), 'checkpoint_expires_during_window');
  const restored = checkPair(p, nativeAssessment, now);
  requireCheck(stamp(p.restores.native.restoreFinishedAt) <= stamp(nativeAssessment.restoreEvidence.verifiedAt), 'native_readback_time');
  const reviewed = stamp(evidenceReview?.reviewedAt);
  requireCheck(positive(evidenceReview?.id) && evidenceReview.reviewerId === p.reviewerId && reviewed >= Math.max(restored,nativeReviewed)
    && reviewed <= now && evidenceReview.comment === oneCutoverEvidenceReviewComment(packetSha256), 'independent_evidence_review');
  const texts = oneCutoverApprovalComments({...p,packetSha256});
  requireCheck(Array.isArray(approvals) && approvals.length === 2 && approvals.every(a => positive(a?.id) && a.ownerId === owner
    && a.environmentId === environment && a.state === 'approved') && new Set([evidenceReview.id,...approvals.map(a => a.id)]).size === 3,
    'two_owner_approvals');
  const risk = stamp(approvals.find(a => a.comment === texts.risk)?.approvedAt);
  const cutover = stamp(approvals.find(a => a.comment === texts.cutover)?.approvedAt);
  requireCheck(risk >= start && risk >= reviewed && risk < cutover && cutover <= now, 'approval_scope_or_time');
}

export function assessOneCutoverRecovery({ now = Date.now(), ...input } = {}) {
  const facts = { independentRecoveryStatus:'UNVERIFIED', unresolvedGates:[INDEPENDENT_RECOVERY_SCOPE] };
  try {
    verify({...input, now});
    return {...facts, ok:true, status:'ONE_CUTOVER_RISK_ACCEPTED', blockers:[]};
  } catch (error) {
    const code = /^one_cutover_[a-z_]+$/.test(error?.message) ? error.message : 'one_cutover_invalid_evidence';
    return {...facts, ok:false, status:'NO_GO', blockers:[code]};
  }
}
