import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { verifySwitchRepair } from '../ci/isolated-credential-gate.mjs';

const gatePath = 'scripts/ci/isolated-credential-gate.mjs';
const witnessPath = 'docs/runbooks/receipts/isolated-switch-46232057147-gate-blob.txt';

function history(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'isolated-switch-repair-'));
  t.after(() => rmSync(cwd, {recursive:true, force:true}));
  const options = ['-c','user.name=Fixture','-c','user.email=fixture@example.invalid',
    '-c','core.hooksPath=disabled-hooks','-c','commit.gpgsign=false'];
  function git(args, input) {
    return execFileSync('git', [...options, ...args], {
      cwd, input, encoding:'utf8', stdio:['pipe','pipe','pipe'],
    }).trim();
  }
  function stage(path, content) {
    const blob = git(['hash-object','-w','--stdin'], content);
    git(['update-index','--add','--cacheinfo','100644,' + blob + ',' + path]);
    return blob;
  }
  function commit(message) {
    git(['commit','--allow-empty','-m',message]);
    return git(['rev-parse','HEAD']);
  }
  git(['init','-b','main']);
  const oldBlob = stage(gatePath, 'export const gate = 1;\n');
  const previous = commit('historical control');
  function stageRepair(witnessBlob) {
    const blob = stage(gatePath, 'export const gate = 2;\n');
    stage(witnessPath, (witnessBlob ?? blob) + '\n');
    return blob;
  }
  return {cwd, git, stage, commit, previous, oldBlob, stageRepair};
}

test('the reviewed first-parent repair and subsequent unrelated commits preserve the receipt', t => {
  const f = history(t);
  f.stageRepair();
  f.stage('scripts/tests/isolated-credential-switch-repair.test.mjs', 'fixture\n');
  f.stage('docs/runbooks/new-core-isolated-admin-setup.md', 'fixture\n');
  const repair = f.commit('reviewed repair with tests and documentation');
  verifySwitchRepair(f.previous, repair, f.cwd);
  f.stage('docs/notes.md', 'later note\n');
  const later = f.commit('unrelated note');
  verifySwitchRepair(f.previous, later, f.cwd);
  assert.throws(() => verifySwitchRepair(f.previous, repair, f.cwd), /repair_history_incomplete/);
});

test('the witness must authenticate the gate blob at the repair commit itself', t => {
  const f = history(t);
  const gate = f.stageRepair(f.oldBlob);
  const repair = f.commit('incorrect witness');
  assert.throws(() => verifySwitchRepair(f.previous, repair, f.cwd), /repair_blob_unverified/);
  f.stage(witnessPath, gate + '\n');
  const later = f.commit('change the witness after the fact');
  assert.throws(() => verifySwitchRepair(f.previous, later, f.cwd), /repair_blob_unverified/);
});

test('a repair that also changes another protected path fails closed', t => {
  const f = history(t);
  f.stageRepair();
  f.stage('.github/workflows/isolated-first-admin-enrollment.yml', 'fixture\n');
  const current = f.commit('unreviewed workflow change during repair');
  assert.throws(() => verifySwitchRepair(f.previous, current, f.cwd), /repair_files_changed/);
});

test('a later control change remains disqualifying after its original content is restored', t => {
  const f = history(t);
  f.stageRepair();
  f.commit('reviewed repair');
  f.stage(gatePath, 'export const gate = 3;\n');
  const changed = f.commit('later control change');
  assert.throws(() => verifySwitchRepair(f.previous, changed, f.cwd), /control_changed/);
  f.stage(gatePath, 'export const gate = 2;\n');
  const restored = f.commit('restore the reviewed content');
  assert.throws(() => verifySwitchRepair(f.previous, restored, f.cwd), /control_changed/);
});

test('an intervening first-parent commit prevents a later repair from becoming the bridge', t => {
  const f = history(t);
  f.commit('other change lands before the repair');
  f.stageRepair();
  const current = f.commit('repair at the wrong position');
  assert.throws(() => verifySwitchRepair(f.previous, current, f.cwd), /repair_files_changed/);
});

test('a merged side parent cannot be substituted for the historical control', t => {
  const f = history(t);
  f.git(['switch','-c','side']);
  const side = f.commit('side branch commit');
  f.git(['switch','main']);
  f.stageRepair();
  f.commit('reviewed repair');
  f.git(['merge','--no-ff','-m','merge side branch','side']);
  const current = f.git(['rev-parse','HEAD']);
  assert.throws(() => verifySwitchRepair(side, current, f.cwd), /repair_parent_invalid/);
});
