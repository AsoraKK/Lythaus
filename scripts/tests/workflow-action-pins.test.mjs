import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { collectWorkflowActionPinFailures, findUnpinnedActions } from '../validate-workflow-action-pins.mjs';
import { parseDocument } from 'yaml';

test('workflow action pin validator rejects mutable tags', () => {
  assert.deepEqual(
    findUnpinnedActions('- uses: actions/checkout@v4\n- uses: actions/setup-node@0123456789012345678901234567890123456789\n'),
    ['<workflow>: actions/checkout@v4 is not pinned to a 40-character commit SHA'],
  );
});

test('all repository workflows use immutable action references', () => {
  assert.deepEqual(collectWorkflowActionPinFailures(), []);
});

test('CodeQL setup and analysis share one action revision', () => {
  const workflow = parseDocument(readFileSync('.github/workflows/codeql.yml', 'utf8')).toJS();
  const actions = workflow.jobs.analyze.steps
    .map(step => step.uses)
    .filter(action => action?.startsWith('github/codeql-action/'));
  assert.ok(actions.some(action => action.startsWith('github/codeql-action/init@')));
  assert.ok(actions.some(action => action.startsWith('github/codeql-action/analyze@')));
  assert.equal(new Set(actions.map(action => action.split('@')[1])).size, 1,
    'Update all CodeQL steps together so the configuration stays compatible.');
});

test('pinned Gitleaks download keeps its scan and fallback with bounded retries', () => {
  const secretScan = readFileSync('scripts/secret-scan.sh', 'utf8');
  assert.match(secretScan, /VERSION="\$\{GITLEAKS_VERSION:-8\.18\.0\}"/);
  assert.match(secretScan, /ARCHIVE="gitleaks_\$\{VERSION\}_linux_x64\.tar\.gz"/);
  assert.ok(secretScan.includes('https://github.com/gitleaks/gitleaks/releases/download/v${VERSION}/${ARCHIVE}'));
  assert.match(secretScan, /curl --fail --silent --show-error --location/);
  assert.match(secretScan, /--retry 3 --retry-delay 2 --retry-max-time 30/);
  assert.match(secretScan, /echo "Attempting docker fallback"/);
  assert.match(secretScan, /exec docker run --rm -v "\$ROOT_DIR:\/repo" -w \/repo zricethezav\/gitleaks:8\.18\.0 detect/);
  assert.match(secretScan, /exec "\$GITLEAKS_BIN" detect --no-banner --redact --config/);
});

