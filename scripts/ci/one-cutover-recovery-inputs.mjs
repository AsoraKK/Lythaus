import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { read0021RestoreEvidenceRecord } from './planetscale-0021-restore-evidence-loader.mjs';
import { assessPlanetScaleBackupEvidence } from './planetscale-0021-only-contract.mjs';
import { githubRead } from './planetscale-native-restore-evidence.mjs';
import { githubArtifactDownloader } from './planetscale-native-restore-cleanup-artifact-transport.mjs';
import { planetScaleServiceTokenAuthorizationHeader } from '../planetscale/service-token-auth.mjs';
import { assessOneCutoverRecovery, oneCutoverApprovalComments, oneCutoverEvidenceReviewComment,
  oneCutoverRehearsalBytes } from './one-cutover-recovery-policy.mjs';

import { REPOSITORY as repository } from './lythaus-new-core-schema-install-control.mjs';
const repositoryId = 1010752912;
const ownerId = 211295889;
const environmentId = 18972418184;
const releaseWorkflow = '.github/workflows/production-release.yml';
const rehearsalWorkflow = '.github/workflows/new-core-real-data-recovery.yml';
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const id = value => /^[1-9]\d{0,15}$/.test(String(value)) && Number.isSafeInteger(Number(value));
const sha = value => typeof value === 'string' && /^[0-9a-f]{40}$/.test(value);
const check = (ok, reason) => { if (!ok) throw new Error('one_cutover_' + reason); };

export function boundReleasePacket(releaseSha, runId, runNumber) {
  check(sha(releaseSha) && id(runId), 'packet_binding');
  const bytes = execFileSync('git', ['show', releaseSha + ':infrastructure/cloudflare/one-cutover-recovery.packet.json'],
    {maxBuffer:49152, stdio:['ignore','pipe','ignore']});
  const template = JSON.parse(bytes);
  check(!Object.hasOwn(template,'releaseSha') && !Object.hasOwn(template,'runId') && template.operation === 'clean-no-import-new-core'
    && id(runNumber) && template.workflowRunNumber === runNumber, 'template_prebound');
  return Buffer.from(JSON.stringify({...template, releaseSha, runId}));
}

async function reviewedComments(read, pr, expected) {
  const matches = [];
  for (let page = 1; page <= 10; page++) {
    const rows = await read('/issues/' + pr + '/comments?per_page=100&page=' + page);
    check(Array.isArray(rows), 'comment_listing');
    for (const row of rows) if (expected.includes(row.body)) matches.push(row);
    if (rows.length < 100) {
      return expected.map(body => {
        const entries = matches.filter(row => row.body === body);
        check(entries.length === 1, 'comment_missing_or_duplicated');
        return entries[0];
      });
    }
  }
  throw new Error('one_cutover_comment_listing_incomplete');
}

export function readArtifactMember(bytes) {
  const program = [
    'import io, sys, zipfile',
    'with zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())) as z:',
    '    names = z.infolist()',
    '    if len(names) != 1 or names[0].filename != "recovery-evidence.json" or not 0 < names[0].file_size <= 65536:',
    '        raise ValueError("artifact member")',
    '    sys.stdout.buffer.write(z.read(names[0]))',
  ].join('\n');
  return execFileSync('python3', ['-I', '-c', program], {input:bytes, maxBuffer:131072, timeout:5000, stdio:['pipe','pipe','ignore']});
}

async function checkedTransition(releaseSha) {
  const git = (...args) => execFileSync('git', args, {maxBuffer:1048576,stdio:['ignore','pipe','ignore']});
  check(git('rev-parse','HEAD').toString().trim() === releaseSha, 'checkout');
  const file = 'infrastructure/cloudflare/production-database-transition.json';
  const bytes = git('show', releaseSha + ':' + file);
  const map = JSON.parse(bytes);
  check(map.accountId === 'e5b7ae46e04698f507b7e4b3d4ef1af0' && map.organization === 'lythaus'
    && map.branch === 'main' && map.logicalDatabase === 'postgres'
    && map.rollback.database === 'lythaus-core' && map.rollback.databaseId === 'hzhe0cbn6rxi' && map.rollback.branchId === 'vqa2g2xc9wsl'
    && map.destination.database === 'lythaus-new-core' && map.destination.databaseId === '87dbkhprjh30'
    && map.destination.branchId === 'xwkb9quljkzd', 'transition_target');
  const [{checkExistingHostRecoveryTransition},{productionConfigs}] = await Promise.all([
    import('./prepare-no-import-worker-set.mjs'), import('./verify-cloudflare-hyperdrive-targets.mjs'),
  ]);
  const manifest = JSON.parse(git('show', releaseSha + ':infrastructure/cloudflare/native-hyperdrive-production.json'));
  checkExistingHostRecoveryTransition(manifest, productionConfigs(), map);
  return digest(bytes);
}

