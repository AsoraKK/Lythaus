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

test('Coverage, session safeguards and earlier full-stack changes stay outside the reviewed app-only input trees', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'lythaus-app-only-pins-'));
  const env = { ...process.env, GIT_INDEX_FILE: path.join(directory, 'index') };
  const git = (...args) => execFileSync('git', args, { env, encoding: 'utf8' }).trim();
  try {
    const fullStackChanges = [
      ['lib/core/network/dio_client.dart', '7615f338e66db950b5b6fc002cca5bdf54740ffc', '19f975e7c578b5f82a7229ed9cb8ef5da545800f'],
      ['lib/features/auth/presentation/auth_choice_screen.dart', '03477f3ed7ff69347e9f8ede39829c354dc2d76f', '982136d284448153fe6bc842f49e1250b82e9a16'],
      ['test/core/network/dio_client_test.dart', 'a45cdd7a1e7f66ee74bdbd1a1191e04115ad179b', 'f47f325ca6c7b219a1d24a5a4dc00ea50c1d441f'],
      ['lib/design_system/components/lyth_icon_button.dart', '56b7eebd7803088353ff15d97ac14a4b1a5aa060', '0c840fbc2f0105646f33daffc39ce2349b958aff'],
      ['lib/design_system/theme/lyth_theme.dart', 'b6038404dd2aa3c22492b8aa940fbb65157a1a6f', '828d8e209fbdd2ace0920da1027e138b6b8cc05a'],
      ['test/design_system/lyth_icon_slider_test.dart', 'a2ef3e66488dce3df6886d31bb9b55003255f4b2', 'e6f342bb9c44de7fe360df4c2890a02d0d046dfe'],
      ['lib/features/feed/application/post_creation_providers.dart', '42c91ee945f22eaacc9f6ac8b0811390633e0bd8', 'bc4ca4f07f315d199f6b725634f1fa00781b60ee'],
      ['test/browser/content_journey_entry.dart', 'ac4f400763ad776850cee2d1ef68c399faae00af', '223edde463effac69e168a44f1282e6465801f24'],
      ['test/features/feed/presentation/content_submission_gate_test.dart', 'fdfe32f9b0c1f55605802ca16e5cd8755fe8b2c9', '10fca5ea6660990544044c3a1d290b98bc3ccddc'],
      ['scripts/tests/flutter-auth.browser.mjs', '465a16a277b069612dce18529ace9d897aa22828', '57493139d5d9f247b69c271f1ff3975a8561f87f'],
      ['scripts/tests/flutter-auth.browser.mjs', 'acb42105796a23b568fe5918136fd343e6adda82', '465a16a277b069612dce18529ace9d897aa22828'],
    ];
    git('read-tree', 'HEAD');
    git('add', '--', 'lib/core/config/web_release_reload_gate.dart',
      'test/core/config/web_release_reload_gate_test.dart',
      ...fullStackChanges.map(([file]) => file));
    const candidateTree = git('write-tree');
    for (const name of ['lib', 'test', 'scripts/tests/flutter-auth.browser.mjs']) {
      const entries = structuredClone(REVIEWED_APP_INPUTS);
      entries[name][2] = git('rev-parse', `${candidateTree}:${name}`);
      assert.throws(() => assertReviewedEntries(entries), /reviewed app input/, name);
    }
    // The generated waitlist API reference changed with the Admin contract.
    // Reject the new tree above, then restore just that client in this private
    // index and verify the prior full-stack build is still rejected as well.
    assert.equal(git('rev-parse', `${candidateTree}:lib`), '6038c5fb5fc8163476bf15d1f22565db42784c40');
    git('restore', '--staged', '--source=23e7bcce3c24c0b0e8f19280793ec2e21f18d1d5', '--', 'lib/generated/api_client');
    const beforeWaitlist = git('write-tree');
    for (const [name, expected] of Object.entries({
      lib: '722cc6fcc6dd5059df332cc31ab4064f908bea8d',
      test: '3758640ceab6e81755e85811cbdca730d819b6fc',
    })) {
      assert.equal(git('rev-parse', `${beforeWaitlist}:${name}`), expected, name);
      const entries = structuredClone(REVIEWED_APP_INPUTS);
      entries[name][2] = expected;
      assert.throws(() => assertReviewedEntries(entries), /reviewed app input/, name);
    }
    // Keep the previous publishing build ineligible for app-only deployment.
    const publishing = '9e95c17a3e06d99e3b93a15b2dc420f8981da464';
    for (const [name, expected] of Object.entries({
      lib: '945046adefb28c143777b2c33d6b57c70e1b77c1',
      test: '502a02b023d178612118ed1ff0eee47477d647e7',
    })) {
      assert.equal(git('rev-parse', `${publishing}:${name}`), expected, name);
      const entries = structuredClone(REVIEWED_APP_INPUTS);
      entries[name][2] = expected;
      assert.throws(() => assertReviewedEntries(entries), /reviewed app input/);
    }
    // Registration and the API gate must ship together. Neither these trees
    // nor the previous reader is eligible for the historical app-only lane.
    const invitations = '17dd82e997d81c110d263c728352aff519562614';
    for (const [name, expected] of Object.entries({
      lib: '84c428701481d3e3c2a1b99c11b51868c00e60b1',
      test: 'b1c80b82a35752c1fa49a435b0c8b8b915add8b9',
    })) {
      assert.equal(git('rev-parse', `${invitations}:${name}`), expected, name);
      const entries = structuredClone(REVIEWED_APP_INPUTS);
      entries[name][2] = expected;
      assert.throws(() => assertReviewedEntries(entries), /reviewed app input/);
    }
    const previous = '92e5bad24c75a1db678ed9cf809fcc196d334081';
    for (const [name, expected] of Object.entries({
      lib: 'f82a7e49504d4ab42ace1cf8283eaa95c10db766',
      test: '9e4b9397288105f367ada3cc76a4c168b3cdc8bd',
    })) {
      assert.equal(git('rev-parse', `${previous}:${name}`), expected, name);
      const entries = structuredClone(REVIEWED_APP_INPUTS);
      entries[name][2] = expected;
      assert.throws(() => assertReviewedEntries(entries), /reviewed app input/);
    }
    git('restore', '--staged', '--source=0f6259992bd904eeff55d32ba90946b5d6a37e85', '--',
      'lib', 'test');
    const beforeReader = git('write-tree');
    const beforeAuthorship = '4d5302aa62bb380937d15d782a2c4b2ca54f815b';
    for (const [name, expected] of Object.entries({
      lib: 'b6d501220f6301e4733aed4a804329ca8ee7cd33',
      test: 'ad7c63d586a423940593b4cda58941d6cdb7cb71',
    })) assert.equal(git('rev-parse', `${beforeReader}:${name}`), expected, name);
    git('restore', '--staged', '--source=' + beforeAuthorship, '--', 'lib', 'test');
    const discoveryTree = git('write-tree');
    // Discovery and its generated API client belong to the full-stack release.
    // Verify both new trees before restoring their exact pre-Discovery versions
    // in this test's private index. The production allowlist remains unchanged.
    const beforeDiscovery = 'db3e6374217746056e72b71c7122bef3c6169ed3';
    for (const [name, expected] of Object.entries({
      lib: 'cf3e96677933b903e38f31ef042d7a9f6a574a89',
      test: '5c80367d399882ca690c8f5a2f7f37a7f611169b',
    })) assert.equal(git('rev-parse', `${discoveryTree}:${name}`), expected, name);
    git('restore', '--staged', '--source=' + beforeDiscovery, '--', 'lib', 'test');
    // Restore only the exact prior identities in the temporary index.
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
  // Pin the indexed blob even on Git checkouts that expand LF to CRLF. Verify
  // the working copy separately so neither staged nor local edits are hidden.
  const currentBlob = execFileSync('git', ['rev-parse', ':package-lock.json'], { encoding: 'utf8' }).trim();
  assert.equal(currentBlob, '7af53e3a7bc87a2dde2483e5ecde78582e41e0e3', 'exact reviewed full-stack lock');
  const checkout = execFileSync('git', ['cat-file', '--filters', ':package-lock.json'], { encoding: 'utf8' });
  assert.ok(current === checkout, 'working lock must match the exact Git checkout');
  const canonical = execFileSync('git', ['hash-object', '--stdin'], {
    input: current.replaceAll('\r\n', '\n'), encoding: 'utf8',
  }).trim();
  assert.equal(canonical, currentBlob, 'only Git checkout line endings may differ');
  const entries = structuredClone(REVIEWED_APP_INPUTS);
  entries['package-lock.json'][2] = currentBlob;
  assert.throws(() => assertReviewedEntries(entries), /reviewed app input changed: package-lock\.json/);
});