test('named steps and composite actions cannot bypass immutable action pins', t => {
  const root = mkdtempSync(path.join(tmpdir(), 'lythaus-action-pins-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, '.github/workflows'), { recursive: true });
  mkdirSync(path.join(root, '.github/actions/synthetic'), { recursive: true });
  writeFileSync(path.join(root, '.github/workflows/ci.yml'), '- name: Checkout\n  uses: actions/checkout@v4\n');
  writeFileSync(path.join(root, '.github/actions/synthetic/action.yaml'), '- name: Restore\n  uses: actions/cache/restore@v6\n');
  assert.deepEqual(collectWorkflowActionPinFailures(root), [
    '.github/workflows/ci.yml: actions/checkout@v4 is not pinned to a 40-character commit SHA',
    '.github/actions/synthetic/action.yaml: actions/cache/restore@v6 is not pinned to a 40-character commit SHA',
  ]);
});

test('inline comments do not hide mutable action references', () => {
  assert.deepEqual(findUnpinnedActions('- name: Synthetic\n  uses: owner/action@v4 # release tag\n'), [
    '<workflow>: owner/action@v4 is not pinned to a 40-character commit SHA',
  ]);
});

test('quoted pinned references retain their identity and existing local exemptions', () => {
  const sha = '0123456789012345678901234567890123456789';
  assert.deepEqual(findUnpinnedActions(`
- uses: "owner/action@${sha}" # pinned
- uses: 'owner/action@${sha}'
- uses: "./.github/actions/local"
- uses: 'docker://synthetic-image'
`), []);
  assert.deepEqual(findUnpinnedActions('- uses: "owner/action@v4" # tag\n'), [
    '<workflow>: owner/action@v4 is not pinned to a 40-character commit SHA',
  ]);
});

test('nested composite actions cannot escape recursive pin discovery', t => {
  const root = mkdtempSync(path.join(tmpdir(), 'lythaus-action-pins-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, '.github/workflows'), { recursive: true });
  mkdirSync(path.join(root, '.github/actions/family/nested'), { recursive: true });
  writeFileSync(path.join(root, '.github/actions/family/nested/action.yml'), 'runs:\n  using: composite\n  steps:\n    - uses: owner/nested@v4 # tag\n');
  assert.deepEqual(collectWorkflowActionPinFailures(root), [
    '.github/actions/family/nested/action.yml: owner/nested@v4 is not pinned to a 40-character commit SHA',
  ]);
});

test('symlinked action metadata retains the previous pin check', t => {
  const root = mkdtempSync(path.join(tmpdir(), 'lythaus-action-pins-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, '.github/workflows'), { recursive: true });
  const directory = path.join(root, '.github/actions/synthetic');
  mkdirSync(directory, { recursive: true });
  writeFileSync(path.join(directory, 'metadata.yml'), 'runs:\n  using: composite\n  steps:\n    - uses: owner/symlinked@v4\n');
  symlinkSync('metadata.yml', path.join(directory, 'action.yml'));
  assert.deepEqual(collectWorkflowActionPinFailures(root), [
    '.github/actions/synthetic/action.yml: owner/symlinked@v4 is not pinned to a 40-character commit SHA',
  ]);
});

test('literal run scripts are not action references', () => {
  assert.deepEqual(findUnpinnedActions('- run: |\n    uses: owner/example@v4\n'), []);
});

test('malformed YAML and non-string references fail closed', () => {
  for (const source of ['- uses: "unterminated\n', '- uses: [owner/action@v4]\n', '- uses: null\n', '- uses: owner/action@v4\n  uses: ./local\n']) {
    assert.ok(findUnpinnedActions(source).length > 0, source);
  }
});

test('YAML aliases and reusable workflow references retain pin validation', () => {
  assert.deepEqual(findUnpinnedActions('reference: &action owner/action@v4\njobs:\n  build:\n    uses: *action\n'), [
    '<workflow>: owner/action@v4 is not pinned to a 40-character commit SHA',
  ]);
  assert.deepEqual(findUnpinnedActions('reference: &action "owner/action@0123456789012345678901234567890123456789"\njobs:\n  build:\n    uses: *action\n'), []);
});

test('ordered-map conversion cannot hide mutable action references', () => {
  const source = 'name: Synthetic\ndescription: Test\nruns:\n  using: composite\n  steps: !!omap\n    - uses: owner/action@v4\n';
  const parsed = parseDocument(source);
  assert.equal(parsed.errors.length, 0);
  assert.ok(parsed.toJS().runs.steps instanceof Map, 'The locked parser converts this collection before ordinary object inspection');
  assert.ok(findUnpinnedActions(source).length > 0, 'Non-core collections must fail closed before conversion');
});

test('non-core tags are rejected without assuming GitHub runner acceptance', () => {
  for (const source of [
    'runs:\n  steps: !!pairs\n    - uses: owner/action@v4\n',
    'runs:\n  steps: !synthetic\n    - uses: owner/action@v4\n',
    'metadata: !!set\n  ? uses\n',
    'runs:\n  steps:\n    - !!binary uses: owner/action@v4\n',
  ]) {
    assert.ok(findUnpinnedActions(source).some(failure => /unsupported YAML tag/i.test(failure)), source);
  }
});

test('normal YAML core tags preserve pinned, local and aliased references', () => {
  const source = 'reference: &action !!str "owner/action@0123456789012345678901234567890123456789"\nruns: !!map\n  using: composite\n  steps: !!seq\n    - !!map\n      uses: *action\n    - uses: !!str ./local\n';
  assert.deepEqual(findUnpinnedActions(source), []);
});
