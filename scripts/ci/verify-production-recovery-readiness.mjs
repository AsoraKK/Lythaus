import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readNewCoreCheckpoint } from './new-core-recovery-reader.mjs';
import { assessPlanetScaleBackupEvidence, MAX_NATIVE_RECOVERY_EVIDENCE_AGE_MS, resolve0021BackupId } from './planetscale-0021-only-contract.mjs';
import { read0021RestoreEvidenceRecord } from './planetscale-0021-restore-evidence-loader.mjs';
import { ownerRecoveryContextFromEnvironment } from './owner-recovery-exception.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const backupId = resolve0021BackupId(process.env.PLANETSCALE_0021_BACKUP_ID, process.env.PLANETSCALE_PRODUCTION_BACKUP_ID);
const blockers = [];
if (!/^[a-f0-9]{40}$/.test(process.env.RELEASE_SHA ?? '')) blockers.push('production_recovery_release_sha_invalid');
let branch = null;
let backup = null;
try {
  const configured = process.env.PLANETSCALE_PRODUCTION_BACKUP_ID?.trim();
  if (configured && configured !== backupId) throw Error('checkpoint_conflict');
  ({branch, backup} = await readNewCoreCheckpoint(process.env.PLANETSCALE_API_TOKEN ?? '', backupId));
  const started = Date.parse(backup.started_at);
  const completed = Date.parse(backup.completed_at);
  if (!Number.isFinite(started) || !Number.isFinite(completed) || started > completed
    || Date.now() - started > MAX_NATIVE_RECOVERY_EVIDENCE_AGE_MS) {
    blockers.push('production_recovery_checkpoint_window_invalid');
  }
} catch (error) {
  const categories = new Map([
    ['checkpoint_identity', 'production_recovery_destination_mismatch'],
    ['checkpoint_conflict', 'production_recovery_backup_conflict'],
    ['checkpoint_provider_read', 'production_recovery_provider_read_failed'],
  ]);
  blockers.push(categories.get(error?.message) ?? 'production_recovery_provider_inputs_missing_or_invalid');
}
const input = read0021RestoreEvidenceRecord(backupId, root);
const assessment = assessPlanetScaleBackupEvidence({
  branch, backup, backupId, restoreEvidenceRecord: input.record, restoreEvidenceRecordPath: input.recordPath,
  restoreEvidenceArtifact: input.evidenceArtifact, ownerRecoveryContext: ownerRecoveryContextFromEnvironment(),
});
blockers.push(...assessment.blockers);
let adminSubjectRebindRecovery={status:'NOT_REQUESTED'};
if(process.env.REQUIRE_ADMIN_REBIND_BACKUP_CAPABILITY==='true'||process.env.ENABLE_ADMIN_SUBJECT_REBIND==='true') {
  try {
    const [{rebindGrantPayload},{verifyRebindRecoveryCapability}]=await Promise.all([
      import('./admin-subject-rebind-capability.mjs'),import('./admin-subject-rebind-recovery.mjs'),
    ]);
    adminSubjectRebindRecovery=verifyRebindRecoveryCapability({input,assessment,
      payload:rebindGrantPayload({root,committedOnly:process.env.CI==='true'}),releaseSha:process.env.RELEASE_SHA,root});
  } catch(error) {
    const code=/^admin_rebind_[a-z_]+$/.test(error?.message??'')?error.message:'admin_rebind_recovery_capability_unverified';
    blockers.push(code);adminSubjectRebindRecovery={status:'BLOCKED',blocker:code};
  }
}
const report = {
  sourceMainSha: process.env.RELEASE_SHA ?? null,
  databaseWrites: false,
  providerMutations: false,
  generatedAt: new Date().toISOString(),
  ready: blockers.length === 0,
  blockers: [...new Set(blockers)],
  ...assessment,
  adminSubjectRebindRecovery,
};
report.blockers = [...new Set(blockers)];
report.ok = report.ready;
if (process.env.ASSESS_ONE_CUTOVER_PACKET === 'true') {
  const { decisionReport } = await import('./one-cutover-recovery-inputs.mjs');
  report.proposedOneCutoverDecision = await decisionReport(process.env);
}
const output = `${JSON.stringify(report, null, 2)}\n`;
if (process.env.RECOVERY_READINESS_REPORT_FILE) {
  fs.mkdirSync(path.dirname(process.env.RECOVERY_READINESS_REPORT_FILE), { recursive: true });
  fs.writeFileSync(process.env.RECOVERY_READINESS_REPORT_FILE, output, { mode: 0o600 });
}
console.log(output.trimEnd());
if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT,
  `independent_recovery_status=${report.ready ? report.restoreEvidence.independentRecovery.status : 'BLOCKED'}\nrecovery_readiness_status=${report.ready ? 'PASS' : 'BLOCKED'}\n`);
if (!report.ready) process.exitCode = 1;
