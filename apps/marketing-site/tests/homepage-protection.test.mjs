import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { isDeepStrictEqual } from 'node:util';

export const baselineSha = '8e3b3ebad2f846e61db2bfe819376723da7e9863';
const upstreamBaselineSha = '8c5ad6f311c6b14819edae5995eedce33c7465b6';
const upstreamProtectedPaths = [
  '.gitattributes',
  'package.json',
  'apps/lythaus-public-api/src/authenticity-alpha.ts',
  'apps/lythaus-public-api/src/authenticity-beta.ts',
  'apps/lythaus-public-api/src/index.ts',
  'apps/lythaus-public-api/src/worker-configuration.d.ts',
  'apps/lythaus-public-api/tests/authenticity-alpha-hardening.test.mjs',
  'apps/lythaus-public-api/wrangler.jsonc',
  'packages/cloudflare-env/src/index.ts',
  'packages/db/src/authenticity-alpha.ts',
  'packages/db/src/authenticity-beta.ts',
  'packages/db/src/budget.ts',
  'packages/db/src/index.ts',
  'packages/db/tests/authenticity-alpha-lifecycle.test.mjs',
  'scripts/ci/materialize-public-waitlist-deploy.mjs',
];
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const nativeJobsEmailWorkerdTest = 'apps/lythaus-jobs/tests/transactional-email-runtime.workerd.mjs';
const nativeModerationWorkerdTest = 'packages/authenticity/tests/openai-moderation.workerd.mjs';
const publicationPg17Script = 'node scripts/ci/run-publication-pg17.mjs';
const textReviewScript = 'node scripts/ci/run-text-review-tests.mjs';
const reputationPg17Script = 'node scripts/ci/run-reputation-managed-lock-cluster.mjs --synthetic-managed-cluster --execute-local-sql';
const allocatedJobsDiagnosticTests = 'apps/lythaus-jobs/tests/reputation-session-diagnostic.test.mjs apps/lythaus-jobs/tests/reputation-session-diagnostic.workerd.mjs';
const allocatedWaitlistInviteTests = 'apps/lythaus-public-api/tests/waitlist-invite-schema.test.mjs apps/lythaus-admin-api/tests/waitlist-runtime-policy.test.mjs apps/lythaus-admin-api/tests/auth-email-dispatch.test.mjs';
const allocatedJobsDiagnosticFiles = new Map([
  // PR #1044 head 75d22de8640ba0d1d687a873746820ee7c39ec10 passed 57/57 media CI checks and received independent review.
  // Proposed PR1063 text allocation; subject-lock support remains separately gated.
  // Exact comment hooks independently reviewed at 211f0e064b501ec6ed680c891ee36bd3e38d8a41.
  // PR #1127 adds independently reviewed, default-off feedback and privacy hooks.
  // Member text checks require the paired private safety RPC and publication audit.
  ['apps/lythaus-jobs/src/index.ts', '0337e856de948e7359fceae1cced24d2565f80b1'],
  // Authenticated invitations, checked publication and revision-bound appeals.
  ['apps/lythaus-public-api/src/index.ts', 'b11b3e8293138e572dff38cd328737273837b075'],
  ['apps/lythaus-jobs/src/reputation-session-diagnostic.ts', '058811914e95c404369a31d696c834b4d43d77f8'],
  ['apps/lythaus-public-api/src/jobs-reputation-session-bridge.ts', 'be480beb3c083c9ce4c7edc9310781c42987db31'],
  ['packages/contracts/src/jobs-reputation-session.ts', 'eb501f6cfa74188b6b3a280507b2f17575893e27'],
  ['packages/db/src/autocommit.ts', 'b0027a8d204b3fe12f4896fc4175ccc82986828c'],
  ['apps/lythaus-jobs/tests/reputation-session-diagnostic.test.mjs', '96232e28172a6da48e6d0d011d9eb22767dbe54e'],
  ['apps/lythaus-jobs/tests/reputation-session-diagnostic.workerd.mjs', '3760dc0b580ced8d3691dbc14d431545c92e58d3'],
  ['apps/lythaus-jobs/tests/reputation-session-fixture.mjs', '1b871695c5e9b9af9e1b55f8dc915f1e39556b4d'],
  ['apps/lythaus-jobs/tests/reputation-session-driver-fixture.mjs', 'da16d235ee43c6b9401418def8124fcf864a95b1'],
]);
function assertAllocatedJobsDiagnosticFile(filename, blob) {
  assert.ok(allocatedJobsDiagnosticFiles.has(filename), 'The Jobs exception covers only the allocated diagnostic source and tests');
  assert.equal(blob, allocatedJobsDiagnosticFiles.get(filename), 'Jobs diagnostic bytes must match the exact allocated review revision');
}
function assertOnlyAllocatedJobsDiagnosticRegistration(before, after) {
  const script = 'test:native-architecture';
  const expected = `${before.scripts[script]} ${nativeJobsEmailWorkerdTest} ${nativeModerationWorkerdTest} ${allocatedJobsDiagnosticTests} ${allocatedWaitlistInviteTests}`;
  assert.equal(after.scripts[script], expected, 'Only the exact reviewed Jobs email, moderation, Jobs diagnostic and waitlist invite tests may be appended');
  for (const filename of allocatedJobsDiagnosticFiles.keys()) {
    assertAllocatedJobsDiagnosticFile(filename, git('hash-object', `--path=${filename}`, filename));
  }
  const normalized = structuredClone(after);
  normalized.scripts[script] = `${before.scripts[script]} ${nativeModerationWorkerdTest}`;
  assertOnlyReviewedNativeModerationTestRegistration(before, normalized);
}
function assertOnlyReviewedWaitlistWorkerLock(source, frozen) {
  const before = 'concurrency:\n  group: lythaus-public-waitlist-production\n  cancel-in-progress: false\n';
  const after = before.replace('lythaus-public-waitlist-production', 'lythaus-production-workers');
  assert.equal(frozen.split(before).length, 2, 'Frozen waitlist workflow must contain exactly one original concurrency block');
  const previousUpload = 'actions/upload-artifact@b7c566a772e6b6bfb58ed0dc250532a479d7789f';
  assert.equal(frozen.split(previousUpload).length, 2, 'The frozen workflow must contain exactly one artifact upload');
  assert.equal(source, frozen.replace(before, after).replace(previousUpload, 'actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9'),
    'The waitlist workflow must retain the exact shared Worker concurrency group and reviewed upload action');
}
function assertReviewedMarketingRecoveryWorkflow(filename, blob) {
  assert.equal(filename, '.github/workflows/deploy-marketing.yml', 'The recovery exception covers only the marketing deployment workflow');
  assert.equal(blob, '5c407612c963fc7fa65a25fd1540f09d7a4ad904',
    'Marketing deployment must match the independently reviewed owner recovery gate and preserve all frozen behavior');
}
const protectedPaths = [
  'apps/marketing-site/src/components/OpeningWordmark.astro',
  'apps/marketing-site/src/scripts/home-opening.js',
  'apps/marketing-site/src/styles/global.css',
  'apps/marketing-site/src/styles/home-opening.css',
  'apps/marketing-site/src/styles/home-pitch.css',
  'apps/marketing-site/src/styles/home-pitch-compact.css',
  'apps/marketing-site/src/styles/home-polish.css',
  'apps/marketing-site/src/env.d.ts',
  'apps/marketing-site/public',
  'apps/marketing-site/astro.config.mjs',
  'apps/marketing-site/package.json',
  'apps/marketing-site/package-lock.json',
  'package.json',
  'package-lock.json',
  '.npmrc',
  '.node-version',
  '.nvmrc',
  '.gitattributes',
  '.github/workflows/deploy-marketing.yml',
  '.github/workflows/deploy-public-waitlist.yml',
  'scripts/cloudflare/validate-marketing-output.mjs',
  'scripts/cloudflare/waitlist-turnstile.mjs',
  'scripts/ci/materialize-public-waitlist-deploy.mjs',
  'scripts/ci/probe-live-public-waitlist.mjs',
  'scripts/ci/probe-public-waitlist-candidate.mjs',
  'apps/lythaus-public-api',
  'packages/contracts',
  'packages/cloudflare-env',
  'packages/media',
  'packages/db',
  'packages/security',
  'packages/observability',
  'database/planetscale/migrations/0013_marketing_waitlist.sql',
];
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }).trim();
function assertOnlyReviewedNativeModerationTestRegistration(before, after) {
  const script = 'test:native-architecture';
  const expected = `${before.scripts[script]} ${nativeModerationWorkerdTest}`;
  assert.equal(after.scripts[script], expected, 'Only the native Workerd moderation regression may be appended');
  before.scripts[script] = expected;
  if (Object.hasOwn(after.scripts, 'test:publication:pg17')) {
    assert.equal(after.scripts['test:publication:pg17'], publicationPg17Script, 'Publication tests must retain the exact isolated PG17 runner');
    before.scripts['test:publication:pg17'] = publicationPg17Script;
  }
  if (Object.hasOwn(after.scripts, 'test:reputation:pg17')) {
    assert.equal(after.scripts['test:reputation:pg17'], reputationPg17Script, 'Reputation tests must retain the exact synthetic PG17 runner');
    before.scripts['test:reputation:pg17'] = reputationPg17Script;
  }
  if (Object.hasOwn(after.scripts, 'test:text-review')) {
    assert.equal(after.scripts['test:text-review'], textReviewScript, 'Text review tests must retain the exact unskippable runner');
    before.scripts['test:text-review'] = textReviewScript;
  }
  assert.deepEqual(after, before, 'Only the exact native moderation, publication, and reputation commands may be registered; unrelated scripts and dependencies stay frozen');
}
const reviewedToolingSecurityPatches = {
  '@noble/hashes': {
    version: '2.4.0',
    resolved: 'https://registry.npmjs.org/@noble/hashes/-/hashes-2.4.0.tgz',
    integrity: 'sha512-X5XaVWZIBCT7HHZGm5I7ZQXDwLG+bGXuSrMQAW+7Zvl87h1kmc1ZB1VSRJcpUfoUrGQp4Fkoxm5kZ+Ms+aW+eA==',
    license: 'MIT',
    engines: { node: '>= 20.19.0' },
    funding: { url: 'https://paulmillr.com/funding/' },
  },
  'follow-redirects': {
    version: '1.16.2',
    resolved: 'https://registry.npmjs.org/follow-redirects/-/follow-redirects-1.16.2.tgz',
    integrity: 'sha512-/kVP2U8z596Ia0gwFrwyIeo74ta5aVmSeU1FfAUMAmcEP5EP7zydmag3SLiN64NaRKef3lxsq7i/g7ltJQDGow==',
    dev: true,
    funding: [{ type: 'individual', url: 'https://github.com/sponsors/RubenVerborgh' }],
    license: 'MIT',
    engines: { node: '>=4.0' },
    peerDependenciesMeta: { debug: { optional: true } },
  },
  handlebars: {
    version: '4.7.10',
    resolved: 'https://registry.npmjs.org/handlebars/-/handlebars-4.7.10.tgz',
    integrity: 'sha512-P5VJMVM7qgBn6vjXMw8WG9uVI+ncf2pi72j4de4yz5ZULLj2RGqLYaKOYGsgyrViQ0tePOVlN1tDCCXXtFqXKg==',
    dev: true,
    license: 'MIT',
    dependencies: {
      minimist: '^1.2.8',
      'neo-async': '^2.6.2',
      'source-map': '^0.6.1',
      wordwrap: '^1.0.0',
    },
    bin: { handlebars: 'bin/handlebars' },
    engines: { node: '>=0.4.7' },
    optionalDependencies: { 'uglify-js': '^3.1.4' },
  },
  'fast-uri': {
    version: '3.1.8',
    resolved: 'https://registry.npmjs.org/fast-uri/-/fast-uri-3.1.8.tgz',
    integrity: 'sha512-GZMtZUTNRpOVIECoXwLNZS5xUGE+mVNbTB8h/7Rwh2TFWcBQiPzTgyZi05BF9UMZKkLJv8XBRJTlU7zg8+ZfMg==',
    dev: true,
    funding: [
      { type: 'github', url: 'https://github.com/sponsors/fastify' },
      { type: 'opencollective', url: 'https://opencollective.com/fastify' },
    ],
    license: 'BSD-3-Clause',
  },
  'ip-address': {
    version: '10.7.1',
    resolved: 'https://registry.npmjs.org/ip-address/-/ip-address-10.7.1.tgz',
    integrity: 'sha512-4OUAqU9Z1i3vCnS05hzGiFnEMDpQ+62pAD/MVQOp83fYyNC8GleCqaS0QikQBmcWCrKFiUs/B8ztRRiYOAXuCA==',
    dev: true,
    license: 'MIT',
    engines: { node: '>= 12' },
  },
};
const reviewedSourceMapPatch = {
  version: '1.2.2',
  resolved: 'https://registry.npmjs.org/source-map-js/-/source-map-js-1.2.2.tgz',
  integrity: 'sha512-KGj/8Y43x35aZVDtt+J4mK1hoLGHULMYfSkODJNQjNDC3oW1PqPoxMwo0pLUsWM/UEGzON/NxeHywEfNXNP3Vw==',
  license: 'BSD-3-Clause',
  engines: { node: '>=0.10.0' },
};
const reviewedSpectralRemovedPackages = [
  '@nodelib/fs.scandir', '@nodelib/fs.stat', '@nodelib/fs.walk', 'braces', 'fastq',
  'fill-range', 'glob-parent', 'is-number', 'merge2',
  'micromatch', 'queue-microtask', 'reusify', 'run-parallel', 'to-regex-range',
];
const reviewedSpectralAdapter = 'file:tools/openapi/spectral-glob';
const reviewedOpenApiDartScripts = {
  'openapi:gen:dart': {
    baseline: [
      'node scripts/clean-openapi-dart-generated.mjs',
      'openapi-generator-cli generate -g dart-dio -i api/openapi/dist/openapi.json -o lib/generated/api_client --additional-properties=pubName=lythaus_api_client,nullableFields=true,hideGenerationTimestamp=true',
      'node scripts/remove-openapi-oauth-support.mjs lib/generated/api_client',
      'node scripts/trim-trailing-whitespace.js lib/generated/api_client',
    ].join(' && '),
    reviewed: [
      'node scripts/clean-openapi-dart-generated.mjs',
      'openapi-generator-cli generate -g dart-dio -i api/openapi/dist/openapi.json -o lib/generated/api_client --additional-properties=pubName=lythaus_api_client,nullableFields=true,hideGenerationTimestamp=true',
      'node scripts/fix-openapi-dart-nested-builder-assignment.mjs lib/generated/api_client',
      'node scripts/remove-openapi-oauth-support.mjs lib/generated/api_client',
      'node scripts/trim-trailing-whitespace.js lib/generated/api_client',
      'node scripts/install-openapi-dart-membership-tests.mjs lib/generated/api_client',
    ].join(' && '),
  },
  'openapi:test:dart': {
    baseline: 'node scripts/validate-openapi-dart-client.mjs',
    reviewed: 'node --test scripts/tests/openapi-dart-nested-builder-assignment.test.mjs && node scripts/validate-openapi-dart-client.mjs',
  },
};
function assertSpectralAdapterReference(dependencies) {
  assert.equal(dependencies['fast-glob'], reviewedSpectralAdapter, 'Spectral must use the exact reviewed local adapter');
}
const reviewedImageAndQuotingPatchHashes = {
  'package-lock.json': '493ba36114d49d7991e5e84474806df149c300971c08daeb9189186b8a2a3b8b',
  'apps/marketing-site/package-lock.json': '56c2a6078dc427a69a47ad58a3b90e78fbc51444073e14223609fd551ab74f0a',
};
const sharpLinuxPlatforms = [
  ['linux-arm', 'arm', 'glibc'],
  ['linux-arm64', 'arm64', 'glibc'],
  ['linux-ppc64', 'ppc64', 'glibc'],
  ['linux-riscv64', 'riscv64', 'glibc'],
  ['linux-s390x', 's390x', 'glibc'],
  ['linux-x64', 'x64', 'glibc'],
  ['linuxmusl-arm64', 'arm64', 'musl'],
  ['linuxmusl-x64', 'x64', 'musl'],
];
function assertSharpLinuxPlatformMetadata(lock) {
  const expectedPaths = [];
  for (const [family, version] of [['sharp', '0.35.5'], ['sharp-libvips', '1.3.4']]) {
    for (const [platform, cpu, libc] of sharpLinuxPlatforms) {
      const packagePath = `node_modules/@img/${family}-${platform}`;
      expectedPaths.push(packagePath);
      const metadata = lock.packages[packagePath];
      assert.deepEqual(metadata && { version: metadata.version, os: metadata.os, cpu: metadata.cpu, libc: metadata.libc },
        { version, os: ['linux'], cpu: [cpu], libc: [libc] },
        `${packagePath} must retain the reviewed registry Linux platform selectors`);
    }
  }
  const actualPaths = Object.keys(lock.packages).filter(packagePath => packagePath.startsWith('node_modules/@img/sharp-') && packagePath.includes('-linux'));
  assert.deepEqual(actualPaths.sort(), expectedPaths.sort(), 'Sharp Linux platform packages must remain the exact reviewed registry set');
}
function canonicalMetadata(value) {
  if (Array.isArray(value)) return value.map(canonicalMetadata);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonicalMetadata(value[key])]));
  }
  return value;
}
function metadataDigest(value) {
  return createHash('sha256').update(JSON.stringify(canonicalMetadata(value))).digest('hex');
}
function assertExactImageAndQuotingPatches(current, original, filename) {
  assertSharpLinuxPlatformMetadata(current);
  const paths = Object.keys(original.packages).filter(packagePath => ['node_modules/sharp', 'node_modules/shell-quote'].includes(packagePath)
    || packagePath.startsWith('node_modules/@img/sharp-')).sort();
  const metadata = Object.fromEntries(paths.map(packagePath => [packagePath, current.packages[packagePath]]));
  const digest = metadataDigest(metadata);
  assert.equal(digest, reviewedImageAndQuotingPatchHashes[filename], 'Image and quoting packages must use exact reviewed security patch metadata');
  for (const packagePath of paths) current.packages[packagePath] = original.packages[packagePath];
}
function assertUndiciOverrides(manifest) {
  assert.equal(manifest.overrides.undici, '7.30.1', 'Undici must retain the exact patched root override');
  assert.equal(manifest.overrides.miniflare.undici, '7.30.1', 'Miniflare must retain the exact patched Undici override');
}
function assertRootToolingLockOnlyHasSecurityPatches(current = JSON.parse(readFileSync(path.join(root, 'package-lock.json'), 'utf8'))) {
  const original = JSON.parse(git('show', `${upstreamBaselineSha}:package-lock.json`));
  assert.equal(current.packages[''].devDependencies.jest, '^30.5.2');
  original.packages[''].devDependencies.jest = '^30.5.2';
  for (const name of reviewedSpectralRemovedPackages) {
    assert.equal(current.packages[`node_modules/${name}`], undefined,
      `${name} must remain removed with the vulnerable Spectral chain`);
  }
  assertJestWatcherDependencies(current.packages);
  for (const name of ['is-glob', 'is-extglob']) {
    const key = `node_modules/${name}`;
    current.packages[key] = original.packages[key];
  }
  applyReviewedToolVersions(original.packages[''].devDependencies, current.packages[''].devDependencies);
  assertReviewedWorkerToolchain(current.packages, original.packages);
  assertExactImageAndQuotingPatches(current, original, 'package-lock.json');
  original.packages[''].devDependencies.husky = '^9.1.7';
  original.packages['node_modules/husky'] = {
    ...original.packages['node_modules/husky'],
    version: '9.1.7',
    resolved: 'https://registry.npmjs.org/husky/-/husky-9.1.7.tgz',
    integrity: 'sha512-5gs5ytaNjBrh5Ow3zrvdUUY+0VxIuWVL4i9irt6friV+BqdCfmV11CQTWMiBYWHbXhco+J1kHfTOUkePhCDvMA==',
    bin: { husky: 'bin.js' },
    engines: { node: '>=18' },
  };
  assert.deepEqual(current.packages['node_modules/undici'], {
    version: '7.30.1',
    resolved: 'https://registry.npmjs.org/undici/-/undici-7.30.1.tgz',
    integrity: 'sha512-03KrMbjIFDWQR5RNPrSw3bd1r12JpyFQl9/yxjUbJtqkjmllqC5lFjZh6ujeuJCKr8EOQvRW872Oy/az+nLYxg==',
    dev: true,
    license: 'MIT',
    engines: { node: '>=20.18.1' },
  }, 'Undici must use the exact reviewed security patch metadata');
  current.packages['node_modules/undici'] = original.packages['node_modules/undici'];
  const previousWs = JSON.parse(git('show', '12f1aad8e8318a9581d4eb511ccb7509ff4ea594:package-lock.json')).packages['node_modules/ws'];
  assert.deepEqual(current.packages['node_modules/ws'], {
    ...previousWs,
    version: '8.23.4',
    resolved: 'https://registry.npmjs.org/ws/-/ws-8.23.4.tgz',
    integrity: 'sha512-fCvBW950sCPQdxt9hnxMvBNfEuoVX+yoX47AfFV1lrNkH2UVa51ek9M44MbNYqJ8yL6akB3JNdzSYGjeDv3DMw==',
  }, 'Miniflare ws must retain the exact reviewed security patch metadata');
  current.packages['node_modules/ws'] = previousWs;
  const priorYaml = JSON.parse(git('show', '92d71c7a2520a6ba7798daf2bfa8845a70dd8be5:package-lock.json')).packages;
  for (const [key, version, integrity] of [
    ['node_modules/js-yaml', '4.3.3', 'sha512-Ba8qCsNXxvfnGJyExbqwstn5IFwq8XC2HkzWmJasttDy0B+wDPhZ6CfwcSpSUcgjChic8VBPQG0yumFhofT0rQ=='],
    ['node_modules/@istanbuljs/load-nyc-config/node_modules/js-yaml', '3.15.3', 'sha512-QsPdBRWuIiRWy9ig+QjZEKaDTc89F1q8fvfiT2ZKPEm0iZbIxsL3zeivFQY0qyGNIartbFz2UEm8RGgMU5mVBQ=='],
  ]) {
    assert.deepEqual(current.packages[key], {
      ...priorYaml[key], version, integrity, resolved: `https://registry.npmjs.org/js-yaml/-/js-yaml-${version}.tgz`,
    }, 'js-yaml must use the exact reviewed security patch metadata');
    current.packages[key] = priorYaml[key];
  }
  for (const [name, version] of [['brace-expansion', '5.0.12'], ['basic-ftp', '6.2.1']]) {
    const packagePath = `node_modules/${name}`;
    const patched = current.packages[packagePath];
    assert.equal(patched?.version, version, `${name} must use the reviewed patched version`);
    assert.ok(patched.resolved.endsWith(`${name}-${version}.tgz`), `${name} lock URL must match the patched version`);
    assert.match(patched.integrity, /^sha512-[A-Za-z0-9+/]+={0,2}$/, `${name} must retain registry integrity metadata`);
    current.packages[packagePath] = original.packages[packagePath];
  }
  for (const [name, patch] of Object.entries(reviewedToolingSecurityPatches)) {
    const packagePath = `node_modules/${name}`;
    assert.deepEqual(current.packages[packagePath], patch, `${name} must use the exact reviewed security patch`);
    current.packages[packagePath] = original.packages[packagePath];
  }
  for (const workspace of hashWorkspaces) {
    assertHashDependencyUpgrade(current.packages[workspace], original.packages[workspace]);
    current.packages[workspace] = original.packages[workspace];
  }
  assertSpectralAdapterReference(current.packages[''].devDependencies);
  original.packages[''].devDependencies.playwright = '^1.64.0';
  for (const [name, integrity] of [
    ['playwright', 'sha512-kVzTnYFYEyQ9RGzBjNCd2+yEqWmVbxl3AHPynv3qQ6JTjv4a+kwRcnqQwIpuP3NnrnIrE/Q6wWAIAvMfIE2/Yg=='],
    ['playwright-core', 'sha512-T9r+MZkTECl2+oUcZ26YgZzTrYidTsIhYYkJix+6iDOymOb1FB2RLLSOxRGnZGv5DStt+aduIVbt+E8WygXYpg=='],
  ]) {
    const reviewed = original.packages[`node_modules/${name}`];
    Object.assign(reviewed, { version: '1.64.0', resolved: `https://registry.npmjs.org/${name}/-/${name}-1.64.0.tgz`, integrity });
  }
  original.packages['node_modules/playwright'].dependencies['playwright-core'] = '1.64.0';
  delete original.packages['node_modules/playwright'].optionalDependencies;
  delete original.packages['node_modules/playwright/node_modules/fsevents'];
  delete current.packages[''].devDependencies['fast-glob'];
  assert.deepEqual(current.packages['node_modules/fast-glob'], { resolved: 'tools/openapi/spectral-glob', link: true },
    'Spectral must link only the exact reviewed local adapter');
  current.packages['node_modules/fast-glob'] = original.packages['node_modules/fast-glob'];
  assert.deepEqual(current.packages['tools/openapi/spectral-glob'], { name: 'fast-glob', version: '1.0.0', dev: true },
    'Spectral adapter lock metadata must remain exact and dependency-free');
  delete current.packages['tools/openapi/spectral-glob'];
  for (const name of reviewedSpectralRemovedPackages) {
    const packagePath = `node_modules/${name}`;
    current.packages[packagePath] = original.packages[packagePath];
  }
  const toolingMetadata = {};
  for (const name of ['@redocly/cli', '@stoplight/spectral-cli', 'ts-jest', 'yaml', '@scarf/scarf']) {
    const key = `node_modules/${name}`;
    toolingMetadata[key] = current.packages[key];
    if (original.packages[key]) current.packages[key] = original.packages[key];
    else delete current.packages[key];
  }
  assert.equal(createHash('sha256').update(JSON.stringify(canonicalMetadata(toolingMetadata))).digest('hex'),
    '8895c5ba115183cc6b024ea984b8078f3b8e9d72ee08d1f21ac3f54b8bfe65e7',
    'CLI/test dependencies must retain exact reviewed registry metadata');
  const { packages: baseline, ...baselineHeader } = original;
  const { packages, ...header } = current;
  assert.deepEqual(header, baselineHeader);
  // The complete package metadata delta pins new and changed tarballs while null
  // records keep removed packages frozen. The other security checks run above.
  const delta = {};
  for (const key of new Set([...Object.keys(baseline), ...Object.keys(packages)])) {
    if (!isDeepStrictEqual(baseline[key], packages[key])) delta[key] = packages[key] ?? null;
  }
  assert.equal(createHash('sha256').update(JSON.stringify(canonicalMetadata(delta))).digest('hex'),
    '84e23731f862eda62daf3c635683d6388328bdc50f5e273746fd18a9c4cc5ea4',
    'Root tooling lock may change only for the reviewed security patches and test/toolchain packages');
}
function assertJestWatcherDependencies(packages) {
  const consumers = {
    '@parcel/watcher': 'node_modules/jest-haste-map',
    'is-glob': 'node_modules/@parcel/watcher',
    'is-extglob': 'node_modules/is-glob',
  };
  for (const [name, expected] of Object.entries(consumers)) {
    const actual = Object.entries(packages).filter(([, pkg]) =>
      ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']
        .some(field => Object.hasOwn(pkg[field] ?? {}, name))).map(([key]) => key);
    assert.deepEqual(actual, [expected], `${name} is restricted to its Jest watcher parent`);
  }
  const helpers = Object.fromEntries(['node_modules/is-glob', 'node_modules/is-extglob']
    .map(key => [key, packages[key]]));
  assert.equal(createHash('sha256').update(JSON.stringify(canonicalMetadata(helpers))).digest('hex'),
    '1df80741687acde7e86af41ff581849b37ba1830a8775562855a85ee47129c72',
    'Jest glob helpers must retain the exact reviewed registry metadata');
}
function applyReviewedToolVersions(baseline, current) {
  const versions = {
    '@redocly/cli': '^2.84.0',
    '@stoplight/spectral-cli': '6.17.1',
    'blake3-wasm': '2.1.5',
    'ts-jest': '^29.4.15',
    yaml: '^2.9.1',
  };
  for (const [name, version] of Object.entries(versions)) {
    assert.equal(current[name], version, `${name} must match the reviewed CLI/test dependency`);
    baseline[name] = version;
  }
}
const reviewedAstroPolicy = 'file:../../tools/marketing/astro-cache-policy';
function assertReviewedWorkerToolchain(packages, original) {
  const workerCliPackage = /^node_modules\/(?:wrangler(?:\/node_modules\/(?:esbuild|@esbuild\/[^/]+))?|esbuild|miniflare|workerd|@esbuild\/[^/]+|@cloudflare\/(?:unenv-preset|workerd-[^/]+))$/;
  const toolchain = Object.fromEntries(Object.entries(packages).filter(([key]) => workerCliPackage.test(key)));
  const digest = createHash('sha256').update(JSON.stringify(canonicalMetadata(toolchain))).digest('hex');
  assert.equal(digest, 'dea450747d8fdee1b30367b9919e578bd1a72279a18b7ff4922caeac6ddfe2f3',
    'Root tooling lock may change only for the reviewed security patches and exact Wrangler toolchain');
  for (const key of Object.keys(toolchain)) delete packages[key];
  for (const [key, entry] of Object.entries(original)) {
    if (workerCliPackage.test(key)) packages[key] = entry;
  }
  assert.equal(packages[''].devDependencies.wrangler, '^4.169.0', 'Use the reviewed Wrangler dependency');
  packages[''].devDependencies.wrangler = original[''].devDependencies.wrangler;
}
function assertMarketingLockOnlyHasSecurityPatch(current = JSON.parse(readFileSync(path.join(root, 'apps/marketing-site/package-lock.json'), 'utf8'))) {
  const filename = 'apps/marketing-site/package-lock.json';
  const original = JSON.parse(git('show', `${baselineSha}:${filename}`));
  assertExactImageAndQuotingPatches(structuredClone(current), original, filename);
  assert.deepEqual(current.packages['node_modules/zod'], {
    ...original.packages['node_modules/zod'],
    version: '4.6.7',
    resolved: 'https://registry.npmjs.org/zod/-/zod-4.6.7.tgz',
    integrity: 'sha512-g8W2D2kU6a8untc053fX1uVBKzM7yqAxW/3zwk83+6RyF2+SKOuV+c0wBDhUwzV1PaGapmZH+rmcUzPf+3CGwg==',
  }, 'Zod must use the exact reviewed security patch metadata');
  assert.deepEqual(current.packages['node_modules/undici'], {
    version: '8.14.0',
    resolved: 'https://registry.npmjs.org/undici/-/undici-8.14.0.tgz',
    integrity: 'sha512-MqM6wqORYo0jb1WFUwFKZTFWFz6VeBMPj9op5Hq+RvlrQjISQCyLEfx5+/iqOLWC/LL1HliJ5t0NP1BgYpXeVQ==',
    license: 'MIT',
    engines: { node: '>=22.19.0' },
  }, 'Marketing Undici must use the exact reviewed security patch metadata');
  assert.equal(metadataDigest(current.packages['node_modules/vite'] ?? null),
    '1d24cca3569411989d5ec33a00d22731f78fdac0eb31fb679034538eb4108dfa',
    'Vite must use the exact reviewed security patch metadata');
  assert.deepEqual(current.packages['node_modules/source-map-js'], reviewedSourceMapPatch,
    'source-map-js must use the exact reviewed security patch');
  assert.deepEqual(current.packages['node_modules/devalue'], {
    version: '6.0.4',
    resolved: 'https://registry.npmjs.org/devalue/-/devalue-6.0.4.tgz',
    integrity: 'sha512-8L3d5HaKt6/wnWKRtwmJu7qrLM6YiGb6mxktIFfgjQzQzIAR5vAZdHioZv/252Pp4SN/xu47oxe7RlwoZzWTTA==',
    license: 'MIT',
    engines: { node: '>=18' },
  }, 'devalue must use the exact reviewed security patch');
  assert.equal(current.packages[''].dependencies['http-cache-semantics'], reviewedAstroPolicy, 'Astro must use the exact reviewed local policy');
  assert.deepEqual(current.packages['node_modules/http-cache-semantics'], { resolved: '../../tools/marketing/astro-cache-policy', link: true },
    'Astro must link only the exact reviewed local policy');
  assert.deepEqual(current.packages['../../tools/marketing/astro-cache-policy'], { name: '@lythaus/astro-cache-policy', version: '1.0.0', license: 'MIT' },
    'Astro policy lock metadata must remain exact and dependency-free');
  // Bind the entire Astro 7.4.13 graph, including optional platforms and all transitive integrity values.
  assert.equal(metadataDigest(current), '87b5d26f62e0db369ca656d86c47f59dab7e912d34d4d81beffa4e922cd01ac7',
    'Marketing lock may change only for the exact reviewed security repairs');
}
const hashWorkspaces = ['packages/security', 'apps/lythaus-public-api'];
function assertHashDependencyUpgrade(current, original) {
  assert.deepEqual(current, {
    ...original, dependencies: { ...original.dependencies, '@noble/hashes': '^2.4.0' },
  }, 'Only the expected noble hashes dependency may change in the frozen workspace');
}
const authRepairPaths = new Set([
  'package.json',
  'apps/marketing-site/package.json',
  'apps/lythaus-public-api/wrangler.jsonc',
  'apps/lythaus-public-api/src/worker-configuration.d.ts',
  'scripts/ci/materialize-public-waitlist-deploy.mjs',
  'apps/lythaus-public-api/src/auth-runtime-policy.ts',
  'apps/lythaus-public-api/src/index.ts',
  'apps/lythaus-public-api/tests/auth-runtime-policy.test.mjs',
  'apps/lythaus-public-api/src/request-body-runtime.ts',
  'apps/lythaus-public-api/tests/request-body-runtime.test.mjs',
  'packages/contracts/src/index.ts',
  'packages/cloudflare-env/src/index.ts',
  'packages/contracts/src/transactional-email.ts',
  'packages/contracts/tests/auth-state-and-email-policy.test.mjs',
  'packages/db/src/index.ts',
  'packages/db/src/transactional-email.ts',
  'packages/security/src/index.ts',
  'packages/security/src/jwt.ts',
  'packages/security/tests/critical-security-policy.test.mjs',
]);
const reviewedPrivacyStatusFiles = new Map([
  ['apps/lythaus-public-api/src/privacy-runtime-policy.ts', '1fdc39ff1492963d54a70b09b9ee52b7f81f53aa'],
  ['apps/lythaus-public-api/tests/privacy-runtime-policy.test.mjs', 'd6aee9457b2449c21231d45462a7a677b1de852c'],
]);
const reviewedFeedReadFiles = new Map([
  ['apps/lythaus-public-api/src/feed-runtime-policy.ts', 'c868e3a32ee289263765309f71b37dbf22253d7f'],
  ['apps/lythaus-public-api/tests/feed-runtime-policy.test.mjs', '627a791e1b3f8a07d2cfb3843abfe88059fc9245'],
]);
function assertReviewedFeedReadFile(filename, blob) {
  assert.ok(reviewedFeedReadFiles.has(filename), 'The feed read exception covers only the two reviewed policy and test files');
  assert.equal(blob, reviewedFeedReadFiles.get(filename), 'Feed reads must match the exact independently reviewed source and test bytes');
}
const allocatedDeclarationRepairFiles = new Map([
  ['apps/lythaus-public-api/tests/content-runtime-policy.test.mjs', '6314ffadb2b6b9171f60bba39c5d4f335075e212'],
  ['packages/contracts/src/content-policy.ts', '83ff0ebf2318a95c4123666591b187b7fe257c5a'],
  ['packages/contracts/tests/critical-content-policy.test.mjs', '8cace6b0592d784c5fd8a17ff169e03148809697'],
]);
function assertAllocatedDeclarationRepair(filename, blob) {
  assert.ok(allocatedDeclarationRepairFiles.has(filename), 'The publication exception covers only the allocated declaration source and tests');
  assert.equal(blob, allocatedDeclarationRepairFiles.get(filename), 'Declaration portability must match the exact allocated source/test bytes');
}
const reviewedReputationRepairFiles = new Map([
  ['packages/db/src/reputation.ts', '1e58faf3a4d8859de4d659615984025d3d24d2bd'],
  ['packages/db/tests/reputation-persistence.test.mjs', '09168383904d4a62319aae6345b820ed29946f13'],
]);
const reviewedImageRecoveryFiles = new Map([
  ['apps/lythaus-public-api/src/product-policy.ts', '2d4a4166d663719e0c692486b25cf94199f7fde7'],
  ['apps/lythaus-public-api/tests/critical-product-policy.test.mjs', 'e4b8d86ef63b476243e186188619b64fa7269c95'],
  ['apps/lythaus-public-api/src/authenticity-beta.ts', '4e0eeb56bff042ff80e22bc9cfd9a8ea71cee9b0'],
]);
function assertReviewedImageRecoveryFile(filename, blob) {
  assert.ok(reviewedImageRecoveryFiles.has(filename), 'Image recovery covers only its three independently reviewed dependencies');
  assert.equal(blob, reviewedImageRecoveryFiles.get(filename), 'Image recovery must match exact independently reviewed source and test bytes');
}
function assertReviewedReputationRepair(filename, blob) {
  assert.ok(reviewedReputationRepairFiles.has(filename), 'The reputation exception covers only the independently reviewed implementation and regression test');
  assert.equal(blob, reviewedReputationRepairFiles.get(filename), 'Reputation changes must match the exact reviewed source and test bytes');
}
// The approved four-colour revision changes only the listed presentation sources.
// Pin those bytes and retain every nonvisual, dependency and release protection.
const openingSources = new Map([
  ['apps/marketing-site/src/components/OpeningWordmark.astro', '7cfcb68e728ca371dcaeea43eef7c3c6b548e503'],
  ['web/wordmark-scene.svg', '4e080c569856aeb26012fdf08c24b7ecaba57348'],
  ['web/wordmark-light.js', '9778bcdbae16f04d7533e7980553afb3e7a8efd5'],
]);
function assertAuthorizedOpeningWordmark(filename, blob) {
  assert.ok(openingSources.has(filename), 'The wordmark authorization covers only the opening and its shared artwork and motion');
  assert.equal(blob, openingSources.get(filename),
    'Opening artwork, palette and visible-content motion must match the approved design contract');
}
const approvedHomepageVisualEdits = new Map([
  ['apps/marketing-site/public/_headers', '9f5f5bdca59a74b08f9e48cc5d3319bd1a7fea4a'],
  ['apps/marketing-site/public/_redirects', '4e149be2b99fa2c650fd5c619d27b3152bb4db6f'],
  ['apps/marketing-site/src/styles/global.css', '4b7d4a19e57394162c6787eeb1d2340ad71f227e'],
  ['apps/marketing-site/src/styles/home-opening.css', '860afd6c4871bee393886965964f238cbc416f4e'],
  ['apps/marketing-site/src/styles/home-pitch.css', 'fb6558c20c73daee20e1bf0d250031a5662bc2a1'],
  ['apps/marketing-site/src/styles/home-pitch-compact.css', 'bad9f0e9aa17860340f2bccb0fe169c68ee41da6'],
  ['apps/marketing-site/src/styles/home-polish.css', '8a77d2378a312b98b656d84d18c5a7a57b392a09'],
  ['apps/marketing-site/src/scripts/home-opening.js', '567c61b2f7bd3e72b35807668679d2ad16eaea55'],
]);
const approvedMarketingBrandAssets = new Map([
  ['apps/marketing-site/public/brand/lythaus-v1/lythaus-symbol-white.8e20f9650ccb.svg', '8e20f9650ccb88053ff757e2b18cbd2b618e5a0e922bc61288c27e09ab3c6436'],
  ['apps/marketing-site/public/brand/lythaus-v1/lythaus-wordmark-black.e450176663e0.svg', 'e450176663e057e99bf66b822425eb0e1cf1ef90928f4b10b123e521bab63750'],
  ['apps/marketing-site/public/brand/lythaus-v1/lythaus-wordmark-white.5ba0451347e2.svg', '5ba0451347e24615f10bfc362b84285767f51eea3621cc702f64e93ff0047ff7'],
  ['apps/marketing-site/public/brand/lythaus-v1/lythaus-social-card-1200x630.78f698ef4283.png', '78f698ef4283dcc19de07672fe95bbfd6655da04bc45f93fdc7ceff181402eab'],
  ['apps/marketing-site/public/icons/lythaus-v1/favicon.e3dfdd675a74.ico', 'e3dfdd675a7450c028317d74caeedaf03f613b73a34f50a3950ba4972bbdb67c'],
  ['apps/marketing-site/public/icons/lythaus-v1/favicon.116ff3e020c6.svg', '116ff3e020c6b7f8539644880c8bc810d1a6278709b5f273c2a8d354d5f33cb7'],
  ['apps/marketing-site/public/icons/lythaus-v1/favicon-96x96.572a7b9a0d35.png', '572a7b9a0d35f57d71c9f5a7d5f6d5b11a58b67a8bfd55d36416d447476c85ef'],
  ['apps/marketing-site/public/icons/lythaus-v1/apple-touch-icon.19122fd8c91b.png', '19122fd8c91b3ce51b5a6a00d5840b3fa0f8a02416c0b997c283f9aba42a83bd'],
  ['apps/marketing-site/public/icons/lythaus-v1/pwa-icon-192x192.5c5c7622a5f7.png', '5c5c7622a5f762e0f0251fc7e806cd51a9f9b95c779f5fda9cc38cb6c658d7b8'],
  ['apps/marketing-site/public/icons/lythaus-v1/pwa-icon-512x512.27a8dadec032.png', '27a8dadec032e03ffca0953feaac6e800d7b737da5e5e3ec15b822841d2fe04d'],
  ['apps/marketing-site/public/icons/lythaus-v1/pwa-maskable-192x192.36698aff23fb.png', '36698aff23fb111d8e81ac90c4f6fe1ed34c22aece93ed0833573b81caa6879f'],
  ['apps/marketing-site/public/icons/lythaus-v1/pwa-maskable-512x512.10ec5b6e6764.png', '10ec5b6e6764cc1935d8909f6f54fe107efb370edf056d33c94718536aaee54d'],
  ['apps/marketing-site/public/favicon.ico', 'e3dfdd675a7450c028317d74caeedaf03f613b73a34f50a3950ba4972bbdb67c'],
  ['apps/marketing-site/public/favicon.png', '572a7b9a0d35f57d71c9f5a7d5f6d5b11a58b67a8bfd55d36416d447476c85ef'],
  ['apps/marketing-site/public/apple-touch-icon.png', '19122fd8c91b3ce51b5a6a00d5840b3fa0f8a02416c0b997c283f9aba42a83bd'],
  ['apps/marketing-site/public/icons/lythaus-192.png', '5c5c7622a5f762e0f0251fc7e806cd51a9f9b95c779f5fda9cc38cb6c658d7b8'],
  ['apps/marketing-site/public/icons/lythaus-512.png', '27a8dadec032e03ffca0953feaac6e800d7b737da5e5e3ec15b822841d2fe04d'],
  ['apps/marketing-site/public/icons/lythaus-512-maskable.png', '10ec5b6e6764cc1935d8909f6f54fe107efb370edf056d33c94718536aaee54d'],
  ['apps/marketing-site/public/site.webmanifest', '98c12f8a34f655527f47bf26743436cd10f0fda55504bbc4bacce60bdbea6578'],
]);
const approvedMarketingBrandRemovals = new Set([
  'apps/marketing-site/public/brand/lythaus-mark.svg',
  'apps/marketing-site/public/brand/lythaus-v1/lythaus-lockup-black.9518c6eeb03b.svg',
  'apps/marketing-site/public/brand/lythaus-v1/lythaus-lockup-white.57df30b168bc.svg',
  'apps/marketing-site/public/brand/lythaus-v1/lythaus-social-card-1200x630.c20d3b1b40a8.png',
]);
function replaceExactText(source, before, after, label) {
  assert.equal(source.split(before).length - 1, 1, `The ${label} baseline must remain exact`);
  return source.replace(before, after);
}

