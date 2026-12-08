import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { parse } from 'yaml';

test('a proposed decision never changes the release gate or authorizes a deployment', () => {
  const run = spawnSync(process.execPath, ['scripts/ci/verify-production-recovery-readiness.mjs'], {
    encoding:'utf8', env:{...process.env, ASSESS_ONE_CUTOVER_PACKET:'true', RELEASE_SHA:'a'.repeat(40),
      PLANETSCALE_API_TOKEN:'', PLANETSCALE_PRODUCTION_BACKUP_ID:'', PLANETSCALE_0021_BACKUP_ID:'',
      GITHUB_OUTPUT:'', RECOVERY_READINESS_REPORT_FILE:'', GITHUB_ACTIONS:'false'},
  });
  assert.equal(run.status, 1);
  const report = JSON.parse(run.stdout);
  assert.equal(report.ok, false);
  assert.equal(report.ready, false);
  assert.equal(report.proposedOneCutoverDecision.status, 'NO_GO');
  assert.equal(report.proposedOneCutoverDecision.independentRecoveryStatus, 'UNVERIFIED');
  assert.ok(report.blockers.includes('production_recovery_provider_inputs_missing_or_invalid'));

  const release = parse(readFileSync('.github/workflows/production-release.yml','utf8'));
  const render = release.jobs.cutover_review_text;
  assert.deepEqual(render.permissions, {contents:'read','pull-requests':'read'});
  assert.equal(render.environment, undefined);
  assert.equal(render.outputs, undefined);
  assert.match(render.steps.at(-1).run, /--review-text/);
  assert.match(render.if, /github.run_attempt == 1/);
  for (const job of Object.values(release.jobs)) assert.doesNotMatch(JSON.stringify(job.needs ?? []), /cutover_review_text/);
  const gate = release.jobs.preflight.steps.find(s => s.id === 'recovery');
  assert.equal(gate.run,'node scripts/ci/verify-production-recovery-readiness.mjs');
  assert.equal(gate['continue-on-error'], undefined);
  assert.equal(Object.keys(release.jobs.preflight.outputs).some(key => key.includes('one_cutover')), false);
  const manifest = readFileSync('scripts/ci/build-release-manifest.mjs','utf8');
  assert.match(manifest,/independentRecoveryStatus === 'VERIFIED',/);
  assert.doesNotMatch(manifest,/ONE_CUTOVER_RISK_ACCEPTED/);
});