export async function readNewCoreNativeAssessment(env, packet, {fetchImpl = fetch, evidence = read0021RestoreEvidenceRecord, now = Date.now()} = {}) {
  const authorization = planetScaleServiceTokenAuthorizationHeader(env.PLANETSCALE_API_TOKEN ?? '');
  const backupId = packet.native?.backupId;
  check(typeof backupId === 'string' && /^[a-z0-9]{12}$/.test(backupId), 'checkpoint_id');
  const base = 'https://api.planetscale.com/v1/organizations/lythaus/databases/lythaus-new-core';
  const [db, branch, backup] = await Promise.all(['','/branches/main','/branches/main/backups/' + backupId].map(async path => {
    const response = await fetchImpl(base + path, {method:'GET', redirect:'error', headers:{Authorization:authorization,Accept:'application/json'},
      signal:AbortSignal.timeout(15000)});
    check(response.ok, 'checkpoint_provider_read');
    return response.json();
  }));
  check(db.id === '87dbkhprjh30' && db.name === 'lythaus-new-core' && db.kind === 'postgresql'
    && branch.id === 'xwkb9quljkzd' && backup.id === backupId && backup.database_branch?.id === branch.id, 'checkpoint_identity');
  const input = evidence(backupId, process.cwd());
  const assessment=assessPlanetScaleBackupEvidence({branch, backup, backupId, restoreEvidenceRecord:input.record,
    restoreEvidenceRecordPath:input.recordPath, restoreEvidenceArtifact:input.evidenceArtifact, now});
  return {...assessment,backup:{...assessment.backup,startedAt:backup.started_at ?? null}};
}