export function assertOnlyHostedDevelopmentRemoval(source, frozen) {
  const actual = JSON.parse(source);
  assert.deepEqual(actual.env, {}, 'Only the explicit empty hosted environment guard is permitted');
  assert.equal(Object.hasOwn(actual.vars ?? {}, 'WAITLIST_INVITES_REQUIRED'), false,
    'Invite-only registration must remain absent until its separate activation');
  assert.equal(Object.hasOwn(actual.vars ?? {}, 'WAITLIST_INVITE_SCHEMA_ENABLED'), false,
    'Invite schema access must remain absent until its separately approved migration');
  assert.equal(Object.hasOwn(actual.vars ?? {}, 'EMAIL_INVITE_BASE_URL'), false,
    'Invite email delivery configuration must remain absent until activation');
  const marker = frozen.indexOf('  "env": {');
  assert.ok(marker > 0, 'Historical hosted development block must be present');
  const expected = JSON.parse(`${frozen.slice(0, marker)}  "env": {}\n}`);
  assert.deepEqual(expected.hyperdrive, [{ binding: 'DB_APP_FRESH', id: '3e59f07db51345aa896333ca861d1adf' }]);
  expected.hyperdrive[0].id = 'ef74d89767024f0db38d0e8f2d0f4fcf';
  assert.deepEqual(actual, expected,
    'Only hosted development removal and the exact New-Core runtime binding are permitted');
}

