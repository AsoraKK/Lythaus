import { execFileSync } from 'node:child_process';

const sha = /^[a-f0-9]{40}$/;

function check(value, code) {
  if (!value) throw new Error(code);
}

function gitAt(cwd) {
  return (...args) => execFileSync('git', ['--no-replace-objects', ...args], {
    cwd, env:{PATH:process.env.PATH,SystemRoot:process.env.SystemRoot}, encoding:'utf8',
    stdio:['ignore','pipe','pipe'], timeout:20000, maxBuffer:8192,
  }).trim();
}

const controlPaths = ['.github/workflows/isolated-first-admin-enrollment.yml', '.github/workflows/isolated-admin-credential.yml', '.github/workflows/new-core-isolated-setup.yml',
  'scripts/ci', 'scripts/planetscale', 'scripts/check-npm-audit.js',
  ':(glob)**/package.json', ':(glob)**/package-lock.json', ':(glob)**/npm-shrinkwrap.json',
  ':(glob)**/.npmrc', ':(glob)**/.gitattributes', 'tools/openapi/oasdiff', 'tools/openapi/spectral-glob'];

export function verifyStageContinuity(stageSha, currentSha, cwd = process.cwd()) {
  check(sha.test(stageSha ?? '') && sha.test(currentSha ?? ''), 'isolated_stage_source_invalid');
  if (stageSha === currentSha) return;
  const git = gitAt(cwd);
  check(git('rev-parse', 'HEAD') === currentSha && git('rev-parse', '--is-shallow-repository') === 'false',
    'isolated_stage_history_incomplete');
  const range = stageSha + '..' + currentSha;
  const distance = git('rev-list', '--first-parent', '--count', range);
  check(/^\d+$/.test(distance) && git('rev-parse', currentSha + '~' + distance) === stageSha,
    'isolated_stage_first_parent_required');
  check(git('rev-list', '--first-parent', '--full-history', '--max-count=1', range, '--', ...controlPaths) === '',
    'isolated_stage_control_changed_reconciliation_required');
}

export function verifySwitchRepair(previousSha, currentSha, cwd = process.cwd()) {
  check(sha.test(previousSha) && sha.test(currentSha), 'isolated_credential_repair_commit_invalid');
  const git = gitAt(cwd);
  check(git('rev-parse','HEAD') === currentSha && git('rev-parse','--is-shallow-repository') === 'false',
    'isolated_credential_repair_history_incomplete');
  const distance = Number(git('rev-list','--first-parent','--count',previousSha + '..' + currentSha));
  check(Number.isSafeInteger(distance) && distance >= 1, 'isolated_credential_repair_parent_invalid');
  const repair = git('rev-parse',currentSha + '~' + (distance - 1));
  check(git('rev-parse',repair + '^1') === previousSha, 'isolated_credential_repair_parent_invalid');

  const controls = ['scripts/ci/isolated-control-history.mjs','scripts/ci/isolated-credential-gate.mjs',
    'scripts/ci/isolated-enrollment-gate.mjs'];
  const witness = 'docs/runbooks/receipts/isolated-switch-46232057147-control-blobs.txt';
  const reviewedFiles = new Set([...controls, witness, 'docs/runbooks/new-core-isolated-admin-setup.md',
    'scripts/tests/isolated-enrollment-gate.test.mjs','scripts/tests/isolated-credential-switch-repair.test.mjs',
    'scripts/tests/fixtures/isolated-stage-github-fetch.mjs']);
  const changed = git('diff','--name-only','--no-renames',previousSha,repair,'--').split('\n');
  check(controls.every(path => changed.includes(path)) && changed.includes(witness) && changed.every(path => reviewedFiles.has(path)),
    'isolated_credential_repair_files_changed');
  const witnessLines = git('show',repair + ':' + witness).split('\n');
  check(witnessLines.length === controls.length, 'isolated_credential_repair_blob_unverified');
  for (const [index, path] of controls.entries()) {
    const blob = git('rev-parse',repair + ':' + path);
    check(witnessLines[index] === blob + ' ' + path &&
      git('ls-tree',repair,'--',path) === '100644 blob ' + blob + '\t' + path, 'isolated_credential_repair_blob_unverified');
  }
  verifyStageContinuity(repair,currentSha,cwd);
}