export async function collectDecision(env, {
  read = suffix => githubRead(env, suffix), download = githubArtifactDownloader(env),
  transition = checkedTransition, member = readArtifactMember, packetBytes, now, checkpoint = readNewCoreNativeAssessment,
} = {}) {
  const releaseSha = env.RELEASE_SHA;
  const runId = env.GITHUB_RUN_ID;
  check(env.GITHUB_ACTIONS === 'true' && env.GITHUB_REPOSITORY === repository && env.GITHUB_REPOSITORY_ID === String(repositoryId)
    && env.GITHUB_EVENT_NAME === 'workflow_dispatch' && env.GITHUB_REF === 'refs/heads/main' && env.GITHUB_REF_PROTECTED === 'true'
    && env.GITHUB_WORKFLOW_REF === repository + '/' + releaseWorkflow + '@refs/heads/main'
    && sha(releaseSha) && env.GITHUB_WORKFLOW_SHA === releaseSha && env.GITHUB_SHA === releaseSha
    && env.GITHUB_ACTOR_ID === String(ownerId) && env.GITHUB_ACTOR === env.GITHUB_TRIGGERING_ACTOR
    && id(env.GITHUB_RUN_NUMBER) && env.GITHUB_RUN_ATTEMPT === '1' && id(runId)
    && env.CUTOVER_MODE === 'force_auth_critical' && env.REQUIRE_ADMIN_REBIND_BACKUP_CAPABILITY !== 'true', 'workflow_context');
  const packet = packetBytes ?? boundReleasePacket(releaseSha, runId, env.GITHUB_RUN_NUMBER);
  const packetSha256 = digest(packet);
  const p = JSON.parse(packet);
  check(p.releaseSha === releaseSha && p.runId === runId && p.workflowRunNumber === env.GITHUB_RUN_NUMBER && id(p.rehearsal?.runId) && id(p.rehearsal?.artifactId)
    && sha(p.rehearsal.controlSha) && id(env.CUTOVER_RELEASE_PR) && id(p.reviewerId), 'reference_ids');
  const statements = oneCutoverApprovalComments({...p,packetSha256});

  const [active, protection, pr, history, prior, artifact, lineage, comments, transitionSha256] = await Promise.all([
    read('/actions/runs/' + runId), read('/git/ref/heads/main'), read('/pulls/' + env.CUTOVER_RELEASE_PR),
    read('/actions/runs/' + runId + '/approvals'), read('/actions/runs/' + p.rehearsal.runId),
    read('/actions/artifacts/' + p.rehearsal.artifactId), read('/compare/' + p.rehearsal.controlSha + '...' + releaseSha),
    reviewedComments(read, env.CUTOVER_RELEASE_PR, [statements.risk, statements.cutover, oneCutoverEvidenceReviewComment(packetSha256)]),
    transition(releaseSha),
  ]);
  check(protection.object?.sha === releaseSha && active.id === Number(runId) && active.workflow_id === 340239562
    && active.repository?.id === repositoryId && active.head_repository?.id === repositoryId && active.head_sha === releaseSha
    && active.path === releaseWorkflow && active.event === 'workflow_dispatch' && active.head_branch === 'main'
    && active.run_number === Number(p.workflowRunNumber) && active.run_attempt === 1 && active.actor?.id === ownerId && active.status === 'in_progress', 'active_run');
  check(pr.number === Number(env.CUTOVER_RELEASE_PR) && pr.merged === true && pr.merge_commit_sha === releaseSha
    && pr.base?.ref === 'main' && pr.base.repo?.id === repositoryId, 'release_pr');
  const reviews = history.filter(r => r.environments?.some(e => e.id === environmentId && e.name === 'production'));
  check(reviews.some(r => r.state === 'approved' && r.user?.id === ownerId) && !reviews.some(r => r.state === 'rejected'), 'environment_review');
  check(prior.id === Number(p.rehearsal.runId) && prior.id !== active.id && prior.repository?.id === repositoryId
    && prior.actor?.id === p.operatorId
    && prior.head_repository?.id === repositoryId && prior.path === rehearsalWorkflow && prior.event === 'workflow_dispatch'
    && prior.run_attempt === 1 && prior.head_branch === 'main' && prior.head_sha === p.rehearsal.controlSha
    && prior.status === 'completed' && prior.conclusion === 'success' && lineage.merge_base_commit?.sha === prior.head_sha
    && ['ahead','identical'].includes(lineage.status), 'rehearsal_provenance');
  check(artifact.id === Number(p.rehearsal.artifactId) && artifact.name === 'new-core-real-data-recovery'
    && artifact.workflow_run?.id === prior.id && artifact.workflow_run?.head_sha === prior.head_sha
    && artifact.expired === false && artifact.digest === 'sha256:' + p.rehearsal.artifactSha256, 'artifact_provenance');
  const bytes = await download({artifactId:p.rehearsal.artifactId, runId:p.rehearsal.runId});
  check(digest(bytes) === p.rehearsal.artifactSha256, 'archive_digest');
  const receipt = member(bytes);
  check(digest(receipt) === p.rehearsal.evidenceSha256 && receipt.equals(oneCutoverRehearsalBytes(p)), 'archive_content');
  const [risk,cutover,evidence] = comments;
  check(['MEMBER','COLLABORATOR'].includes(evidence.author_association), 'untrusted_reviewer');
  for (const [item,author] of [[risk,ownerId],[cutover,ownerId],[evidence,p.reviewerId]]) {
    check(id(item.id) && item.user?.id === author && item.user.type === 'User' && item.created_at === item.updated_at
      && item.issue_url === 'https://api.github.com/repos/' + repository + '/issues/' + pr.number, 'comment_provenance');
  }
  check(Date.parse(evidence.created_at) >= Math.max(Date.parse(active.created_at), Date.parse(prior.updated_at))
    && [p.restores.native, p.restores.r2.archive].every(r => Date.parse(prior.run_started_at) <= Date.parse(r.restoreStartedAt)
      && Date.parse(r.restoreFinishedAt) <= Date.parse(prior.updated_at)), 'review_before_rehearsal');
  const nativeAssessment = await checkpoint(env, p);
  check(nativeAssessment?.branch?.id === 'xwkb9quljkzd', 'checkpoint_changed');
  const files = lineage.files;
  const allowed = new Set(['infrastructure/cloudflare/one-cutover-recovery.packet.json',
    'docs/evidence/production-cutover/0021-restore-evidence/' + p.native.backupId + '.json',
    nativeAssessment.restoreEvidence?.evidenceArtifact?.path]);
  check(lineage.status === 'ahead' && Array.isArray(files) && files.length > 0 && files.length <= 3
    && files.some(file => file.filename === 'infrastructure/cloudflare/one-cutover-recovery.packet.json')
    && files.every(file => file.status === 'added' && typeof file.filename === 'string' && allowed.has(file.filename)),
    'release_changed_since_rehearsal');
  const approvals = [risk,cutover].map(item => ({id:item.id,ownerId:item.user.id,environmentId,state:'approved',
    comment:item.body,approvedAt:item.created_at}));
  return assessOneCutoverRecovery({context:{repository,ref:env.GITHUB_REF,workflowRef:env.GITHUB_WORKFLOW_REF,
    eventName:active.event,releaseSha,runId,runAttempt:String(active.run_attempt),workflowId:String(active.workflow_id),
    runNumber:String(active.run_number),transitionSha256},nativeAssessment,packet,packetSha256,approvals,now,
    evidenceReview:{id:evidence.id,reviewerId:evidence.user.id,reviewedAt:evidence.created_at,comment:evidence.body}});
}

export async function decisionReport(env) {
  try { return await collectDecision(env); } catch (error) {
    const blocker = /^one_cutover_[a-z_]+$/.test(error?.message || '') ? error.message : 'one_cutover_evidence_unavailable';
    return {ok:false,status:'NO_GO',independentRecoveryStatus:'UNVERIFIED',blockers:[blocker]};
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 3 || process.argv[2] !== '--review-text') throw new Error('expected --review-text');
  const bytes = boundReleasePacket(process.env.GITHUB_SHA, process.env.GITHUB_RUN_ID, process.env.GITHUB_RUN_NUMBER);
  const packetSha256 = digest(bytes);
  const p = JSON.parse(bytes);
  check([p.windowStart,p.windowEnd].every(t => typeof t === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(t)), 'window');
  console.log(JSON.stringify({packetSha256,evidence:oneCutoverEvidenceReviewComment(packetSha256),
    ...oneCutoverApprovalComments({...p,packetSha256})}, null, 2));
}
