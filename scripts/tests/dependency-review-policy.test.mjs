import assert from 'node:assert/strict';
import test from 'node:test';
import { dependencyGraphChanged, dependencyGraphMetadata, shouldRunLocalAudit } from '../ci/dependency-review-policy.mjs';
import { comparison, apiFailure, resolvedDependencies, missingCoverage, isLockedWorkspace, isResolvedManifest } from '../ci/dependency-review-native.mjs';
import fs from 'node:fs';

test('a shared npm lock binds the workspace declaration, installed link and dependency metadata', () => {
  const directory = 'packages/fixture';
  const manifest = { name: '@example/fixture', version: '1.0.0', dependencies: { library: '^2.0.0' } };
  const root = { workspaces: [directory] };
  const lock = { lockfileVersion: 3, packages: {
    '': { workspaces: [directory] }, [directory]: structuredClone(manifest),
    'node_modules/@example/fixture': { link: true, resolved: directory },
  } };
  assert.equal(isLockedWorkspace(directory, manifest, root, lock), true);
  assert.equal(isLockedWorkspace(directory, manifest, { workspaces: [] }, lock), false);
  for (const change of [
    next => { next.lockfileVersion = 1; },
    next => { next.packages[''].workspaces = []; },
    next => { next.packages[directory].dependencies.library = '1.0.0'; },
    next => { next.packages[directory].devDependencies = { unrelated: '1' }; },
    next => { next.packages[directory].name = '@example/other'; },
    next => { delete next.packages[directory]; },
    next => { next.packages['node_modules/@example/fixture'].resolved = 'packages/other'; },
    next => { next.packages['node_modules/@example/fixture'].link = false; },
  ]) {
    const changed = structuredClone(lock);
    change(changed);
    assert.equal(isLockedWorkspace(directory, manifest, root, changed), false);
  }
});

test('native comparison requires distinct exact commits and classifies actual API errors', () => {
  assert.deepEqual(comparison('a'.repeat(40), 'b'.repeat(40)), { baseSha: 'a'.repeat(40), reviewedHeadSha: 'b'.repeat(40) });
  for (const pair of [['main', 'HEAD'], ['a'.repeat(40), 'a'.repeat(40)], ['0'.repeat(40), 'b'.repeat(40)]]) assert.throws(() => comparison(...pair));
  assert.equal(apiFailure(503), 'TRANSIENT_API_FAILURE');
  assert.equal(apiFailure(403, 'Resource not accessible by integration'), 'TOKEN_PERMISSION_DENIED');
  assert.equal(apiFailure(403, 'Dependency graph is not enabled'), 'CONFIGURATION_DISABLED');
  assert.equal(apiFailure(403), 'API_FAILURE_UNCLASSIFIED');
  assert.equal(apiFailure(404), 'REF_OR_REPOSITORY_NOT_ACCESSIBLE');
});

test('each Python lock needs its own review, even for the same wheel', () => {
  const paths = [
    'apps/lythaus-authenticity-runtime/container/requirements.txt',
    'scripts/authenticity/evaluation-client-requirements.txt',
  ];
  const expected = paths.map(manifest => {
    assert.equal(isResolvedManifest(manifest), true);
    const pins = resolvedDependencies(manifest, fs.readFileSync(manifest, 'utf8'));
    const wheel = pins.find(dep => dep.name === 'pillow');
    assert.ok(wheel);
    return { ...wheel, manifest };
  });
  const added = expected.map(dep => ({ ...dep, change_type: 'added' }));
  assert.deepEqual(missingCoverage(expected, added), []);
  assert.deepEqual(missingCoverage(expected, added.slice(0, 1)), [expected[1]]);
  assert.equal(isResolvedManifest('scripts/ci/new-core-seal-requirements.txt'), true);
  assert.equal(isResolvedManifest('docs/requirements.txt.md'), false);
});

test('coverage includes direct and transitive Dart, runtime Node and every pinned Python wheel', () => {
  const dart = resolvedDependencies('pubspec.lock', fs.readFileSync('pubspec.lock', 'utf8'));
  assert.equal(dart.find(value => value.name === 'file_selector').relationship, 'direct');
  assert.equal(dart.find(value => value.name === 'file_selector_web').relationship, 'transitive');
  const python = resolvedDependencies('requirements.txt', fs.readFileSync('apps/lythaus-authenticity-runtime/container/requirements.txt', 'utf8'));
  assert.equal(python.length, 19);
  assert.equal(python.find(value => value.name === 'torch').version, '2.14.0+cpu');
  assert.equal(resolvedDependencies('package-lock.json', fs.readFileSync('apps/lythaus-authenticity-runtime/package-lock.json', 'utf8')).length, 2);
  const expected = dart.filter(value => value.name.startsWith('file_selector')).map(value => ({ ...value, manifest: 'pubspec.lock' }));
  const native = expected.map(value => ({ ...value, ecosystem: 'PUB', change_type: 'added' }));
  assert.deepEqual(missingCoverage(expected, native), []);
  assert.equal(missingCoverage(expected, native.slice(1)).length, 1);
  assert.equal(missingCoverage(expected, native.map(value => ({ ...value, manifest: 'pubspec.yaml' }))).length, 8);
  assert.throws(() => resolvedDependencies('requirements.txt', 'torch>=2'));
});

