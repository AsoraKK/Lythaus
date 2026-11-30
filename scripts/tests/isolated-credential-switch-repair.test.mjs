import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { verifySwitchRepair } from '../ci/isolated-control-history.mjs';

const gatePath = 'scripts/ci/isolated-credential-gate.mjs';
const enrollmentPath = 'scripts/ci/isolated-enrollment-gate.mjs';
const controlPaths = ['scripts/ci/isolated-control-history.mjs', gatePath, enrollmentPath];
const witnessPath = 'docs/runbooks/receipts/isolated-switch-46232057147-control-blobs.txt';

function reviewedContent(path) {
  return '// reviewed ' + path + '\n';
}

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
  stage(enrollmentPath, 'export const enrollment = 1;\n');
  const previous = commit('historical control');
  function stageRepair() {
    const records = controlPaths.map(path => stage(path, reviewedContent(path)) + ' ' + path);
    const witness = records.join('\n') + '\n';
    stage(witnessPath, witness);
    return witness;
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

for (const path of controlPaths) {
  test('the witness must authenticate the immutable regular blob for ' + path, t => {
    const f = history(t);
    const witness = f.stageRepair();
    const record = witness.split('\n').find(line => line.endsWith(' ' + path));
    const blob = record.split(' ')[0];
    f.stage(witnessPath, witness.replace(record, f.oldBlob + ' ' + path));
    const incorrect = f.commit('incorrect blob for one reviewed file');
    assert.throws(() => verifySwitchRepair(f.previous, incorrect, f.cwd), /repair_blob_unverified/);
    f.stage(witnessPath, witness);
    const later = f.commit('supply correct witness after the fact');
    assert.throws(() => verifySwitchRepair(f.previous, later, f.cwd), /repair_blob_unverified/);

    f.git(['switch','-c','file-mode-test',f.previous]);
    f.stageRepair();
    f.git(['update-index','--add','--cacheinfo','120000,' + blob + ',' + path]);
    const symlink = f.commit('substitute a symlink with identical blob contents');
    assert.throws(() => verifySwitchRepair(f.previous, symlink, f.cwd), /repair_blob_unverified/);
  });
}

test('the receipt binds the exact order of the three reviewed paths', t => {
  const f = history(t);
  const witness = f.stageRepair();
  f.stage(witnessPath, witness.trimEnd().split('\n').reverse().join('\n') + '\n');
  const reordered = f.commit('reorder the reviewed file records');
  assert.throws(() => verifySwitchRepair(f.previous, reordered, f.cwd), /repair_blob_unverified/);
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
  f.stage(gatePath, reviewedContent(gatePath));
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
