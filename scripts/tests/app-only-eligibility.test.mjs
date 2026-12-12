import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  REVIEWED_APP_INPUTS,
  REUSED_WORKER_NAMES,
  assertReviewedEntries,
  assertReviewedAppSource,
  assertReviewedPublicContract,
  assertOnlyReviewedContractExtension,
  normalizeAppPagesSnapshot,
  assertAppPagesBaselineUnchanged,
  assertAppPagesCandidateBound,
  assertCapturedWorkersUnchanged,
  assertServingWorkersUnchanged,
  normalizeServingWorkers,
} from '../release/app-only-eligibility.mjs';

const source = 'a'.repeat(40);
const created = '2026-10-29T10:00:00.000Z';
const ids = [
  '11111111-1111-4111-8111-111111111111',
  '22222222-2222-4222-8222-222222222222',
  '33333333-3333-4333-8333-333333333333',
  '44444444-4444-4444-8444-444444444444',
];
const extraId = '55555555-5555-4555-8555-555555555555';

function observations() {
  return Object.fromEntries(Object.entries(REUSED_WORKER_NAMES).map(([component, workerName], index) => [component, {
    workerName,
    deployment: { versions: [{ version_id: ids[index], percentage: 100 }] },
    versions: [{ id: ids[index], annotations: { 'workers/tag': source }, created_on: created }],
  }]));
}

test('reviewed input inventory accepts exact blob, tree, and mode identities', () => {
  assert.doesNotThrow(() => assertReviewedEntries(structuredClone(REVIEWED_APP_INPUTS)));
  assert.ok(Object.isFrozen(REVIEWED_APP_INPUTS.lib));
});