export function assertHomepageFrozen() {
  assert.equal(git('rev-parse', `${baselineSha}^{commit}`), baselineSha, 'Frozen baseline must be available; do not substitute HEAD');
  assert.equal(git('rev-parse', `${upstreamBaselineSha}^{commit}`), upstreamBaselineSha, 'Reviewed upstream revision must be available');
  assert.equal(git('merge-base', baselineSha, upstreamBaselineSha), baselineSha);
  const originals = git('ls-tree', '-r', baselineSha, '--', ...protectedPaths).split('\n').filter(Boolean);
  const upstream = git('ls-tree', '-r', upstreamBaselineSha, '--', ...upstreamProtectedPaths).split('\n').filter(Boolean);
  const entries = [...new Map([...originals, ...upstream].map(entry => [entry.split('\t')[1], entry])).values()];
  assert.ok(entries.length >= 30, 'Protected dependency inventory unexpectedly empty');
  const changed = [];
  for (const filename of openingSources.keys()) {
    assertAuthorizedOpeningWordmark(filename, git('hash-object', `--path=${filename}`, filename));
  }
  for (const entry of entries) {
    const [metadata, filename] = entry.split('\t');
    if (hashWorkspaces.some(workspace => filename === `${workspace}/package.json`)) {
      const original = JSON.parse(git('show', `${baselineSha}:${filename}`));
      assertHashDependencyUpgrade(JSON.parse(readFileSync(path.join(root, filename), 'utf8')), original);
      continue;
    }
    if (openingSources.has(filename)) continue;
    if (allocatedDeclarationRepairFiles.has(filename)) {
      assertAllocatedDeclarationRepair(filename, git('hash-object', `--path=${filename}`, filename));
      continue;
    }
    if (reviewedReputationRepairFiles.has(filename)) {
      assertReviewedReputationRepair(filename, git('hash-object', `--path=${filename}`, filename));
      continue;
    }
    if (reviewedImageRecoveryFiles.has(filename)) {
      assertReviewedImageRecoveryFile(filename, git('hash-object', `--path=${filename}`, filename));
      continue;
    }
    if (reviewedPrivacyStatusFiles.has(filename)) {
      assert.equal(git('hash-object', `--path=${filename}`, filename), reviewedPrivacyStatusFiles.get(filename),
        'Privacy status may change only to the exact reviewed cooldown policy and tests');
      continue;
    }
    if (reviewedFeedReadFiles.has(filename)) {
      assertReviewedFeedReadFile(filename, git('hash-object', `--path=${filename}`, filename));
      continue;
    }
    if (authRepairPaths.has(filename)) continue;
    if (approvedMarketingBrandRemovals.has(filename)) {
      assert.equal(existsSync(path.join(root, filename)), false, `${filename} must not retain the retired mark`);
      continue;
    }
    if (approvedMarketingBrandAssets.has(filename)) {
      const current = createHash('sha256').update(readFileSync(path.join(root, filename))).digest('hex');
      assert.equal(current, approvedMarketingBrandAssets.get(filename), `${filename} must match the approved brand asset bytes`);
      continue;
    }
    if (approvedHomepageVisualEdits.has(filename)) {
      assert.equal(git('hash-object', `--path=${filename}`, filename), approvedHomepageVisualEdits.get(filename),
        `${filename} must match the approved four-colour presentation contract`);
      continue;
    }
    if (filename === 'package-lock.json') continue;
    if (filename === 'apps/marketing-site/package-lock.json') continue;
    if (filename === '.github/workflows/deploy-marketing.yml') {
      assertReviewedMarketingRecoveryWorkflow(filename, git('hash-object', `--path=${filename}`, filename));
      continue;
    }
    if (filename === '.github/workflows/deploy-public-waitlist.yml') {
      const frozen = execFileSync('git', ['show', `${baselineSha}:${filename}`], { cwd: root, encoding: 'utf8' });
      assertOnlyReviewedWaitlistWorkerLock(readFileSync(path.join(root, filename), 'utf8'), frozen);
      continue;
    }
    const expected = metadata.split(' ')[2];
    if (filename === 'apps/marketing-site/public/sitemap.xml') {
      const original = git('show', `${baselineSha}:${filename}`);
      const addition = '  <url><loc>https://lythaus.co/help</loc><priority>0.6</priority></url>\n';
      const current = readFileSync(path.join(root, filename), 'utf8').replaceAll('\r\n', '\n').trim();
      assert.equal(current, original.replace('</urlset>', `${addition}</urlset>`), 'Sitemap may only append the new Help route; all original URLs and metadata are frozen');
      continue;
    }
    if (!existsSync(path.join(root, filename)) || git('hash-object', `--path=${filename}`, filename) !== expected) changed.push(filename);
  }
  for (const [filename, expected] of approvedMarketingBrandAssets) {
    assert.ok(existsSync(path.join(root, filename)), `${filename} must be present for the approved brand integration`);
    const current = createHash('sha256').update(readFileSync(path.join(root, filename))).digest('hex');
    assert.equal(current, expected, `${filename} must match the approved brand asset bytes`);
  }
  assert.deepEqual(changed, [], 'Homepage dependencies changed from the explicit frozen revision');
  assertRootToolingLockOnlyHasSecurityPatches();
  assertMarketingLockOnlyHasSecurityPatch();
  return entries.length;
}