test('the full-stack security fixes preserve both locks apart from audited development packages', () => {
  for (const [file, originalBlob] of [
    ['package-lock.json','852d8badcd897a62d84f13c1aa96f6f25c3e016b'],
    ['apps/control-panel/package-lock.json','d9f956ff81009c92bfa0309236aefa58a9f41b39'],
  ]) {
    const expected = JSON.parse(execFileSync('git', ['cat-file','blob',originalBlob], {encoding:'utf8'}));
    const ws = expected.packages['node_modules/ws'];
    assert.equal(ws.dev, true);
    assert.equal(ws.version, '8.21.0');
    Object.assign(ws, {
      version: '8.23.4',
      resolved: 'https://registry.npmjs.org/ws/-/ws-8.23.4.tgz',
      integrity: 'sha512-fCvBW950sCPQdxt9hnxMvBNfEuoVX+yoX47AfFV1lrNkH2UVa51ek9M44MbNYqJ8yL6akB3JNdzSYGjeDv3DMw==',
    });
    if (file === 'apps/control-panel/package-lock.json') {
      const vite = expected.packages['node_modules/vite'];
      assert.equal(vite.dev, true);
      assert.equal(vite.version, '7.3.7');
      Object.assign(vite, {
        version: '7.3.8',
        resolved: 'https://registry.npmjs.org/vite/-/vite-7.3.8.tgz',
        integrity: 'sha512-3tTi78MAKhVk9h+YZVXMQ8POmneJuE97QUPAWtJghHzhH7BAyiqQOC2KZh1DWOsu/USB2cRXhznPByaabvYXfw==',
      });
      const parser = expected.packages['node_modules/parse5'];
      const entities = expected.packages['node_modules/entities'];
      assert.deepEqual([parser.dev, parser.version, entities.dev, entities.version], [true, '7.3.0', true, '6.0.1']);
      Object.assign(parser, {
        version: '8.1.1',
        resolved: 'https://registry.npmjs.org/parse5/-/parse5-8.1.1.tgz',
        integrity: 'sha512-EcR/6WDcU7b2N3vQSxKALCk9lXGtUMQxXio008OEMBE0kavu/7JLfBEeFPzi43nMqVDSbEn3QCK+BMCc9zO//w==',
        dependencies: {entities: '^9.0.0'},
      });
      Object.assign(entities, {
        version: '9.0.0',
        resolved: 'https://registry.npmjs.org/entities/-/entities-9.0.0.tgz',
        integrity: 'sha512-oJFNDJg3kTPwAD1cNn2+WmUq4wFoo09npc3Ydf1D7ED4smRiWrsKnaLxykrTWgyGEcusc87P5dxlAleol9kpkg==',
        engines: {node: '>=20.19.0'},
      });
    } else {
      for (const [key, version, integrity] of [
        ['node_modules/js-yaml', '4.3.3', 'sha512-Ba8qCsNXxvfnGJyExbqwstn5IFwq8XC2HkzWmJasttDy0B+wDPhZ6CfwcSpSUcgjChic8VBPQG0yumFhofT0rQ=='],
        ['node_modules/@istanbuljs/load-nyc-config/node_modules/js-yaml', '3.15.3', 'sha512-QsPdBRWuIiRWy9ig+QjZEKaDTc89F1q8fvfiT2ZKPEm0iZbIxsL3zeivFQY0qyGNIartbFz2UEm8RGgMU5mVBQ=='],
      ]) {
        const yaml = expected.packages[key];
        assert.equal(yaml.dev, true);
        Object.assign(yaml, { version, integrity, resolved: `https://registry.npmjs.org/js-yaml/-/js-yaml-${version}.tgz` });
      }
      const axios = expected.packages['node_modules/axios'];
      assert.deepEqual([axios.dev, axios.version], [true, '1.20.0']);
      Object.assign(axios, {
        version: '1.21.0',
        resolved: 'https://registry.npmjs.org/axios/-/axios-1.21.0.tgz',
        integrity: 'sha512-YCzXMB53Q9PZBsh7yN7wtapit4WepwcHS2fP8QhGsBxSz5YtgYobV7GGlWlAJi+RxfU77GQTQi2DSLUma42EYA==',
      });
    }
    assert.deepEqual(JSON.parse(readFileSync(file,'utf8')),expected,file);
  }
  const manifest = JSON.parse(readFileSync('package.json','utf8'));
  assert.deepEqual(manifest.overrides.miniflare, {undici:'7.30.1', ws:'8.23.4'});
  assert.equal(manifest.overrides['js-yaml'], '4.3.3');
  assert.equal(manifest.overrides['@istanbuljs/load-nyc-config']['js-yaml'], '3.15.3');
  assert.equal(manifest.overrides.ws, undefined);
});