test('full-stack recovery and focus changes stay outside the reviewed app-only input trees', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'lythaus-app-only-pins-'));
  const env = { ...process.env, GIT_INDEX_FILE: path.join(directory, 'index') };
  const git = (...args) => execFileSync('git', args, { env, encoding: 'utf8' }).trim();
  try {
    const fullStackChanges = [
      ['lib/design_system/components/lyth_icon_button.dart', '56b7eebd7803088353ff15d97ac14a4b1a5aa060', '0c840fbc2f0105646f33daffc39ce2349b958aff'],
      ['lib/design_system/theme/lyth_theme.dart', 'b6038404dd2aa3c22492b8aa940fbb65157a1a6f', '828d8e209fbdd2ace0920da1027e138b6b8cc05a'],
      ['test/design_system/lyth_icon_slider_test.dart', 'a2ef3e66488dce3df6886d31bb9b55003255f4b2', 'e6f342bb9c44de7fe360df4c2890a02d0d046dfe'],
      ['lib/features/feed/application/post_creation_providers.dart', '42c91ee945f22eaacc9f6ac8b0811390633e0bd8', 'bc4ca4f07f315d199f6b725634f1fa00781b60ee'],
      ['test/browser/content_journey_entry.dart', 'ac4f400763ad776850cee2d1ef68c399faae00af', '223edde463effac69e168a44f1282e6465801f24'],
      ['test/features/feed/presentation/content_submission_gate_test.dart', 'fdfe32f9b0c1f55605802ca16e5cd8755fe8b2c9', '10fca5ea6660990544044c3a1d290b98bc3ccddc'],
      ['scripts/tests/flutter-auth.browser.mjs', '465a16a277b069612dce18529ace9d897aa22828', '57493139d5d9f247b69c271f1ff3975a8561f87f'],
      ['scripts/tests/flutter-auth.browser.mjs', 'acb42105796a23b568fe5918136fd343e6adda82', '465a16a277b069612dce18529ace9d897aa22828'],
    ];
    const recoveryTrees = [
      ['lib/features/authenticity', '580709ab135b740dee9a1da5821d5d36565f6539', 'ce1e7efdf2635a918381321b714562946acf1aa1'],
      ['test/features/authenticity', '29be37bfeb066ae980d8e8a21fb8a2b22c4f1fb5', '0febc72aad98c705a7f7c6bdf19b399c59390cf8'],
      ['lib/generated/api_client', 'ccf1e6ce41200e2dc9c4552311efb7adb1d48281', 'bf54845f304d4f84ea589fb5df9185363a15a203'],
    ];
    git('read-tree', 'HEAD');
    git('add', '--', 'lib/core/config/web_release_reload_gate.dart',
      'test/core/config/web_release_reload_gate_test.dart',
      ...fullStackChanges.map(([file]) => file), ...recoveryTrees.map(([dir]) => dir));
    const candidateTree = git('write-tree');
    for (const name of ['lib', 'test', 'scripts/tests/flutter-auth.browser.mjs']) {
      const entries = structuredClone(REVIEWED_APP_INPUTS);
      entries[name][2] = git('rev-parse', `${candidateTree}:${name}`);
      assert.throws(() => assertReviewedEntries(entries), /reviewed app input/, name);
    }
    // Restore only the exact prior identities in the temporary index.
    for (const [dir, prior, candidate] of recoveryTrees) {
      assert.equal(git('rev-parse', `${candidateTree}:${dir}`), candidate, dir);
      git('rm', '--cached', '-r', '-q', '--', dir);
      git('read-tree', `--prefix=${dir}/`, prior);
    }
    // A fresh squash checkout may lack their contents, but a Git tree records hashes.
    for (const [file, prior, current] of fullStackChanges) {
      assert.equal(git('ls-files', '--stage', '--', file), `100644 ${current} 0\t${file}`);
      git('update-index', '--cacheinfo', `100644,${prior},${file}`);
    }
    const tree = git('write-tree', '--missing-ok');
    const entries = git('ls-tree', tree, '--', 'lib', 'test', 'scripts/tests/flutter-auth.browser.mjs');
    for (const line of entries.split('\n')) {
      const match = /^(\d+) (\w+) ([a-f0-9]{40})\t(.+)$/.exec(line);
      assert.ok(match, 'valid staged-tree record');
      assert.deepEqual([match[1], match[2], match[3]], REVIEWED_APP_INPUTS[match[4]], match[4]);
    }
    assert.equal(entries.split('\n').length, 3);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('the archived app-only lock changes only follow-redirects and the full-stack tooling lock stays ineligible', () => {
  const baseSha = 'fee93bdb60e782507d8f27b6811b536d4fe14422';
  const baseLock = JSON.parse(execFileSync('git', ['show', `${baseSha}:package-lock.json`], { encoding: 'utf8' }));
  const archivedLock = execFileSync('git', ['show', '68a1828881f32f98b3a11cefc327bdebfed66a4f:package-lock.json'], { encoding: 'utf8' });
  const expectedLock = structuredClone(baseLock);
  const path = 'node_modules/follow-redirects';
  const entry = expectedLock.packages[path];
  assert.equal(entry.version, '1.16.1');
  assert.equal(entry.resolved, 'https://registry.npmjs.org/follow-redirects/-/follow-redirects-1.16.1.tgz');
  assert.equal(entry.integrity, 'sha512-FNvFGzoMLWmE6Yj9spb/zjd7yiNCHiAW9/Tg9CXrQ8wuu32HtlJOwWO11OJafl5FfY3DxTdQ0vj42zU1kvv5jg==');
  Object.assign(entry, {
    version: '1.16.2',
    resolved: 'https://registry.npmjs.org/follow-redirects/-/follow-redirects-1.16.2.tgz',
    integrity: 'sha512-/kVP2U8z596Ia0gwFrwyIeo74ta5aVmSeU1FfAUMAmcEP5EP7zydmag3SLiN64NaRKef3lxsq7i/g7ltJQDGow==',
  });

  assert.deepEqual(JSON.parse(archivedLock), expectedLock);
  const archivedBlob = execFileSync('git', ['hash-object', '--stdin'], { input: archivedLock, encoding: 'utf8' }).trim();
  assert.equal(archivedBlob, REVIEWED_APP_INPUTS['package-lock.json'][2]);

  const current = readFileSync('package-lock.json', 'utf8');
  assert.deepEqual(JSON.parse(current).packages[path], entry);
  const currentBlob = execFileSync('git', ['hash-object', '--stdin'], { input: current, encoding: 'utf8' }).trim();
  assert.equal(currentBlob, '314a73960f251020a67bafc1c8f9a88f9b59f959', 'exact reviewed full-stack lock');
  const entries = structuredClone(REVIEWED_APP_INPUTS);
  entries['package-lock.json'][2] = currentBlob;
  assert.throws(() => assertReviewedEntries(entries), /reviewed app input changed: package-lock\.json/);
});

test('the full-stack ws fix preserves both prior locks apart from the audited development package', () => {
  for (const [file, originalBlob] of [
    ['package-lock.json','852d8badcd897a62d84f13c1aa96f6f25c3e016b'],
    ['apps/control-panel/package-lock.json','d9f956ff81009c92bfa0309236aefa58a9f41b39'],
  ]) {
    const expected = JSON.parse(execFileSync('git', ['cat-file','blob',originalBlob], {encoding:'utf8'}));
    const ws = expected.packages['node_modules/ws'];
    assert.equal(ws.dev, true);
    assert.equal(ws.version, '8.21.0');
    Object.assign(ws, {
      version: '8.23.0',
      resolved: 'https://registry.npmjs.org/ws/-/ws-8.23.0.tgz',
      integrity: 'sha512-wCkmX8QMOrKjgO8HW2WyDbTSGeqkocxgDzS9iR79rEAexty6/2qzilx3Ag8Tqf9ykop3irLKle0MtVn5qjVnoQ==',
    });
    assert.deepEqual(JSON.parse(readFileSync(file,'utf8')),expected,file);
  }
  const manifest = JSON.parse(readFileSync('package.json','utf8'));
  assert.deepEqual(manifest.overrides.miniflare, {undici:'7.30.1', ws:'8.23.0'});
  assert.equal(manifest.overrides.ws, undefined);
});

test('the full-stack CI workflow preserves the browser regression and remains outside app-only qualification', () => {
  const predecessor = execFileSync('git', ['show', '68a1828881f32f98b3a11cefc327bdebfed66a4f:.github/workflows/ci.yml'], { encoding: 'utf8' });
  const current = readFileSync('.github/workflows/ci.yml', 'utf8').replaceAll('\r\n', '\n');
  const addition = '      - name: Verify app-only browser acceptance against a synthetic API\n'
    + '        env:\n          APP_ONLY_AUTH_SYNTHETIC_ARTIFACT: ${{ github.workspace }}/build/web\n'
    + '        run: node --test --test-timeout=120000 scripts/tests/app-only-auth.browser.mjs\n';
  const nextStep = '      - name: Build live reload gate Flutter fixture\n';
  const blobHash = input => execFileSync('git', ['hash-object', '--stdin'], { input, encoding: 'utf8' }).trim();
  assert.ok(current.includes(addition + nextStep));
  const cutoverPolicyStep = '      - name: Test the one-cutover policy and its evidence reader\n'
    + '        run: node --test scripts/tests/one-cutover-recovery*.test.mjs\n';
  const extensionsStep = '      - run: npm run validate:planetscale-extensions\n';
  assert.equal(current.split(cutoverPolicyStep).length - 1, 1);
  assert.ok(current.includes(cutoverPolicyStep + extensionsStep));
  const connectorWorkflow = current.replace(cutoverPolicyStep, '');
  const cutoverStep = '      - run: node --test scripts/tests/production-database-cutover.test.mjs\n';
  const diagnosticTest = '          scripts/tests/new-core-admin-diagnostic-target.test.mjs\n';
  assert.equal(blobHash(connectorWorkflow), '1451dc37252200f7afb2148150a444c8976d0c42', 'exact reviewed connector workflow');
  const erasure = '      - name: Verify new-core service workflows against the recorded grants on disposable PG17\n'
    + '        run: node scripts/ci/run-new-core-erasure-pg17.mjs\n';
  const ownerStep = '      - name: Prepare a disposable non-bootstrap postgres owner for managed-role tests\n';
  assert.equal(current.split(erasure).length - 1, 1);
  assert.ok(current.includes(erasure + ownerStep));
  const cutoverWorkflow = connectorWorkflow.replace(erasure, '');
  assert.equal(blobHash(cutoverWorkflow), 'c97a13ef94f42f54a7d9ef9a10d5dfa8a688c2e7', 'exact prior full-stack workflow');
  const fixtureStart = cutoverWorkflow.indexOf('      - name: Verify managed production role qualification on a disposable PostgreSQL 17 primary\n');
  const fixtureEnd = cutoverWorkflow.indexOf(ownerStep);
  assert.ok(fixtureStart >= 0 && fixtureEnd > fixtureStart);
  const managedFixture = cutoverWorkflow.slice(fixtureStart, fixtureEnd);
  assert.equal(blobHash(managedFixture), 'd4cb6a1733e0669dcaec3086b88b1dfc4464859f', 'exact disposable PG17 step');
  assert.ok(managedFixture.includes('run_fixture postgres scripts/tests/new-core-managed-role-inventory.pg17.mjs\n'));
  assert.ok(managedFixture.includes('run_fixture fixture_root scripts/tests/new-core-production-service-memberships.pg17.mjs\n'));
  const previousCutoverWorkflow = cutoverWorkflow.replace(managedFixture, '')
    .replace(' scripts/tests/new-core-managed-production-roles.test.mjs\n', '\n');
  assert.equal(blobHash(previousCutoverWorkflow), 'c67393d574dffc9d9801f81b302258646d6c7757', 'exact prior cutover workflow');
  const protectedMain = previousCutoverWorkflow.replace(cutoverStep, '').replace(diagnosticTest, '');
  assert.equal(blobHash(protectedMain), '156a34a9e57b959254bfb9fd7d73b271cdc882d2', 'exact protected-main workflow');
  assert.equal(protectedMain.split(extensionsStep).length - 1, 1);
  assert.equal(blobHash(protectedMain.replace(extensionsStep, cutoverPolicyStep + extensionsStep)),
    'ead23e8b8c584c4afd51d0559dcf52a57cc34acc', 'exact reviewed recovery workflow');
  // Reverse the 12 reviewed artifact-action upgrades and the synthetic step to
  // recover the exact archived QA workflow, including all step positions.
  const currentAction = 'uses: actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9';
  const priorAction = 'uses: actions/upload-artifact@b7c566a772e6b6bfb58ed0dc250532a479d7789f';
  assert.equal(current.split(currentAction).length - 1, 12);
  const auditedRehearsal = '      - name: Rebuild the exact historical Admin module with audited dependencies\n'
    + '        run: bash scripts/tests/build-isolated-enrollment-rehearsal.sh\n';
  const priorRehearsal = '      - name: Verify the exact full Admin module for isolated staging\n'
    + '        run: bash scripts/ci/build-isolated-enrollment-module.sh\n';
  assert.equal(current.split(auditedRehearsal).length - 1, 1);
  const archivedQa = protectedMain.replace(auditedRehearsal, priorRehearsal)
    .replaceAll(currentAction, priorAction).replace(addition, '');
  assert.equal(blobHash(archivedQa), '2b9440cc882d47c2e9fe14b8f549742c251840a7');
  assert.equal(blobHash(predecessor.replace(nextStep, addition + nextStep)), REVIEWED_APP_INPUTS['.github/workflows/ci.yml'][2]);
  const entries = structuredClone(REVIEWED_APP_INPUTS);
  entries['.github/workflows/ci.yml'][2] = blobHash(current);
  assert.throws(() => assertReviewedEntries(entries), /reviewed app input/);
  for (const file of ['scripts/ci/app-only-auth-browser.mjs', 'scripts/release/app-only-auth-network-policy.mjs', 'scripts/tests/app-only-auth.browser.mjs']) {
    const blob = execFileSync('git', ['hash-object', file], { encoding: 'utf8' }).trim();
    assert.equal(blob, REVIEWED_APP_INPUTS[file][2], file);
  }
});

test('missing, additional, changed, or symlinked app inputs fail closed', () => {
  for (const mutate of [
    entries => delete entries.lib,
    entries => { entries.unreviewed = ['100644', 'blob', 'a'.repeat(40)]; },
    entries => { entries.lib[2] = 'b'.repeat(40); },
    entries => { entries['pubspec.yaml'][0] = '120000'; },
    entries => { entries.web[1] = 'blob'; },
    entries => { entries['.github/workflows/ci.yml'][2] = 'c'.repeat(40); },
    entries => { entries['scripts/tests/flutter-auth.browser.mjs'][2] = 'd'.repeat(40); },
    entries => { entries['scripts/ci/app-only-auth-browser.mjs'][2] = 'f'.repeat(40); },
    entries => { entries.test[2] = 'e'.repeat(40); },
  ]) {
    const entries = structuredClone(REVIEWED_APP_INPUTS);
    mutate(entries);
    assert.throws(() => assertReviewedEntries(entries), /reviewed app input/);
  }
});

test('git inspection rejects invalid candidate or Public source identifiers', () => {
  assert.throws(() => assertReviewedAppSource('.', 'main'), /full commit SHA/);
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  assert.throws(() => assertReviewedPublicContract('.', head, 'HEAD'), /full commit SHA/);
  assert.throws(() => assertReviewedPublicContract('.', 'a'.repeat(40), 'b'.repeat(40)), /not an available commit/);
  const tree = execFileSync('git', ['rev-parse', 'HEAD^{tree}'], { encoding: 'utf8' }).trim();
  assert.throws(() => assertReviewedAppSource('.', tree), /not an available commit/);
});

function contracts() {
  const live = { openapi: '3.0.3', paths: { '/posts': { get: { responses: { 200: { description: 'OK' } } } } },
    components: { schemas: { Post: { type: 'object' } }, parameters: {}, responses: {}, securitySchemes: {} } };
  const candidate = structuredClone(live);
  for (const target of ['comment', 'post']) {
    for (const suffix of ['', '/emotion', '/quality']) candidate.paths[`/feedback/${target}/{targetId}${suffix}`] = {};
  }
  for (const name of ['ContributionEmotion', 'ContributionFeedbackChange', 'ContributionFeedbackError', 'ContributionFeedbackSummary',
    'ContributionFeedbackTarget', 'ContributionQuality', 'EmotionFeedbackRequest', 'QualityFeedbackRequest']) candidate.components.schemas[name] = {};
  for (const name of ['feedbackIdempotencyKey', 'targetId']) candidate.components.parameters[name] = {};
  for (const name of ['FeedbackError', 'FeedbackIdempotencyConflict']) candidate.components.responses[name] = {};
  return { live, candidate };
}

test('contract comparison allows only the reviewed dormant feedback extension', () => {
  const { live, candidate } = contracts();
  assert.doesNotThrow(() => assertOnlyReviewedContractExtension(live, candidate));
});

test('contract comparison rejects removals, changed existing behavior, and unexpected additions', () => {
  for (const mutate of [
    value => { delete value.paths['/posts']; },
    value => { value.paths['/posts'].get.responses[200].description = 'Changed'; },
    value => { value.paths['/unreviewed'] = {}; },
    value => { delete value.paths['/feedback/post/{targetId}']; },
    value => { value.components.schemas.Post.type = 'string'; },
    value => { value.components.schemas.Unreviewed = {}; },
    value => { delete value.components.responses.FeedbackError; },
    value => { value.components.newCategory = {}; },
    value => { value.openapi = '3.1.0'; },
  ]) {
    const { live, candidate } = contracts(); mutate(candidate);
    assert.throws(() => assertOnlyReviewedContractExtension(live, candidate), /contract/);
  }
  const { live, candidate } = contracts();
  delete live.components.responses;
  delete candidate.components.responses;
  assert.throws(() => assertOnlyReviewedContractExtension(live, candidate), /component category missing/);
});

test('four single-version serving observations retain source and version provenance', () => {
  const workers = normalizeServingWorkers(observations());
  assert.deepEqual(Object.keys(workers).sort(), Object.keys(REUSED_WORKER_NAMES).sort());
  assert.deepEqual(workers.public, { workerName: REUSED_WORKER_NAMES.public, versionId: ids[0], sourceSha: source, createdAt: created, percentage: 100 });
  assert.deepEqual(assertServingWorkersUnchanged(observations(), observations()), workers);
});

test('zero-traffic staged versions do not disguise or change the serving version', () => {
  const before = observations(), after = observations();
  after.public.deployment.versions.push({ version_id: extraId, percentage: 0 });
  assert.deepEqual(assertServingWorkersUnchanged(before, after), normalizeServingWorkers(before));
  after.public.deployment.versions[1].percentage = 1;
  after.public.deployment.versions[0].percentage = 99;
  after.public.versions.push({ id: extraId, annotations: { 'workers/tag': source }, created_on: created });
  assert.throws(() => assertServingWorkersUnchanged(before, after), /exactly one 100% serving version/);
});

test('wrong Worker, missing Worker, and extra Worker cannot substitute for an observation', () => {
  for (const mutate of [
    value => { value.public.workerName = REUSED_WORKER_NAMES.admin; },
    value => { delete value.coordinator; },
    value => { value.other = {}; },
  ]) {
    const value = observations(); mutate(value);
    assert.throws(() => normalizeServingWorkers(value), /identity|inventory/);
  }
});

test('missing, duplicate, or conflicting exact-version metadata is rejected', () => {
  for (const mutate of [
    value => { value.public.versions = []; },
    value => { value.public.versions.push(structuredClone(value.public.versions[0])); },
    value => { delete value.public.versions[0].created_on; },
    value => { delete value.public.versions[0].annotations; },
    value => { value.public.deployment.versions[0].source_sha = 'b'.repeat(40); },
  ]) {
    const value = observations(); mutate(value);
    assert.throws(() => normalizeServingWorkers(value), /provenance|metadata/);
  }
});

test('source, timestamp, or version drift blocks the comparison', () => {
  for (const mutate of [
    value => { value.admin.versions[0].annotations['workers/tag'] = 'b'.repeat(40); },
    value => { value.jobs.versions[0].created_on = '2026-10-29T10:01:00.000Z'; },
    value => { value.coordinator.deployment.versions[0].version_id = extraId; value.coordinator.versions[0].id = extraId; },
  ]) {
    const before = observations(), after = observations(); mutate(after);
    assert.throws(() => assertServingWorkersUnchanged(before, after), /changed during app-only release/);
  }
});

test('captured provider snapshots must be well formed, ordered and unchanged', () => {
  const before = { schemaVersion: 1, startedAt: '2026-10-29T09:59:59.000Z', capturedAt: '2026-10-29T10:00:00.000Z', workers: normalizeServingWorkers(observations()) };
  const after = structuredClone(before);
  after.startedAt = '2026-10-29T10:00:59.000Z';
  after.capturedAt = '2026-10-29T10:01:00.000Z';
  assert.deepEqual(assertCapturedWorkersUnchanged(before, after), before.workers);
  for (const mutate of [
    value => { value.schemaVersion = 2; },
    value => { value.startedAt = '2026-10-29T09:59:00.000Z'; },
    value => { value.capturedAt = '2026-10-29T10:00:58.000Z'; },
    value => { value.workers.public.sourceSha = 'b'.repeat(40); },
    value => { value.workers.admin.extra = true; },
    value => { delete value.workers.jobs; },
  ]) {
    const changed = structuredClone(after); mutate(changed);
    assert.throws(() => assertCapturedWorkersUnchanged(before, changed), /invalid|order|changed|unexpected|inventory/);
  }
});

test('invalid version IDs or traffic fail even for staged entries', () => {
  for (const mutation of [
    { version_id: 'not-a-uuid', percentage: 0 },
    { version_id: extraId, percentage: -1 },
    { version_id: ids[0], percentage: 0 },
  ]) {
    const value = observations(); value.public.deployment.versions.push(mutation);
    assert.throws(() => normalizeServingWorkers(value), /invalid version|duplicate/);
  }
});

const projectId = '99999999-9999-4999-8999-999999999999';
function appPages(sha, deploymentId) {
  return { success: true, result: { id: projectId, name: 'lythaus-web', production_branch: 'main',
    canonical_deployment: { id: deploymentId, project_id: projectId, project_name: 'lythaus-web',
      environment: 'production', is_skipped: false, latest_stage: { name: 'deploy', status: 'success' }, url: `https://${deploymentId.slice(0, 8)}.lythaus-web.pages.dev`,
      deployment_trigger: { metadata: { branch: 'main', commit_dirty: false, commit_hash: sha } } } } };
}

test('app Pages rollback snapshot is bound to the exact production project and deployment', () => {
  const before = normalizeAppPagesSnapshot(appPages(source, ids[0]), 'main');
  const candidate = normalizeAppPagesSnapshot(appPages('b'.repeat(40), ids[1]), 'main');
  assert.doesNotThrow(() => assertAppPagesBaselineUnchanged(before, structuredClone(before)));
  assert.doesNotThrow(() => assertAppPagesCandidateBound(before, candidate, structuredClone(candidate), 'b'.repeat(40)));
  assert.throws(() => assertAppPagesBaselineUnchanged(before, candidate), /baseline changed/);
  assert.throws(() => assertAppPagesCandidateBound(before, candidate, before, 'b'.repeat(40)), /not the current bound deployment/);
  assert.throws(() => assertAppPagesCandidateBound(before, before, before, source), /not the current bound deployment/);
  assert.throws(() => assertAppPagesCandidateBound(before, { ...candidate, deploymentUrl: before.deploymentUrl },
    { ...candidate, deploymentUrl: before.deploymentUrl }, 'b'.repeat(40)), /not the current bound deployment/);
});

test('noncanonical, dirty, incomplete, or preview Pages deployments fail closed', () => {
  for (const mutate of [
    value => { value.result.name = 'another-app'; },
    value => { value.result.id = 'invalid'; },
    value => { value.result.production_branch = 'preview'; },
    value => { value.result.canonical_deployment.project_id = ids[3]; },
    value => { value.result.canonical_deployment.environment = 'preview'; },
    value => { value.result.canonical_deployment.latest_stage.status = 'active'; },
    value => { value.result.canonical_deployment.deployment_trigger.metadata.commit_dirty = true; },
    value => { value.result.canonical_deployment.deployment_trigger.metadata.commit_hash = 'main'; },
    value => { value.result.canonical_deployment.url = 'https://example.invalid'; },
  ]) {
    const value = appPages(source, ids[0]); mutate(value);
    assert.throws(() => normalizeAppPagesSnapshot(value, 'main'), /Pages deployment is unverified/);
  }
});

test('another Pages deployment with the same commit is not a rollback target', () => {
  const before = normalizeAppPagesSnapshot(appPages(source, ids[0]), 'main');
  const sameSha = normalizeAppPagesSnapshot(appPages(source, ids[2]), 'main');
  assert.throws(() => assertAppPagesBaselineUnchanged(before, sameSha), /baseline changed/);
  const candidate = normalizeAppPagesSnapshot(appPages('b'.repeat(40), ids[1]), 'main');
  const candidateSameSha = normalizeAppPagesSnapshot(appPages('b'.repeat(40), ids[2]), 'main');
  assert.throws(() => assertAppPagesCandidateBound(before, candidate, candidateSameSha, 'b'.repeat(40)), /not the current bound deployment/);
});
