import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { parse } from 'yaml';
import { verifyCheckpoints } from '../ci/one-cutover-recovery-inputs.mjs';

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
  assert.match(render.if, /github.run_number == 134/);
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

test('both provider checkpoints require fresh protection on the exact branch', async () => {
  const completed = '2026-11-30T04:30:00Z', expires = '2026-12-02T04:30:00Z';
  const now = Date.parse('2026-11-30T08:00:00Z');
  const receipt = nativeBackupId => ({nativeBackupId,nativeBackupCompletedAt:completed,nativeBackupExpiresAt:expires});
  const restores = {source:receipt('t7zu5th2m453'), destination:receipt('od6dwcnhomw4')};
  const targets = {'lythaus-core':['hzhe0cbn6rxi','vqa2g2xc9wsl',restores.source], 'lythaus-new-core':['87dbkhprjh30','xwkb9quljkzd',restores.destination]};
  async function verify(change = () => {}, at = now) {
    const env = {PLANETSCALE_API_TOKEN:'id:secret'};
    const fake = async (url, options) => {
      assert.equal(options.method,'GET');
      assert.equal(options.redirect,'error');
      const parts = new URL(url).pathname.split('/');
      assert.equal(parts.slice(0,5).join('/'), '/v1/organizations/lythaus/databases');
      const name = parts[5], [db,branch,r] = targets[name];
      let value = {id:db,name,kind:'postgresql'};
      if (parts.length > 6) value = {id:branch,name:'main',production:true,ready:true,state:'ready',deletion_protected:true};
      if (parts.length > 8) {
        assert.equal(parts[9], r.nativeBackupId);
        value = {id:r.nativeBackupId,state:'success',protected:true,database_branch:{id:branch,name:'main'},
          completed_at:completed,expires_at:expires};
      }
      change(name,parts.length,value);
      return {ok:true,json:async () => value};
    };
    return verifyCheckpoints(env, restores, fake, at);
  }
  assert.equal(await verify(), true);
  for (const target of Object.keys(targets)) {
    for (const [length,update] of [[6,x=>x.id='other'],[8,x=>x.deletion_protected=false],[10,x=>x.protected=false],
      [10,x=>x.database_branch.id='other'], [10,x=>x.completed_at=expires]]) {
      assert.equal(await verify((name,n,v) => {if (name === target && n === length) update(v);}),false);
    }
  }
  assert.equal(await verify(undefined, Date.parse(expires)), false);
});