test('archived plates retain their credits and bytes but stay off the homepage', () => {
  const homepage = readFileSync(path.join(root, 'apps/marketing-site/src/pages/index.astro'), 'utf8');
  for (const [name, id, digest] of [
    ['eddystone', '198954208', '659df5032959babc0a6fc03449b329aa2069eb3c3810df66d98fe8ea8e338fc0'],
    ['stormy-petrel', '81558381', 'bb014fe73570cd50379f2eaec3ecc134a1015331bfd9ceaff00b41470b218758'],
  ]) {
    const file = '/art/' + name + '.svg';
    const credit = 'https://commons.wikimedia.org/?curid=' + id;
    const source = readFileSync(path.join(root, 'apps/marketing-site/public', file), 'utf8').replaceAll('\r\n', '\n');
    assert.equal(createHash('sha256').update(source).digest('hex'), digest);
    assert.ok(source.includes(credit));
    assert.equal(homepage.includes(file), false, 'The homepage uses the text example only');
  }
});

test('homepage visual assets, build and waitlist dependencies remain frozen', () => {
  assertHomepageFrozen();
});
test('opening artwork authorization rejects every other component byte and path', () => {
  const filename = 'apps/marketing-site/src/components/OpeningWordmark.astro';
  const blob = git('hash-object', `--path=${filename}`, filename);
  assertAuthorizedOpeningWordmark(filename, blob);
  assert.throws(() => assertAuthorizedOpeningWordmark(filename, git('rev-parse', `${baselineSha}:${filename}`)), assert.AssertionError);
  for (const other of ['apps/marketing-site/src/pages/index.astro', 'apps/marketing-site/src/scripts/home-opening.js',
    'apps/marketing-site/src/styles/home-opening.css', '.github/workflows/deploy-marketing.yml']) {
    assert.throws(() => assertAuthorizedOpeningWordmark(other, blob), assert.AssertionError);
  }
  const scene = 'web/wordmark-scene.svg';
  for (const [file, before, after] of [
    [scene, 'lythaus-wordmark-white.5ba0451347e2.svg', 'unapproved.svg'],
    [scene, 'xMidYMid meet', 'none'],
    [scene, 'viewBox="0 0 1000 166"', 'viewBox="0 0 1000 200"'],
    [scene, 'mask-type: alpha', 'mask-type: luminance'],
    [scene, 'rx="88" ry="164"', 'rx="89" ry="164"'],
    [scene, 'stop-opacity=".96"', 'stop-opacity=".95"'],
    ['web/wordmark-light.js', 'duration = 1080', 'duration = 4080'],
    [filename, 'aria-label="Lythaus"', 'aria-label="Other"'],
  ]) {
    const source = readFileSync(path.join(root, file), 'utf8');
    const changed = source.replace(before, after);
    assert.notEqual(changed, source, 'The mutation must alter the authorized component');
    const altered = execFileSync('git', ['hash-object', '--stdin'], { cwd: root, encoding: 'utf8', input: changed }).trim();
    assert.throws(() => assertAuthorizedOpeningWordmark(file, altered), assert.AssertionError);
  }
});
test('waitlist freeze permits the reviewed Worker lock group and upload action', () => {
  const filename = '.github/workflows/deploy-public-waitlist.yml';
  const frozen = execFileSync('git', ['show', `${baselineSha}:${filename}`], { cwd: root, encoding: 'utf8' });
  const source = readFileSync(path.join(root, filename), 'utf8');
  assertOnlyReviewedWaitlistWorkerLock(source, frozen);
  assert.throws(() => assertOnlyReviewedWaitlistWorkerLock(frozen, frozen));
});
test('marketing recovery gate permits only the independently reviewed workflow bytes', () => {
  const filename = '.github/workflows/deploy-marketing.yml';
  const blob = git('hash-object', `--path=${filename}`, filename);
  assertReviewedMarketingRecoveryWorkflow(filename, blob);
  assert.throws(() => assertReviewedMarketingRecoveryWorkflow(filename, git('rev-parse', `${baselineSha}:${filename}`)));
  assert.throws(() => assertReviewedMarketingRecoveryWorkflow('apps/marketing-site/src/pages/index.astro', blob));
  assert.throws(() => assertReviewedMarketingRecoveryWorkflow('.github/workflows/deploy-public-waitlist.yml', blob));
});
for (const [label, mutate] of [
  ['changed build', source => source.replace('npm run build', 'npm run build -- --unreviewed')],
  ['changed target', source => source.replace('--project-name "$PAGES_PROJECT"', '--project-name "unreviewed"')],
  ['changed provider secret', source => source.replace('secrets.PLANETSCALE_API_TOKEN', 'secrets.UNREVIEWED_TOKEN')],
  ['disabled recovery', source => source.replace("if: inputs.deployment_class == 'production'\n        env:\n          RELEASE_SHA:", "if: false\n        env:\n          RELEASE_SHA:")],
  ['removed recovery', source => source.replace(/      - name: Require fresh recovery before production Pages activation\n[\s\S]*?(?=      - name: Deploy exact marketing artifact\n)/, '')],
  ['exception enabled by default', source => source.replace('      owner_testing_recovery_exception:\n        required: false\n        default: false', '      owner_testing_recovery_exception:\n        required: false\n        default: true')],
  ['exception exposed to direct dispatch', source => source.replace('  workflow_dispatch:\n    inputs:\n', '  workflow_dispatch:\n    inputs:\n      owner_testing_recovery_exception:\n        type: boolean\n')],
  ['extra bytes', source => source + '\n'],
]) {
  test(`marketing recovery workflow pin rejects ${label}`, () => {
    const filename = '.github/workflows/deploy-marketing.yml';
    const source = readFileSync(path.join(root, filename), 'utf8');
    const changed = mutate(source);
    assert.notEqual(changed, source);
    const blob = execFileSync('git', ['hash-object', '--stdin'], { cwd: root, encoding: 'utf8', input: changed }).trim();
    assert.throws(() => assertReviewedMarketingRecoveryWorkflow(filename, blob));
  });
}
for (const [label, mutate] of [
  ['different group', source => source.replace('lythaus-production-workers', 'unreviewed-group')],
  ['cancellation', source => source.replace('cancel-in-progress: false', 'cancel-in-progress: true')],
  ['deployment steps', source => source.replace('timeout-minutes: 30', 'timeout-minutes: 31')],
  ['extra bytes', source => source + '\n'],
  ['duplicate lock', source => source + '\nconcurrency:\n  group: lythaus-production-workers\n'],
]) {
  test(`waitlist lock exception rejects ${label}`, () => {
    const filename = '.github/workflows/deploy-public-waitlist.yml';
    const frozen = execFileSync('git', ['show', `${baselineSha}:${filename}`], { cwd: root, encoding: 'utf8' });
    const source = readFileSync(path.join(root, filename), 'utf8');
    const changed = mutate(source);
    assert.notEqual(changed, source);
    assert.throws(() => assertOnlyReviewedWaitlistWorkerLock(changed, frozen));
  });
}

test('Astro security replacement rejects changed target, identity, license and unrelated dependencies', () => {
  const readLock = () => JSON.parse(readFileSync(path.join(root, 'apps/marketing-site/package-lock.json'), 'utf8'));
  for (const [packagePath, field, value] of [
    ['node_modules/http-cache-semantics', 'resolved', '../../tools/unreviewed'],
    ['node_modules/http-cache-semantics', 'link', false],
    ['node_modules/http-cache-semantics', 'version', '4.2.0'],
    ['../../tools/marketing/astro-cache-policy', 'name', 'http-cache-semantics'],
    ['../../tools/marketing/astro-cache-policy', 'version', '0.0.0'],
    ['../../tools/marketing/astro-cache-policy', 'license', 'AGPL-3.0'],
    ['../../tools/marketing/astro-cache-policy', 'dependencies', { 'http-cache-semantics': '4.2.0' }],
  ]) {
    const changed = readLock();
    changed.packages[packagePath][field] = value;
    assert.throws(() => assertMarketingLockOnlyHasSecurityPatch(changed), /exact reviewed local policy|metadata must remain exact/);
  }
  const changed = readLock();
  changed.packages[''].dependencies['http-cache-semantics'] = 'file:../../tools/unreviewed';
  assert.throws(() => assertMarketingLockOnlyHasSecurityPatch(changed), /exact reviewed local policy/);
  const unrelated = readLock();
  unrelated.packages['node_modules/astro'].version = '7.3.5';
  assert.throws(() => assertMarketingLockOnlyHasSecurityPatch(unrelated), /exact reviewed security repairs/);
});