test('the two Jest aliases retain their exact lock evidence and require native coverage by installation name', () => {
  const file = 'package-lock.json';
  const lock = { lockfileVersion: 3, packages: {
    'node_modules/pretty-format': { version: '30.5.1', dependencies: {
      '@jest/react-is-18': 'npm:react-is@^18.3.1', '@jest/react-is-19': 'npm:react-is@^19.2.5',
    } },
  } };
  for (const version of ['18.3.1', '19.3.1']) {
    lock.packages[`node_modules/@jest/react-is-${version.split('.')[0]}`] = {
      name: 'react-is', version, integrity: `fixture-${version}`, license: 'MIT', dev: true,
      resolved: `https://registry.npmjs.org/react-is/-/react-is-${version}.tgz`,
    };
  }
  const expected = resolvedDependencies(file, JSON.stringify(lock)).filter(row => row.aliasEvidence)
    .map(row => ({ ...row, manifest: file }));
  assert.deepEqual(expected.map(row => [row.name, row.version]), [['@jest/react-is-18', '18.3.1'], ['@jest/react-is-19', '19.3.1']]);
  for (const row of expected) {
    const entry = lock.packages[row.aliasEvidence.path];
    assert.equal(row.aliasEvidence.canonicalName, 'react-is');
    assert.equal(row.aliasEvidence.integrity, entry.integrity);
    assert.equal(row.aliasEvidence.resolved, entry.resolved);
    assert.equal(row.aliasEvidence.specifier, lock.packages['node_modules/pretty-format'].dependencies[row.name]);
  }
  const native = expected.map(row => ({ ...row, change_type: 'added' }));
  assert.deepEqual(missingCoverage(expected, native), []);
  for (const override of [{ name: 'react-is' }, { version: 'different' }, { manifest: 'other/package-lock.json' }]) {
    assert.equal(missingCoverage(expected, native.map(row => ({ ...row, ...override }))).length, 2);
  }
  const other = { packages: { 'node_modules/@other/react-is': { name: 'react-is', version: '19.3.1' } } };
  assert.equal(resolvedDependencies(file, JSON.stringify(other))[0].name, 'react-is');
  assert.equal(resolvedDependencies('other/package-lock.json', JSON.stringify(lock)).some(row => row.aliasEvidence), false);
});

test('dependency review ignores package scripts and normalizes dependency ordering', () => {
  const before = { scripts: { test: 'node --test' }, dependencies: { astro: '7.1.6', zod: '4.0.0' } };
  const after = { scripts: { test: 'node --test tests/*.mjs' }, dependencies: { zod: '4.0.0', astro: '7.1.6' } };
  assert.equal(dependencyGraphChanged(before, after), false);
  assert.deepEqual(dependencyGraphMetadata(after).dependencies, { astro: '7.1.6', zod: '4.0.0' });
});

test('native coverage matches linked local identities while still requiring local and registry entries', () => {
  const expected = resolvedDependencies('package-lock.json', JSON.stringify({ packages: {
    '': { name: 'synthetic-root', version: '1.0.0' },
    'node_modules/fast-glob': { resolved: 'tools/openapi/spectral-glob', link: true },
    'tools/openapi/spectral-glob': { name: 'fast-glob', version: '1.0.0', dev: true },
    'node_modules/glob': { version: '13.0.6', resolved: 'https://registry.npmjs.org/glob/-/glob-13.0.6.tgz' },
  } })).map(value => ({ ...value, manifest: 'package-lock.json' }));
  assert.deepEqual(expected.map(value => [value.name, value.version]), [['tools/openapi/spectral-glob', '1.0.0'], ['glob', '13.0.6']]);
  const native = expected.map(value => ({ ...value, change_type: 'added' }));
  assert.deepEqual(missingCoverage(expected, native), []);
  assert.equal(missingCoverage(expected, native.slice(1)).length, 1, 'The local source must still have native coverage');
  assert.equal(missingCoverage(expected, native.slice(0, 1)).length, 1, 'Registry dependencies must still have native coverage');
  assert.equal(missingCoverage(expected, native.map(value => ({ ...value, name: 'unrelated' }))).length, 2);
});

test('dependency review requires a lockfile for resolved dependency metadata changes', () => {
  const before = { dependencies: { astro: '7.1.6' }, overrides: { nanoid: '3.3.18' } };
  const after = { dependencies: { astro: '7.2.0' }, overrides: { nanoid: '3.3.18' } };
  assert.equal(dependencyGraphChanged(before, after), true);
});

test('marketing linked policy requires native coverage alongside every registry entry', () => {
  const lock = fs.readFileSync('apps/marketing-site/package-lock.json', 'utf8');
  const expected = resolvedDependencies('apps/marketing-site/package-lock.json', lock).map(value => ({ ...value, manifest: 'apps/marketing-site/package-lock.json' }));
  const local = expected.find(value => value.name === '../../tools/marketing/astro-cache-policy');
  assert.equal(local.version, '1.0.0');
  assert.equal(expected.some(value => value.name === 'http-cache-semantics'), false);
  const native = expected.map(value => ({ ...value, change_type: 'added' }));
  assert.deepEqual(missingCoverage(expected, native), []);
  assert.equal(missingCoverage(expected, native.filter(value => value.name !== local.name)).length, 1);
  assert.equal(missingCoverage(expected, native.filter(value => value.name === local.name)).length, expected.length - 1);
});

test('local dependency review skips duplicate audits when the dependency graph is unchanged', () => {
  assert.equal(shouldRunLocalAudit({ changedNpmDependencyManifests: [], changedNpmLocks: [] }), false);
  assert.equal(shouldRunLocalAudit({ changedNpmDependencyManifests: ['package.json'], changedNpmLocks: [] }), true);
  assert.equal(shouldRunLocalAudit({ changedNpmDependencyManifests: [], changedNpmLocks: ['package-lock.json'] }), true);
});