test('the full-stack CI workflow preserves the browser regression and remains outside app-only qualification', () => {
  const predecessor = execFileSync('git', ['show', '68a1828881f32f98b3a11cefc327bdebfed66a4f:.github/workflows/ci.yml'], { encoding: 'utf8' });
  const current = readFileSync('.github/workflows/ci.yml', 'utf8');
  const addition = '      - name: Verify app-only browser acceptance against a synthetic API\n'
    + '        env:\n          APP_ONLY_AUTH_SYNTHETIC_ARTIFACT: ${{ github.workspace }}/build/web\n'
    + '        run: node --test --test-timeout=120000 scripts/tests/app-only-auth.browser.mjs\n';
  const nextStep = '      - name: Build live reload gate Flutter fixture\n';
  const blobHash = input => execFileSync('git', ['hash-object', '--stdin'], { input, encoding: 'utf8' }).trim();
  assert.ok(current.includes(addition + nextStep));
  const cutoverPolicyStep = '      - name: Test the one-cutover policy and its evidence reader\n'
    + '        run: node --test scripts/tests/one-cutover-recovery*.test.mjs\n';
  assert.equal(current.split(cutoverPolicyStep).length - 1, 1);
  assert.equal(blobHash(current), '1b16766c607308e0b895c2cd47773f1eae647459');
  const pinStart = current.indexOf('          GENERATOR_SHA256: ');
  const pinEnd = current.indexOf('      - run: npm run openapi:gen:dart\n', pinStart);
  assert.ok(pinStart > 0 && pinEnd > pinStart);
  assert.equal(blobHash(current.slice(pinStart, pinEnd)), 'e5c8784c9e31dce2ea77513e7b0e5226a8e4b8dd');
  const beforeGeneratorPin = current.slice(0, pinStart)
    + '        run: npx openapi-generator-cli version-manager set 7.7.0\n' + current.slice(pinEnd);
  assert.equal(blobHash(beforeGeneratorPin), '2dfdd53196daceadb29f5313fa55488c70cd199a');
  const start = beforeGeneratorPin.indexOf('      - name: Verify signup, recovery and logout against the local API and PostgreSQL 17\n');
  const end = beforeGeneratorPin.indexOf(addition);
  assert.ok(start > 0 && start < end);
  assert.equal(blobHash(beforeGeneratorPin.slice(start, end)), '06a7675bc2dd60a1a3a14a8acc404d0d3d6ee617');
  const beforeJourney = beforeGeneratorPin.slice(0, start) + beforeGeneratorPin.slice(end);
  assert.equal(blobHash(beforeJourney), 'ead23e8b8c584c4afd51d0559dcf52a57cc34acc');
  const protectedWorkflow = beforeJourney.replace(cutoverPolicyStep, '');
  assert.equal(blobHash(protectedWorkflow), '156a34a9e57b959254bfb9fd7d73b271cdc882d2');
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
  const archivedQa = protectedWorkflow.replace(auditedRehearsal, priorRehearsal)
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