test('reviewed tooling patches reject a different version, registry URL or integrity', () => {
  for (const name of Object.keys(reviewedToolingSecurityPatches)) {
    for (const [field, value] of [['version', '0.0.0'], ['resolved', 'https://example.invalid/package.tgz'], ['integrity', 'sha512-invalid']]) {
      const changed = JSON.parse(readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
      changed.packages[`node_modules/${name}`][field] = value;
      assert.throws(() => assertRootToolingLockOnlyHasSecurityPatches(changed), /must use the exact reviewed security patch/);
    }
  }
  const vulnerable = JSON.parse(readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
  vulnerable.packages['node_modules/follow-redirects'].version = '1.16.1';
  assert.throws(() => assertRootToolingLockOnlyHasSecurityPatches(vulnerable), /follow-redirects must use the exact reviewed security patch/);
});

test('source-map security patch rejects changed metadata and unrelated dependencies', () => {
  const readLock = () => JSON.parse(readFileSync(path.join(root, 'apps/marketing-site/package-lock.json'), 'utf8'));
  for (const [field, value] of [
    ['version', '1.2.1'],
    ['resolved', 'https://example.invalid/package.tgz'],
    ['integrity', 'sha512-invalid'],
    ['license', 'AGPL-3.0'],
    ['engines', { node: '>=22' }],
  ]) {
    const changed = readLock();
    changed.packages['node_modules/source-map-js'][field] = value;
    assert.throws(() => assertMarketingLockOnlyHasSecurityPatch(changed), /source-map-js must use the exact reviewed security patch/);
  }
  const changed = readLock();
  changed.packages['node_modules/astro'].version = '7.3.5';
  assert.throws(() => assertMarketingLockOnlyHasSecurityPatch(changed), /Marketing lock may change only for the exact reviewed security repairs/);
});

test('reviewed Vite patch rejects different version, registry, integrity and dependency metadata', () => {
  for (const [field, value] of [['version', '8.1.5'], ['resolved', 'https://example.invalid/vite.tgz'],
    ['integrity', 'sha512-invalid'], ['dependencies', {}], ['engines', { node: '>=1' }]]) {
    const changed = JSON.parse(readFileSync(path.join(root, 'apps/marketing-site/package-lock.json'), 'utf8'));
    changed.packages['node_modules/vite'][field] = value;
    assert.throws(() => assertMarketingLockOnlyHasSecurityPatch(changed), /Vite must use the exact reviewed security patch metadata/);
  }
});

test('reviewed tooling patches keep every other dependency frozen', () => {
  const changed = JSON.parse(readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
  changed.packages['node_modules/ajv'].version = '0.0.0';
  assert.throws(() => assertRootToolingLockOnlyHasSecurityPatches(changed), /Root tooling lock may change only for the reviewed security patches/);
});

test('the scoped Miniflare ws patch rejects changed integrity or runtime metadata', () => {
  const lock = JSON.parse(readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
  for (const change of [{integrity:'sha512-invalid'}, {dev:false}]) {
    const changed = structuredClone(lock);
    Object.assign(changed.packages['node_modules/ws'], change);
    assert.throws(() => assertRootToolingLockOnlyHasSecurityPatches(changed), /Miniflare ws must retain the exact reviewed security patch metadata/);
  }
});

test('Sharp Linux platform metadata matches the reviewed registry in all affected locks', () => {
  for (const filename of ['package-lock.json', 'apps/marketing-site/package-lock.json', 'ml/datasets/tools/materialise/package-lock.json']) {
    assertSharpLinuxPlatformMetadata(JSON.parse(readFileSync(path.join(root, filename), 'utf8')));
  }
});

test('Sharp Linux platform metadata rejects omitted, swapped or altered registry selectors', () => {
  for (const filename of ['package-lock.json', 'apps/marketing-site/package-lock.json', 'ml/datasets/tools/materialise/package-lock.json']) {
    const lock = JSON.parse(readFileSync(path.join(root, filename), 'utf8'));
    const missingAll = structuredClone(lock);
    for (const [packagePath, metadata] of Object.entries(lock.packages)) {
      if (!packagePath.startsWith('node_modules/@img/sharp-') || !packagePath.includes('-linux')) continue;
      delete missingAll.packages[packagePath].libc;
      const missing = structuredClone(lock);
      delete missing.packages[packagePath].libc;
      assert.throws(() => assertSharpLinuxPlatformMetadata(missing), /reviewed registry Linux platform selectors/);
      const swapped = structuredClone(lock);
      swapped.packages[packagePath].libc = [metadata.libc[0] === 'glibc' ? 'musl' : 'glibc'];
      assert.throws(() => assertSharpLinuxPlatformMetadata(swapped), /reviewed registry Linux platform selectors/);
    }
    assert.throws(() => assertSharpLinuxPlatformMetadata(missingAll), /reviewed registry Linux platform selectors/);
    for (const [field, value] of [['version', '0.35.4'], ['os', ['darwin']], ['cpu', ['arm64']], ['libc', 'glibc']]) {
      const changed = structuredClone(lock);
      changed.packages['node_modules/@img/sharp-linux-x64'][field] = value;
      assert.throws(() => assertSharpLinuxPlatformMetadata(changed), /reviewed registry Linux platform selectors/);
    }
  }
});

test('image and quoting security exceptions reject vulnerable versions, altered registry metadata and native dependencies', () => {
  for (const [filename, verify] of [['package-lock.json', assertRootToolingLockOnlyHasSecurityPatches],
    ['apps/marketing-site/package-lock.json', assertMarketingLockOnlyHasSecurityPatch]]) {
    const readLock = () => JSON.parse(readFileSync(path.join(root, filename), 'utf8'));
    for (const [packagePath, field, value] of [
      ['node_modules/sharp', 'version', '0.35.4'],
      ['node_modules/sharp', 'resolved', 'https://example.invalid/sharp.tgz'],
      ['node_modules/sharp', 'integrity', 'sha512-invalid'],
      ['node_modules/sharp', 'license', 'AGPL-3.0'],
      ['node_modules/@img/sharp-linux-x64', 'optionalDependencies', { '@img/sharp-libvips-linux-x64': '1.3.3' }],
    ]) {
      const changed = readLock(); changed.packages[packagePath][field] = value;
      assert.throws(() => verify(changed), /exact reviewed security patch metadata/);
    }
    const unreviewed = readLock(); unreviewed.packages['node_modules/@img/sharp-unreviewed'] = { version: '0.35.5' };
    assert.throws(() => verify(unreviewed), /lock may change only for/);
  }
  const changed = JSON.parse(readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
  changed.packages['node_modules/shell-quote'].version = '1.9.0';
  assert.throws(() => assertRootToolingLockOnlyHasSecurityPatches(changed), /exact reviewed security patch metadata/);
});

test('Undici security pins reject altered metadata, stale overrides and unrelated dependencies', () => {
  const readLock = () => JSON.parse(readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
  for (const [field, value] of [
    ['version', '7.29.1'], ['version', '7.30.0'], ['version', '7.30.2'],
    ['resolved', 'https://example.invalid/undici-7.30.1.tgz'],
    ['integrity', 'sha512-invalid'], ['dev', false],
    ['engines', { node: '>=24' }], ['dependencies', { unreviewed: '1.0.0' }],
  ]) {
    const changed = readLock(); changed.packages['node_modules/undici'][field] = value;
    assert.throws(() => assertRootToolingLockOnlyHasSecurityPatches(changed), /Undici must use the exact reviewed security patch metadata/);
  }
  const missing = readLock(); delete missing.packages['node_modules/undici'];
  assert.throws(() => assertRootToolingLockOnlyHasSecurityPatches(missing), /Undici must use the exact reviewed security patch metadata/);
  const unrelated = readLock(); unrelated.packages['node_modules/miniflare'].version = '0.0.0';
  assert.throws(() => assertRootToolingLockOnlyHasSecurityPatches(unrelated), /Root tooling lock may change only for the reviewed security patches/);
  for (const target of ['root', 'miniflare']) {
    const manifest = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
    const overrides = target === 'root' ? manifest.overrides : manifest.overrides.miniflare;
    overrides.undici = '7.29.1';
    assert.throws(() => assertUndiciOverrides(manifest), /exact patched/);
    delete overrides.undici;
    assert.throws(() => assertUndiciOverrides(manifest), /exact patched/);
  }
});

test('Marketing Undici security pin rejects altered metadata and unrelated dependencies', () => {
  const readLock = () => JSON.parse(readFileSync(path.join(root, 'apps/marketing-site/package-lock.json'), 'utf8'));
  for (const [field, value] of [
    ['version', '8.10.2'], ['version', '8.12.1'], ['version', '8.12.3'],
    ['resolved', 'https://example.invalid/undici-8.12.2.tgz'],
    ['integrity', 'sha512-invalid'], ['dev', true],
    ['engines', { node: '>=24' }], ['dependencies', { unreviewed: '1.0.0' }],
  ]) {
    const changed = readLock(); changed.packages['node_modules/undici'][field] = value;
    assert.throws(() => assertMarketingLockOnlyHasSecurityPatch(changed), /Marketing Undici must use the exact reviewed security patch metadata/);
  }
  const missing = readLock(); delete missing.packages['node_modules/undici'];
  assert.throws(() => assertMarketingLockOnlyHasSecurityPatch(missing), /Marketing Undici must use the exact reviewed security patch metadata/);
  const unrelated = readLock(); unrelated.packages['node_modules/unifont'].version = '0.0.0';
  assert.throws(() => assertMarketingLockOnlyHasSecurityPatch(unrelated), /Marketing lock may change only for the exact reviewed security repairs/);
});

function assertUndiciMalformedResponseRecovery(cwd) {
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import { createServer } from 'node:net';
    import { once } from 'node:events';
    import { Agent, fetch } from 'undici';
    const server = createServer(socket => socket.once('data', request => {
      if (request.toString().includes('/healthy')) {
        socket.end('HTTP/1.1 200 OK\\r\\nContent-Length: 2\\r\\nConnection: close\\r\\n\\r\\nok');
      } else {
        socket.end('HTTP/1.1 200 OK\\r\\nContent-Encoding: gzip, gzip, gzip, gzip, gzip, gzip\\r\\nContent-Length: 1\\r\\nConnection: close\\r\\n\\r\\n');
      }
    }));
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const dispatcher = new Agent();
    const origin = 'http://127.0.0.1:' + server.address().port;
    try {
      await assert.rejects(fetch(origin, { dispatcher }), error => /content-encoding/.test(error.cause?.message));
      await new Promise(resolve => setTimeout(resolve, 100));
      const response = await fetch(origin + '/healthy', { dispatcher });
      assert.equal(await response.text(), 'ok');
    } finally {
      await dispatcher.destroy();
      await new Promise(resolve => server.close(resolve));
    }
  `], { cwd, encoding: 'utf8', timeout: 10000 });
  assert.equal(child.error, undefined);
  assert.equal(child.signal, null);
  assert.equal(child.status, 0, child.stderr);
}
for (const cwd of [root, path.join(root, 'apps/marketing-site')]) {
  test(`Undici rejects excessive encodings and early close without terminating its caller (${path.relative(root, cwd) || 'root'})`, () => {
    assertUndiciMalformedResponseRecovery(cwd);
  });
}

test('Zod security patch rejects vulnerable or unreviewed metadata and unrelated dependency changes', () => {
  const readLock = () => JSON.parse(readFileSync(path.join(root, 'apps/marketing-site/package-lock.json'), 'utf8'));
  for (const [field, value] of [
    ['version', '4.5.4'],
    ['version', '4.6.5'],
    ['version', '4.6.6'],
    ['resolved', 'https://example.invalid/zod.tgz'],
    ['integrity', 'sha512-invalid'],
    ['dependencies', { unexpected: '1.0.0' }],
  ]) {
    const changed = readLock(); changed.packages['node_modules/zod'][field] = value;
    assert.throws(() => assertMarketingLockOnlyHasSecurityPatch(changed), /Zod must use the exact reviewed security patch metadata/);
  }
  const missing = readLock(); delete missing.packages['node_modules/zod'];
  assert.throws(() => assertMarketingLockOnlyHasSecurityPatch(missing), /Zod must use the exact reviewed security patch metadata/);
  for (const change of [
    lock => { lock.packages['node_modules/astro'].version = '7.3.2'; },
    lock => { lock.packages[''].dependencies.zod = '4.6.6'; },
    lock => { lock.packages['node_modules/unreviewed'] = { version: '1.0.0' }; },
  ]) {
    const changed = readLock(); change(changed);
    assert.throws(() => assertMarketingLockOnlyHasSecurityPatch(changed), /Marketing lock may change only for the exact reviewed security repairs/);
  }
});

test('tool upgrades reject a changed direct version or transitive tarball', () => {
  const readLock = () => JSON.parse(readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
  const direct = readLock();
  direct.packages[''].devDependencies['ts-jest'] = '*';
  assert.throws(() => assertRootToolingLockOnlyHasSecurityPatches(direct), /ts-jest must match/);
  const missingAssetHasher = readLock();
  delete missingAssetHasher.packages[''].devDependencies['blake3-wasm'];
  assert.throws(() => assertRootToolingLockOnlyHasSecurityPatches(missingAssetHasher), /blake3-wasm must match/);
  const transitive = readLock();
  transitive.packages['node_modules/@scarf/scarf'].resolved = 'https://example.invalid/changed.tgz';
  assert.throws(() => assertRootToolingLockOnlyHasSecurityPatches(transitive), /exact reviewed registry metadata/);
});

test('Spectral security replacement rejects changed targets, metadata or resurrected vulnerable dependencies', () => {
  const readLock = () => JSON.parse(readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
  for (const [packagePath, field, value] of [
    ['node_modules/fast-glob', 'resolved', 'tools/unreviewed'],
    ['node_modules/fast-glob', 'link', false],
    ['tools/openapi/spectral-glob', 'version', '0.0.0'],
    ['tools/openapi/spectral-glob', 'dependencies', { braces: '3.0.3' }],
  ]) {
    const changed = readLock(); changed.packages[packagePath][field] = value;
    assert.throws(() => assertRootToolingLockOnlyHasSecurityPatches(changed), /Spectral/);
  }
  const changed = readLock(); changed.packages[''].devDependencies['fast-glob'] = 'file:tools/unreviewed';
  assert.throws(() => assertRootToolingLockOnlyHasSecurityPatches(changed), /exact reviewed local adapter/);
  const original = JSON.parse(git('show', `${upstreamBaselineSha}:package-lock.json`));
  for (const name of reviewedSpectralRemovedPackages) {
    const resurrected = readLock(); resurrected.packages[`node_modules/${name}`] = original.packages[`node_modules/${name}`];
    assert.throws(() => assertRootToolingLockOnlyHasSecurityPatches(resurrected), /must remain removed/);
  }
});

test('Jest watcher helpers cannot be reintroduced to Spectral', () => {
  const read = () => JSON.parse(readFileSync(path.join(root, 'package-lock.json'), 'utf8')).packages;
  const addedEdge = read();
  addedEdge['node_modules/@stoplight/spectral-cli'].dependencies['is-glob'] = '^4.0.3';
  assert.throws(() => assertJestWatcherDependencies(addedEdge), /restricted to its Jest watcher parent/);
  const replaced = read();
  replaced['node_modules/is-extglob'].resolved = 'https://example.invalid/substitute.tgz';
  assert.throws(() => assertJestWatcherDependencies(replaced), /exact reviewed registry metadata/);
});

test('Worker toolchain check rejects an added binary platform', () => {
  const lock = JSON.parse(readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
  lock.packages['node_modules/@cloudflare/workerd-unreviewed'] = { version: '1.0.0' };
  assert.throws(() => assertRootToolingLockOnlyHasSecurityPatches(lock), /exact Wrangler toolchain/);
});

test('approved copy refresh preserves homepage scripts, waitlist controls and metadata wiring', () => {
  const read = filename => readFileSync(path.join(root, filename), 'utf8').replaceAll('\r\n', '\n');
  const scripts = source => [...source.replace(/<script\b[^>]*\/>/g, '').matchAll(/<script\b[^>]*>[\s\S]*?<\/script>/g)].map(match => match[0]).join('\n');
  const frontmatter = source => source.split('---')[1].trim();
  const normalizeBrandFrontmatter = source => frontmatter(source)
    .replace("const socialImageUrl = `${siteUrl}/brand/lythaus-four-colour/lythaus-social-card-1200x630.871084ba8f81.png`;\n", '')
    .replace("import '../styles/brand.css';", '')
    .replace("import tokens from '../../../../design/tokens.json';\n", '')
    .replace("import ApprovedBrand from '../components/ApprovedBrand.astro';\n", '')
    .replace("import '../styles/palette.css';\n", '')
    .trim();
  const normalizeBrandHead = source => source
    .replace(/^[ \t]*<meta name="theme-color"[^>]*\/>[ \t]*\n/gmu, '')
    .replace(/^[ \t]*<link rel="icon"[^>]*\/>[ \t]*\n/gmu, '')
    .replace(/^[ \t]*<link rel="apple-touch-icon"[^>]*\/>[ \t]*\n/gmu, '')
    .replace(/^[ \t]*<meta property="og:image(?::[^"]+)?"[^>]*\/>[ \t]*\n/gmu, '')
    .replace(/^[ \t]*<meta name="twitter:image(?::alt)?"[^>]*\/>[ \t]*\n/gmu, '')
    .replace('content="summary_large_image"', 'content="summary"')
    .replace(/\n{2,}/gu, '\n')
    .trim();
  for (const filename of ['apps/marketing-site/src/pages/index.astro', 'apps/marketing-site/src/layouts/BaseLayout.astro']) {
    const original = git('show', `${baselineSha}:${filename}`);
    const current = read(filename);
    assert.equal(scripts(current), scripts(original).replaceAll('Join the private beta', 'Join the waitlist')
      .replace("Thanks for joining Lythaus. We'll be in touch when there is something worth sharing.",
        "If selected, you’ll receive a code at the email address you entered."));
    if (filename.endsWith('BaseLayout.astro')) {
      assert.equal(normalizeBrandFrontmatter(current), frontmatter(original), 'Only the approved wordmark stylesheet and social image URL may be added to layout frontmatter');
    } else {
      assert.equal(frontmatter(current), frontmatter(original).replace("'https://api.lythaus.co'", "'https://app.lythaus.co'"));
    }
    if (filename.endsWith('BaseLayout.astro')) {
      assert.equal(normalizeBrandHead(current.match(/<head>[\s\S]*?<\/head>/)[0]), normalizeBrandHead(original.match(/<head>[\s\S]*?<\/head>/)[0]),
        'Only the approved favicon and social image tags may change in the shared head');
    }
  }
  const filename = 'apps/marketing-site/src/pages/index.astro';
  const form = source => source.match(/<form\b[\s\S]*?<\/form>/)[0];
  assert.equal(form(read(filename)), form(git('show', `${baselineSha}:${filename}`)).replaceAll('Join the private beta', 'Join the waitlist')
    .replace('waitlist and launch updates', 'an invitation and waitlist updates')
    .replace("Thanks for joining Lythaus. We'll be in touch when there is something worth sharing.",
      'If selected, you’ll receive a code at the email address you entered.')
    .replace('We do not promise access timing.', 'Joining the waitlist doesn’t create an account.'));
});

test('tooling security pins reject the previous Axios and SVG parser dependencies', () => {
  const tooling = JSON.parse(readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
  tooling.packages['node_modules/axios'].version = '1.20.0';
  assert.throws(() => assertRootToolingLockOnlyHasSecurityPatches(tooling), /Root tooling lock/);
  for (const [name, version] of [['css-select', '6.0.0'], ['domutils', '3.2.2']]) {
    const marketing = JSON.parse(readFileSync(path.join(root, 'apps/marketing-site/package-lock.json'), 'utf8'));
    marketing.packages[`node_modules/${name}`].version = version;
    assert.throws(() => assertMarketingLockOnlyHasSecurityPatch(marketing), /Marketing lock may change only/);
  }
});

test('new product routes and cleanup retain the original pre-dispatch and waitlist purge bytes', () => {
  for (const [filename, previous, boundary, digest] of [
    ['apps/lythaus-public-api/src/index.ts', '8005e4c9b500cbda8b84933669b4f0cd247af5dc',
      /export default \{\n  async fetch[\s\S]*?\n      const rateLimit = rateLimitPlan/gu,
      '45e0edbfb620920751529bbb6f01399043814ddce4911ce8bdd2ab909ce48a8c'],
    ['apps/lythaus-jobs/src/index.ts', '5c44fcbbdebae9de780705f42a9716aea05e058c',
      /export class RetentionCleanupWorkflow[\s\S]*?const expiredWaitlistSignups[\s\S]*?\n    \}\);/gu,
      '236b8a1576f35068991f379540382a65254d6a167649c157900fe778b33741de'],
  ]) {
    assert.throws(() => assertAllocatedJobsDiagnosticFile(filename, previous), assert.AssertionError);
    const source = readFileSync(path.join(root, filename), 'utf8').replaceAll('\r\n', '\n');
    const matches = source.match(boundary);
    assert.equal(matches?.length, 1);
    assert.equal(createHash('sha256').update(matches[0]).digest('hex'), digest);
  }
});

test('member access is enforced by the one public router, including Discovery', () => {
  const file = 'apps/lythaus-public-api/src/index.ts';
  const source = readFileSync(path.join(root, file), 'utf8');
  assert.doesNotMatch(source, /export async function discoveryFeed/);
  assert.ok(source.includes("if (env.invitationCodes && !reset && (payload.mode ?? 'login') !== 'login')"));
  assert.ok(source.includes('await requireDeliveredInvitation(client, env.invitationCodes'));
  assert.ok(source.includes("env.invitationCodes && plan === 'credential_setup') return 'suppressed'"));
  assert.match(source, /'\/api\/auth\/logout'\s*\);\s*if \(env\.invitationCodes && !credentialRequest\) \{\s*admittedMembers\.set\(request, await principal\(request, env\)\);/);
  assertAllocatedJobsDiagnosticFile(file, git('hash-object', file));
  for (const old of ['3a44adf34b36eb57d51246f6859e4f0fe3f3e0c4', 'a90c20a2b7fceb0a07e0854f8f89f312843f59c7'])
    assert.throws(() => assertAllocatedJobsDiagnosticFile(file, old), assert.AssertionError);
});

test('auth repair exceptions cannot alter homepage assets or waitlist routing', () => {
  assert.deepEqual([...authRepairPaths].filter(filename => filename.startsWith('apps/marketing-site/')), ['apps/marketing-site/package.json']);
  const before = git('show', `${upstreamBaselineSha}:apps/lythaus-public-api/src/index.ts`);
  const after = readFileSync(path.join(root, 'apps/lythaus-public-api/src/index.ts'), 'utf8');
  const publicWaitlistContract = source => ({
    routeHandler: source.match(/const waitlistRoute = createWaitlistRouteHandler\(\{[\s\S]*?\n\}\);/)?.[0],
    dispatch: source.split(/\r?\n/).filter(line => /url\.pathname === '\/api\/waitlist'/.test(line)),
    imports: source.split(/\r?\n/).filter(line => line.includes("from './waitlist-handler.ts'") || line.includes("from './waitlist-runtime-policy.ts'")),
  });
  assert.deepEqual(publicWaitlistContract(after), publicWaitlistContract(before),
    'Invite-only signup must not alter the existing public waitlist handler, dependencies, or route dispatch');
  for (const file of ['apps/lythaus-public-api/src/waitlist-runtime-policy.ts', 'apps/lythaus-public-api/tests/waitlist-handler-invariants.test.mjs']) {
    assert.equal(readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n').trim(), git('show', `${baselineSha}:${file}`));
  }
  for (const file of ['apps/lythaus-public-api/wrangler.jsonc', 'scripts/ci/materialize-public-waitlist-deploy.mjs']) {
    let source = readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n');
    if (file === 'apps/lythaus-public-api/wrangler.jsonc') {
      for (const approved of [
        '    "TRANSACTIONAL_EMAIL_DISPATCH_ENABLED": "true",\n',
        '      { "binding": "TRANSACTIONAL_EMAIL_DISPATCH_QUEUE", "queue": "lythaus-email-lifecycle-dev" },\n',
      ]) {
        assert.equal(source.split(approved).length, 2, 'Only the exact approved production dispatch flag and existing Queue binding may change');
        source = source.replace(approved, '');
      }
    }
    let updated = source
      .replaceAll('0021_media_quarantine_cleanup', '0017_authenticity_beta')
      .replaceAll('POST_0021', 'POST_0017').replaceAll('post-0021', 'post-0017')
      .replaceAll('migration 0021', 'migration 0017')
      .replace('"main": "src/worker.ts"', '"main": "src/index.ts"')
      .replaceAll('approvedReleaseExpectation', 'approvedPost0017Expectation');
    if (file === 'scripts/ci/materialize-public-waitlist-deploy.mjs') {
      updated = updated
        .replace("import { approvedPost0017Expectation, REQUIRED_RELEASE_SCHEMA_VERSION } from './product-integrity-schema-contract.mjs';",
          "import { approvedPost0017Expectation } from './product-integrity-schema-contract.mjs';")
        .replace('const releaseVersionNumber = REQUIRED_RELEASE_SCHEMA_VERSION.slice(0, 4);\n', '')
        .replace("const fingerprintPlaceholder = `REPLACE_WITH_POST_${releaseVersionNumber}_SCHEMA_FINGERPRINT`;",
          "const fingerprintPlaceholder = 'REPLACE_WITH_POST_0017_SCHEMA_FINGERPRINT';")
        .replace("const relationCountPlaceholder = `REPLACE_WITH_POST_${releaseVersionNumber}_RELATION_COUNT`;",
          "const relationCountPlaceholder = 'REPLACE_WITH_POST_0017_RELATION_COUNT';")
        .replace("!== REQUIRED_RELEASE_SCHEMA_VERSION)", "!== '0017_authenticity_beta.sql')")
        .replace('throw new Error(`public waitlist deployment requires ${REQUIRED_RELEASE_SCHEMA_VERSION}`);',
          "throw new Error('public waitlist deployment requires migration 0017');")
        .replace('new RegExp(`REPLACE_WITH_POST_${releaseVersionNumber}_`)', '/REPLACE_WITH_POST_0017_/')
        .replace('schemaVersion: REQUIRED_RELEASE_SCHEMA_VERSION,', "schemaVersion: '0017_authenticity_beta.sql',");
    }
    const frozen = git('show', `${upstreamBaselineSha}:${file}`);
    if (file === 'apps/lythaus-public-api/wrangler.jsonc') assertOnlyHostedDevelopmentRemoval(updated, frozen);
    else assert.equal(updated.trim(), frozen);
  }
  const bindingFile = 'packages/cloudflare-env/src/index.ts';
  const bindings = readFileSync(path.join(root, bindingFile), 'utf8').replace(/\r\n/g, '\n');
  const dispatchBindings = '  TRANSACTIONAL_EMAIL_DISPATCH_QUEUE?: Queue;\n  TRANSACTIONAL_EMAIL_DISPATCH_ENABLED?: string;\n';
  assert.equal(bindings.split(dispatchBindings).length, 2, 'Dispatch may add only the exact optional Queue and opt-in declarations');
  const inviteBindings = '  EMAIL_INVITE_BASE_URL?: string;\n  WAITLIST_INVITES_REQUIRED?: string;\n  WAITLIST_INVITE_SCHEMA_ENABLED?: string;\n';
  assert.equal(bindings.split(inviteBindings).length, 2, 'Invite support may add only the exact base URL and fail-closed schema/required flags');
  const gateway = '    gateway?: { id: string; skipCache?: boolean; cacheTtl?: number; collectLog?: boolean;\n'
    + '      requestTimeoutMs?: number; retries?: { maxAttempts: 1 } };';
  assert.equal(bindings.split(gateway).length, 2, 'Only log control, timeout and a single gateway attempt are allocated');
  assert.equal(bindings.replace(gateway, '    gateway?: { id: string; skipCache?: boolean; cacheTtl?: number };')
    .replace(dispatchBindings, '').replace(inviteBindings, '')
    .replace('  AUTH_EMAIL_ENVELOPE?: ServiceBinding;\n', '').trim(), git('show', `${upstreamBaselineSha}:${bindingFile}`),
  'Only the allocated Admin, dispatch, invite and text check gateway declarations may change');
  assert.equal(readFileSync(path.join(root, 'apps/lythaus-public-api/src/worker.ts'), 'utf8').replace(/\r\n/g, '\n').trim(), `import { WorkerEntrypoint } from 'cloudflare:workers';
import type { EnvBindings } from '@lythaus/cloudflare-env';
import { handleEmailEnvelope } from './email-envelope-entrypoint.ts';
export { default } from './index.ts';

export class AuthEmailEnvelope extends WorkerEntrypoint<EnvBindings> {
  fetch(request: Request): Promise<Response> {
    return handleEmailEnvelope(request, this.env);
  }
}`, 'The wrapper must preserve the unchanged public/waitlist default export');
  for (const [file, script] of [['package.json', 'marketing:test'], ['apps/marketing-site/package.json', 'test']]) {
    const revision = file === 'package.json' ? upstreamBaselineSha : baselineSha;
    const before = JSON.parse(git('show', `${revision}:${file}`));
    const after = JSON.parse(readFileSync(path.join(root, file), 'utf8'));
    after.scripts[script] = after.scripts[script].replace(' --experimental-strip-types', '');
    assert.equal(after.overrides.sharp, '0.35.5', 'Image decoding must retain the exact patched sharp override');
    before.overrides.sharp = '0.35.5';
    if (file === 'package.json') {
      assert.deepEqual(after.overrides['concurrently@10.0.5'], { 'shell-quote': '1.11.0' }, 'Quoting must use the patched version at the actual parent');
      assert.equal(Object.hasOwn(after.overrides, 'concurrently@10.0.3'), false, 'The stale parent selector must remain removed');
      delete before.overrides['concurrently@10.0.3'];
      before.overrides['concurrently@10.0.5'] = { 'shell-quote': '1.11.0' };
      for (const [name, scripts] of Object.entries(reviewedOpenApiDartScripts)) {
        assert.equal(before.scripts[name], scripts.baseline, `${name} baseline must stay pinned`);
        assert.equal(after.scripts[name], scripts.reviewed, `${name} must match the exact PR896 normalization script`);
        before.scripts[name] = scripts.reviewed;
      }
      assert.equal(after.overrides['brace-expansion'], '5.0.12');
      assertUndiciOverrides(after);
      assert.deepEqual(after.overrides['get-uri@8.0.1'], { 'basic-ftp': '6.2.1' });
      assert.equal(after.overrides['fast-uri'], '3.1.8');
      assert.equal(after.overrides['ip-address'], '10.7.1');
      before.overrides['brace-expansion'] = '5.0.12';
      before.overrides.undici = '7.30.1';
      before.overrides.miniflare.undici = '7.30.1';
      before.overrides.miniflare.ws = '8.23.4';
      before.overrides['js-yaml'] = '4.3.3';
      before.overrides['@istanbuljs/load-nyc-config']['js-yaml'] = '3.15.3';
      before.overrides['get-uri@8.0.1'] = { 'basic-ftp': '6.2.1' };
      before.overrides['fast-uri'] = '3.1.8';
      before.overrides['ip-address'] = '10.7.1';
      assertSpectralAdapterReference(after.devDependencies);
      assert.equal(after.devDependencies.jest, '^30.5.2');
      before.devDependencies.jest = '^30.5.2';
      applyReviewedToolVersions(before.devDependencies, after.devDependencies);
      assert.deepEqual(after.scarfSettings, { enabled: false }, 'Spectral installation analytics must stay disabled');
      before.scarfSettings = { enabled: false };
      assert.equal(after.devDependencies.wrangler, '^4.169.0');
      before.devDependencies.wrangler = '^4.169.0';
      before.devDependencies.playwright = '^1.64.0';
      assert.equal(after.overrides['fast-glob'], '$fast-glob', 'Spectral must retain the exact reviewed override');
      before.devDependencies['fast-glob'] = reviewedSpectralAdapter;
      before.overrides['fast-glob'] = '$fast-glob';
      before.devDependencies.husky = '^9.1.7';
      before.scripts.prepare = 'if [ "$CI" = "true" ]; then exit 0; fi; command -v husky >/dev/null 2>&1 && husky || true';
    } else {
      before.dependencies.astro = '7.4.13';
      before.overrides.svgo = { '.': '4.1.0', 'css-select': '7.0.0' };
      assert.equal(after.dependencies['http-cache-semantics'], reviewedAstroPolicy);
      assert.equal(after.overrides['http-cache-semantics'], '$http-cache-semantics');
      assert.equal(after.overrides['source-map-js'], '1.2.2');
      before.dependencies['http-cache-semantics'] = reviewedAstroPolicy;
      before.overrides['http-cache-semantics'] = '$http-cache-semantics';
      before.overrides['source-map-js'] = '1.2.2';
    }
    if (file === 'package.json') {
      assertOnlyAllocatedJobsDiagnosticRegistration(before, after);
    } else {
      assert.deepEqual(after, before, 'Only the TypeScript test runtime flag and exact reviewed security changes may change; homepage dependencies remain frozen');
    }
  }
});

for (const [label, mutate] of [
  ['disabled Turnstile', source => source.replace('"TURNSTILE_REQUIRED": "true"', '"TURNSTILE_REQUIRED": "false"')],
  ['changed production bucket', source => source.replaceAll('lythaus-media-approved-dev', 'lythaus-fixture-unapproved')],
  ['restored hosted alias', source => source.replace('"env": {}', '"env": {"development": {"name": "lythaus-public-api-development"}}')],
  ['removed env guard', source => source.replace(',\n  "env": {}', '')],
  ['enabled invite requirement', source => { const config = JSON.parse(source); config.vars.WAITLIST_INVITES_REQUIRED = 'true'; return JSON.stringify(config, null, 2); }],
  ['enabled uninstalled invite schema', source => { const config = JSON.parse(source); config.vars.WAITLIST_INVITE_SCHEMA_ENABLED = 'true'; return JSON.stringify(config, null, 2); }],
  ['retired public database connector', source => source.replace('ef74d89767024f0db38d0e8f2d0f4fcf', '3e59f07db51345aa896333ca861d1adf')],
]) {
  test(`deployment isolation freeze rejects ${label}`, () => {
    const file = 'apps/lythaus-public-api/wrangler.jsonc';
    const source = readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n');
    const frozen = git('show', `49cca9caa34b34c7ded7f4842792f698be9bd41f:${file}`)
      .replaceAll('POST_0020', 'POST_0021')
      .replace('0020_auth_recovery_delivery.sql', '0021_media_quarantine_cleanup.sql');
    assertOnlyHostedDevelopmentRemoval(source, frozen);
    const changed = mutate(source);
    assert.notEqual(changed, source, 'Mutation must alter the actual configuration');
    assert.throws(() => assertOnlyHostedDevelopmentRemoval(changed, frozen));
  });
}

test('homepage protection permits only exact native moderation, publication, and reputation registrations', () => {
  const before = {
    scripts: {
      'test:native-architecture': 'node --test scripts/tests/native-architecture.test.mjs',
      'marketing:test': 'node --test apps/marketing-site/tests/*.test.mjs',
    },
    dependencies: { astro: '5.0.0' },
    devDependencies: { miniflare: '4.0.0' },
  };
  const reviewed = structuredClone(before);
  reviewed.scripts['test:native-architecture'] += ` ${nativeModerationWorkerdTest}`;
  assert.doesNotThrow(() => assertOnlyReviewedNativeModerationTestRegistration(structuredClone(before), reviewed));
  reviewed.scripts['test:publication:pg17'] = publicationPg17Script;
  assert.doesNotThrow(() => assertOnlyReviewedNativeModerationTestRegistration(structuredClone(before), reviewed));
  reviewed.scripts['test:reputation:pg17'] = reputationPg17Script;
  assert.doesNotThrow(() => assertOnlyReviewedNativeModerationTestRegistration(structuredClone(before), reviewed));
  reviewed.scripts['test:text-review'] = textReviewScript;
  assert.doesNotThrow(() => assertOnlyReviewedNativeModerationTestRegistration(structuredClone(before), reviewed));

  for (const [name, command] of [
    ['publication', publicationPg17Script + ' --skip-admission'],
    ['reputation', reputationPg17Script + ' --execute-production-sql'],
    ['text-review', textReviewScript + ' --skip-authorship'],
    ['text-review', textReviewScript + ' scripts/tests/unreviewed.test.mjs'],
    ['unreviewed', 'node scripts/unreviewed.mjs'],
  ]) {
    const changedRunner = structuredClone(reviewed);
    const script = name === 'reputation' ? 'test:reputation:pg17'
      : name === 'text-review' ? 'test:text-review' : 'test:publication:pg17';
    changedRunner.scripts[script] = command;
    assert.throws(() => assertOnlyReviewedNativeModerationTestRegistration(structuredClone(before), changedRunner), assert.AssertionError);
  }

  const unrelatedScript = structuredClone(reviewed);
  unrelatedScript.scripts['marketing:test'] += ' --update-snapshots';
  assert.throws(() => assertOnlyReviewedNativeModerationTestRegistration(structuredClone(before), unrelatedScript), assert.AssertionError);

  const unrelatedDependency = structuredClone(reviewed);
  unrelatedDependency.dependencies.astro = '6.0.0';
  assert.throws(() => assertOnlyReviewedNativeModerationTestRegistration(structuredClone(before), unrelatedDependency), assert.AssertionError);

  const extraTestPath = structuredClone(reviewed);
  extraTestPath.scripts['test:native-architecture'] += ' scripts/tests/unreviewed.test.mjs';
  assert.throws(() => assertOnlyReviewedNativeModerationTestRegistration(structuredClone(before), extraTestPath), assert.AssertionError);
});

test('declaration repair exceptions reject changed bytes and every other homepage dependency path', () => {
  for (const filename of allocatedDeclarationRepairFiles.keys()) {
    assert.doesNotThrow(() => assertAllocatedDeclarationRepair(filename, git('hash-object', `--path=${filename}`, filename)));
    const source = readFileSync(path.join(root, filename), 'utf8') + '\n// synthetic unrelated mutation\n';
    const altered = execFileSync('git', ['hash-object', '--stdin'], { cwd: root, encoding: 'utf8', input: source }).trim();
    assert.throws(() => assertAllocatedDeclarationRepair(filename, altered), assert.AssertionError);
  }
  assert.throws(() => assertAllocatedDeclarationRepair('apps/marketing-site/src/pages/index.astro', allocatedDeclarationRepairFiles.values().next().value), assert.AssertionError);
});

test('allocated Jobs registration rejects missing reordered duplicate extra commands and dependency changes', () => {
  const before = { scripts: { 'test:native-architecture': 'node --test scripts/tests/native-architecture.test.mjs',
    'marketing:test': 'node --test apps/marketing-site/tests/*.test.mjs' }, dependencies: { astro: '5.0.0' } };
  const after = structuredClone(before);
  after.scripts['test:native-architecture'] += ` ${nativeJobsEmailWorkerdTest} ${nativeModerationWorkerdTest} ${allocatedJobsDiagnosticTests} ${allocatedWaitlistInviteTests}`;
  assert.doesNotThrow(() => assertOnlyAllocatedJobsDiagnosticRegistration(structuredClone(before), after));
  for (const prefix of [nativeModerationWorkerdTest, `${nativeModerationWorkerdTest} ${nativeJobsEmailWorkerdTest}`,
    `${nativeJobsEmailWorkerdTest} ${nativeJobsEmailWorkerdTest} ${nativeModerationWorkerdTest}`]) {
    const changed = structuredClone(after);
    changed.scripts['test:native-architecture'] = `${before.scripts['test:native-architecture']} ${prefix} ${allocatedJobsDiagnosticTests} ${allocatedWaitlistInviteTests}`;
    assert.throws(() => assertOnlyAllocatedJobsDiagnosticRegistration(structuredClone(before), changed), assert.AssertionError);
  }
  const paths = allocatedJobsDiagnosticTests.split(' ');
  for (const suffix of ['', paths[0], paths.toReversed().join(' '),
    allocatedJobsDiagnosticTests + ' ' + paths[0], allocatedJobsDiagnosticTests + ' --skip-cleanup',
    allocatedJobsDiagnosticTests + ' scripts/tests/unreviewed.test.mjs',
    `${allocatedJobsDiagnosticTests} ${allocatedWaitlistInviteTests.split(' ')[0]}`,
    `${allocatedJobsDiagnosticTests} ${allocatedWaitlistInviteTests.split(' ').toReversed().join(' ')}`,
    `${allocatedJobsDiagnosticTests} ${allocatedWaitlistInviteTests} ${allocatedWaitlistInviteTests.split(' ')[0]}`,
    `${allocatedJobsDiagnosticTests} ${allocatedWaitlistInviteTests} --skip-cleanup`,
    `${allocatedJobsDiagnosticTests} ${allocatedWaitlistInviteTests} scripts/tests/unreviewed.test.mjs`]) {
    const changed = structuredClone(after);
    changed.scripts['test:native-architecture'] = `${before.scripts['test:native-architecture']} ${nativeJobsEmailWorkerdTest} ${nativeModerationWorkerdTest}${suffix ? ' ' + suffix : ''}`;
    assert.throws(() => assertOnlyAllocatedJobsDiagnosticRegistration(structuredClone(before), changed), assert.AssertionError);
  }
  for (const change of [value => { value.scripts['marketing:test'] += ' --update-snapshots'; },
    value => { value.dependencies.astro = '6.0.0'; }]) {
    const changed = structuredClone(after); change(changed);
    assert.throws(() => assertOnlyAllocatedJobsDiagnosticRegistration(structuredClone(before), changed), assert.AssertionError);
  }
});

test('allocated Jobs pins reject altered historical and unrelated source paths', () => {
  for (const [filename, expected] of allocatedJobsDiagnosticFiles) {
    assert.doesNotThrow(() => assertAllocatedJobsDiagnosticFile(filename, git('hash-object', `--path=${filename}`, filename)));
    const source = readFileSync(path.join(root, filename), 'utf8') + '\n// synthetic unrelated mutation\n';
    const changed = execFileSync('git', ['hash-object', '--stdin'], { cwd: root, encoding: 'utf8', input: source }).trim();
    assert.notEqual(changed, expected);
    assert.throws(() => assertAllocatedJobsDiagnosticFile(filename, changed), assert.AssertionError);
    if (filename === 'apps/lythaus-public-api/src/index.ts') {
      const original = readFileSync(path.join(root, filename), 'utf8').replace(/\r\n/g, '\n')
        .replace(`    const account = await client.query(
      "SELECT id FROM identity.users WHERE id = $1 AND status = 'active' AND deleted_at IS NULL FOR UPDATE",
      [user.userId],
    );
    if (account.rowCount !== 1) throw new Error('authentication_required');
`, '')
        .replace('FROM privacy.retention_rules WHERE user_id = $1 AND content_type = $2`',
          'FROM privacy.retention_rules WHERE user_id = $1 AND content_type = $2 FOR UPDATE`');
      const revertedLockBlob = execFileSync('git', ['hash-object', '--stdin'], { cwd: root, encoding: 'utf8', input: original }).trim();
      assert.equal(revertedLockBlob, '5d58131757ce66f6903a5136513586aaabd98f83');
      for (const previousPublicApiBlob of [
        'fdd3b08c006bd82a1d98a375f4ce609ebae47569',
        '7c6dc8b8b5be42e6aa5c5c35cba3cd5195cdd7f4',
        '4e9704c45fd08066564ee1517140d4cf2194ae12',
        'bc1e0b06df1783e07296c161ad35b4f16becc5cd',
        '10f04efb95e2b05b6d84297fec125be7191efe10',
        revertedLockBlob,
        '9fc28f5402dc45f225cfad71c36980bf063d4d19',
        '36635cfd97bcedcb047bfed4f3c2de3b95a4e70d',
        '5ca637b72d241d89df5178bec6f0f730aafe41cd',
        'c04b83e9fa36f07b8d5807c260e5eb7f82aceb8c',
      ]) {
        assert.notEqual(previousPublicApiBlob, expected, 'Only the exact combined API revision is allocated');
        assert.throws(() => assertAllocatedJobsDiagnosticFile(filename, previousPublicApiBlob), assert.AssertionError);
      }
    }
    if (filename.endsWith('/index.ts')) {
      assert.throws(() => assertAllocatedJobsDiagnosticFile(filename, git('rev-parse', `4b32a00cde7a940ec7fcc4134368bda80d78f699:${filename}`)), assert.AssertionError);
    }
  }
  assert.throws(() => assertAllocatedJobsDiagnosticFile('apps/marketing-site/src/pages/index.astro',
    allocatedJobsDiagnosticFiles.values().next().value), assert.AssertionError);
  assert.throws(() => assertAllocatedJobsDiagnosticFile('apps/lythaus-public-api/src/auth-runtime-policy.ts',
    allocatedJobsDiagnosticFiles.values().next().value), assert.AssertionError);
});

test('monthly Jobs allocation rejects the predecessor and swallowed permission errors', () => {
  const filename = 'apps/lythaus-jobs/src/index.ts';
  const predecessor = '1145049fc3d6d1f5afbf9754c4f8d949245caa70';
  assert.throws(() => assertAllocatedJobsDiagnosticFile(filename, '56f140d6831821b586e0d2ca254adeb0af6df5fd'), assert.AssertionError);
  assert.throws(() => assertAllocatedJobsDiagnosticFile(filename, predecessor), assert.AssertionError);
  const source = readFileSync(path.join(root, filename), 'utf8');
  for (const hook of ['if (isMonthlyPermissionError(error)) return error;', 'if (monthlyResult instanceof Error) throw monthlyResult;']) {
    assert.ok(source.includes(hook));
    const changed = execFileSync('git', ['hash-object', `--path=${filename}`, '--stdin'], {
      cwd: root, encoding: 'utf8', input: source.replace(hook, ''),
    }).trim();
    assert.throws(() => assertAllocatedJobsDiagnosticFile(filename, changed), assert.AssertionError);
  }
});

test('comment entrypoint allocations reject predecessor blobs and unauthorized visibility or revision mutations', () => {
  const cases = [
    ['apps/lythaus-public-api/src/index.ts', 'dbdbd18ee726e3e399e04fbd01c649534729bb4b', [
      ['return privateResponse(request, env, body);', 'return response(request, env, body);', 'getComments'],
      ['AND ${commentNotificationVisibilitySql}', ''],
      ['depth = nestedReplyDepth(parent.rows[0]);', 'depth = 1;'],
    ]],
    ['apps/lythaus-jobs/src/index.ts', '50a6d8c3f4dd73f49db3c68b463a19b8c172ebb9', [
      ['await client.query(commentNotificationRevisionLockQuery, [eventId]);', ''],
      ['notificationType: recipient.rows[0].notification_type,', "notificationType: 'content.comment_received',"],
    ]],
  ];
  for (const [filename, previous, mutations] of cases) {
    const source = readFileSync(path.join(root, filename), 'utf8');
    const current = git('hash-object', `--path=${filename}`, filename);
    assert.doesNotThrow(() => assertAllocatedJobsDiagnosticFile(filename, current));
    assert.notEqual(previous, current);
    assert.throws(() => assertAllocatedJobsDiagnosticFile(filename, previous), assert.AssertionError);
    for (const [before, after, scope] of mutations) {
      const start = scope ? source.indexOf(`async function ${scope}(`) : 0;
      const end = scope ? source.indexOf('\nasync function ', start + 1) : source.length;
      assert.ok(start >= 0 && end > start, 'The mutation scope must identify an existing complete function');
      const target = source.slice(start, end);
      assert.ok(target.includes(before), 'The synthetic mutation must alter an actual reviewed comment hook');
      const changedTarget = target.replace(before, after);
      const changedSource = source.slice(0, start) + changedTarget + source.slice(end);
      if (scope) {
        assert.equal(target.split(before).length, 2, 'The intended function must contain exactly one mutation target');
        assert.ok(changedTarget.includes(after) && !changedTarget.includes(before));
        assert.equal(changedSource.slice(0, start), source.slice(0, start));
        assert.equal(changedSource.slice(start + changedTarget.length), source.slice(end));
      }
      const altered = execFileSync('git', ['hash-object', '--stdin'], {
        cwd: root, encoding: 'utf8', input: changedSource,
      }).trim();
      assert.notEqual(altered, current);
      assert.throws(() => assertAllocatedJobsDiagnosticFile(filename, altered), assert.AssertionError);
    }
  }
});

test('feedback allocation rejects predecessor blobs and missing default-off or privacy hooks', () => {
  const disabledGate = "        if (env.CONTRIBUTION_FEEDBACK_ENABLED !== 'true') {\n"
    + "          return privateResponse(request, env, { error: 'feature_disabled' }, { status: 404 });\n"
    + '        }\n';
  const cases = [
    ['apps/lythaus-public-api/src/index.ts', 'aacfbb522f8387a72db133fa8c5384dcf9d4e2f2', [
      ['remove read default-off gate', disabledGate, 0, 2],
      ['remove write default-off gate', disabledGate, 1, 2],
      ['remove the invite-only address requirement', "if (input.email === undefined) throw new Error('verification_token_invalid');", 0, 1],
    ]],
    ['apps/lythaus-jobs/src/index.ts', '9d192e7f489fd5d0f6db0e010bfcb1dd79c02a12', [
      ['remove deletion hook', 'await purgeContributionFeedback(client, subjectId);', 0, 1],
      ['remove export hook', 'const contributionFeedback = await transaction(this.env.DB_JOBS_FRESH, client => exportContributionFeedback(client, subjectId));', 0, 1],
      ['remove feedback from passport', '...passport, accountActivityMeasurement, contributionFeedback,', 0, 1],
    ]],
  ];
  for (const [filename, previous, mutations] of cases) {
    const source = readFileSync(path.join(root, filename), 'utf8');
    const current = git('hash-object', `--path=${filename}`, filename);
    assert.doesNotThrow(() => assertAllocatedJobsDiagnosticFile(filename, current));
    assert.notEqual(previous, current);
    assert.throws(() => assertAllocatedJobsDiagnosticFile(filename, previous), assert.AssertionError);
    for (const [description, needle, occurrence, expectedCount] of mutations) {
      assert.equal(source.split(needle).length - 1, expectedCount, description);
      let at = -1;
      for (let i = 0; i <= occurrence; i++) at = source.indexOf(needle, at + 1);
      assert.ok(at >= 0, description);
      const mutated = source.slice(0, at) + source.slice(at + needle.length);
      const blob = execFileSync('git', ['hash-object', '--stdin'], {
        cwd: root, encoding: 'utf8', input: mutated,
      }).trim();
      assert.notEqual(blob, current, description);
      assert.throws(() => assertAllocatedJobsDiagnosticFile(filename, blob), assert.AssertionError, description);
    }
  }
});

test('custom feed support retains all other frozen product policy and image recovery bytes', () => {
  const filename = 'apps/lythaus-public-api/src/product-policy.ts';
  let source = readFileSync(path.join(root, filename), 'utf8').replaceAll('\r\n', '\n');
  for (const addition of [
    "import { normalizeSelection, type CustomSelection } from './custom-selection.ts';\n",
    '  filters?: CustomSelection;\n',
    "    if (input.length === 1 && Object.keys(candidate).length === 1 && 'filters' in candidate) {\n" +
      '      return Object.freeze({ filters: normalizeSelection(candidate.filters) });\n' +
      '    }\n',
  ]) source = replaceExactText(source, addition, '', 'custom feed hook');
  const original = execFileSync('git', ['hash-object', '--stdin'], { cwd: root, encoding: 'utf8', input: source }).trim();
  assert.equal(original, '19a483dde1862c72685cd95b846f0e0517c20879');
});

test('image recovery allocation rejects previous and unrelated dependency bytes', () => {
  for (const [filename, expected] of reviewedImageRecoveryFiles) {
    assert.doesNotThrow(() => assertReviewedImageRecoveryFile(filename, git('hash-object', `--path=${filename}`, filename)));
    const previous = git('rev-parse', `d9d50807dd36664cda61b137a25aba8f31017b6f:${filename}`);
    assert.notEqual(previous, expected);
    assert.throws(() => assertReviewedImageRecoveryFile(filename, previous), assert.AssertionError);
    assert.throws(() => assertReviewedImageRecoveryFile(filename, '0'.repeat(40)), assert.AssertionError);
  }
  assert.throws(() => assertReviewedImageRecoveryFile('apps/marketing-site/src/pages/index.astro',
    reviewedImageRecoveryFiles.values().next().value), assert.AssertionError);
  assert.throws(() => assertReviewedImageRecoveryFile('apps/lythaus-public-api/src/auth-runtime-policy.ts',
    reviewedImageRecoveryFiles.values().next().value), assert.AssertionError);
});

test('image-integrity allocation rejects superseded Worker bytes without broadening the diagnostic scope', () => {
  // Exact blob IDs from 489aef297ff0b1a40744504594122c9ebc43930d (both Workers)
  // and fecdd6f6b19ad5ea9dd17afa70e420e6deb147b8 (Jobs); the guard compares IDs,
  // so these superseded PR commits need not survive squash.
  const supersededWorkerBlobs = new Map([
    ['apps/lythaus-jobs/src/index.ts', ['da112b2d2c869251ed48941d31d4ac854bb93fa1', '8a6487ab099287f151fc8594b3b9ff846a9226b7', 'a842e8c3654a26adcaae7c8e72efae3d20102cbb', '7b25af78fc1e227b85d1758b0cb31fd0aec09d24']],
    ['apps/lythaus-public-api/src/index.ts', ['1a231c953f23159e922346760510c8eaee96873a', '7a941be1765e82b5cbf00294b114952ab6ea27a1', '4640957fba06cbecbf8c87640f3d1a52052d1fe4', '6d89caa73ab83ea682a2a9796388d8f2f2ed4833', '811a317d8117a87b98ca3e041e19cd348e75bcd5']],
  ]);
  for (const [filename, superseded] of supersededWorkerBlobs) {
    const current = git('hash-object', `--path=${filename}`, filename);
    assert.doesNotThrow(() => assertAllocatedJobsDiagnosticFile(filename, current));
    for (const blob of superseded) {
      assert.notEqual(blob, current, 'The superseded Worker bytes must differ from the exact allocated review revision');
      assert.throws(() => assertAllocatedJobsDiagnosticFile(filename, blob), assert.AssertionError);
    }
  }
  for (const filename of ['packages/media/src/standard-upload.ts', 'apps/marketing-site/src/pages/index.astro']) {
    assert.throws(() => assertAllocatedJobsDiagnosticFile(filename,
      allocatedJobsDiagnosticFiles.get('apps/lythaus-jobs/src/index.ts')), assert.AssertionError);
  }
});

test('image-integrity rejection survives a fresh squashed checkout', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'lythaus-image-integrity-squash-'));
  const environment = { ...process.env };
  for (const name of ['NODE_TEST_CONTEXT', 'GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_INDEX_FILE',
    'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES']) delete environment[name];
  const fixtureGit = (...args) => execFileSync('git', args, { cwd: directory, env: environment, encoding: 'utf8' }).trim();
  try {
    fixtureGit('init', '--quiet');
    const testPath = 'apps/marketing-site/tests/homepage-protection.test.mjs';
    for (const filename of ['.gitattributes', testPath, 'apps/lythaus-jobs/src/index.ts', 'apps/lythaus-public-api/src/index.ts']) {
      mkdirSync(path.dirname(path.join(directory, filename)), { recursive: true });
      copyFileSync(path.join(root, filename), path.join(directory, filename));
    }
    fixtureGit('add', '.');
    fixtureGit('-c', 'user.name=Lythaus synthetic fixture', '-c', 'user.email=fixture@example.invalid',
      '-c', 'core.hooksPath=/dev/null', 'commit', '--quiet', '--no-gpg-sign', '-m', 'Synthetic squash');
    assert.equal(fixtureGit('rev-list', '--all', '--count'), '1');
    for (const revision of ['489aef297ff0b1a40744504594122c9ebc43930d', 'fecdd6f6b19ad5ea9dd17afa70e420e6deb147b8']) {
      const historical = spawnSync('git', ['cat-file', '-e', `${revision}^{commit}`], { cwd: directory, env: environment });
      assert.equal(historical.error, undefined);
      assert.notEqual(historical.status, 0, 'The squash fixture must contain no superseded PR commits');
    }
    const name = 'image-integrity allocation rejects superseded Worker bytes without broadening the diagnostic scope';
    const result = spawnSync(process.execPath, ['--test', '--test-reporter=tap', `--test-name-pattern=^${name}$`, testPath],
      { cwd: directory, env: environment, encoding: 'utf8', timeout: 10_000 });
    assert.equal(result.error, undefined);
    assert.equal(result.status, 0, `${result.stdout ?? ''}${result.stderr ?? ''}`);
    assert.match(result.stdout, new RegExp(`ok \\d+ - ${name}\\r?\\n`));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('reviewed reputation exception rejects changed bytes, historical bytes and every other dependency path', () => {
  for (const filename of reviewedReputationRepairFiles.keys()) {
    assert.doesNotThrow(() => assertReviewedReputationRepair(filename, git('hash-object', `--path=${filename}`, filename)));
    const source = readFileSync(path.join(root, filename), 'utf8') + '\n// synthetic unrelated mutation\n';
    const altered = execFileSync('git', ['hash-object', '--stdin'], { cwd: root, encoding: 'utf8', input: source }).trim();
    assert.throws(() => assertReviewedReputationRepair(filename, altered), assert.AssertionError);
    assert.throws(() => assertReviewedReputationRepair(filename, git('rev-parse', `${baselineSha}:${filename}`)), assert.AssertionError);
  }
  assert.throws(() => assertReviewedReputationRepair('apps/marketing-site/src/pages/index.astro', reviewedReputationRepairFiles.values().next().value), assert.AssertionError);
});

test('feed read exceptions reject changed bytes, old blobs, and every other homepage dependency path', () => {
  for (const filename of reviewedFeedReadFiles.keys()) {
    assert.doesNotThrow(() => assertReviewedFeedReadFile(filename, git('hash-object', `--path=${filename}`, filename)));
    const source = readFileSync(path.join(root, filename), 'utf8') + '\n// synthetic unrelated mutation\n';
    const altered = execFileSync('git', ['hash-object', '--stdin'], { cwd: root, encoding: 'utf8', input: source }).trim();
    assert.throws(() => assertReviewedFeedReadFile(filename, altered), assert.AssertionError);
    assert.throws(() => assertReviewedFeedReadFile(filename, git('rev-parse', `${baselineSha}:${filename}`)), assert.AssertionError);
  }
  for (const filename of ['apps/marketing-site/src/pages/index.astro', 'apps/lythaus-public-api/src/index.ts']) {
    assert.throws(() => assertReviewedFeedReadFile(filename, reviewedFeedReadFiles.values().next().value), assert.AssertionError);
  }
});

test('upstream integration preserves homepage rendering inputs and waitlist route dispatch', () => {
  assert.deepEqual(
    git('diff', '--name-only', baselineSha, upstreamBaselineSha, '--', 'apps/marketing-site', 'package-lock.json').split('\n').filter(Boolean),
    [],
  );
  const before = JSON.parse(git('show', `${baselineSha}:package.json`));
  const after = JSON.parse(git('show', `${upstreamBaselineSha}:package.json`));
  const changedScripts = Object.keys({ ...before.scripts, ...after.scripts }).filter(key => before.scripts[key] !== after.scripts[key]);
  assert.deepEqual(changedScripts.sort(), ['openapi:bundle', 'test:authenticity-cpu-orchestration', 'test:authenticity-private-alpha'].sort());
  delete before.scripts;
  delete after.scripts;
  assert.deepEqual(after, before, 'Upstream must not change homepage dependencies');
  const waitlistLines = revision => git('show', `${revision}:apps/lythaus-public-api/src/index.ts`).split('\n').filter(line => /waitlist/i.test(line));
  assert.deepEqual(waitlistLines(upstreamBaselineSha), waitlistLines(baselineSha));
  assert.deepEqual(upstreamProtectedPaths.filter(filename => filename.startsWith('apps/marketing-site/')), []);
});

test('secondary presentation does not add a homepage interceptor', () => {
  for (const filename of ['src/middleware.ts', 'src/middleware.js', 'src/pages/index.html', 'src/pages/index.ts', '.env', '.env.local', '.env.production', '.env.production.local']) {
    const relative = `apps/marketing-site/${filename}`;
    assert.equal(existsSync(path.join(root, relative)), false, `Unreviewed homepage interceptor or environment override: ${relative}`);
  }
});
