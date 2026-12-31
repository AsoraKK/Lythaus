import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { classifyHomepageChanges, HOMEPAGE_RELEASE, classifyLighthouseChanges, LIGHTHOUSE_RELEASE, classifyPresentationChanges, classifyStaticToolchainChanges, parseRawChanges, STATIC_TOOLCHAIN_RELEASE,
  verifyMarketingArtifact, verifyPresentationScope } from '../ci/marketing-presentation-scope.mjs';
import { artifactDigest, assembleLighthousePresentation, assertCandidateBound, assertCleanBuildInputs, assertSnapshotUnchanged, canonicalMarketingProject,
  readPublicSurfaces, rollbackMarketing, verifyRestoredPublicSurfaces, verifyServedMemberSite, verifyServedSignupBundle } from '../ci/marketing-presentation-deployment.mjs';
import { verifyMarketingReleaseEvidence } from '../ci/marketing-presentation-evidence.mjs';

const base = '2961ad91f9ad62ff3276f87195b0a7a821b559e1';
const candidate = 'bbff8874a46b98fe1fa6e328b3399777c20b87f5';
const raw = () => execFileSync('git', ['diff', '--no-ext-diff', '--no-renames', '--no-abbrev', '--raw', '-z', base, candidate, '--']);
const blob = (side, name) => execFileSync('git', ['show', `${side === 'base' ? base : candidate}:${name}`]);
const account = 'e5b7ae46e04698f507b7e4b3d4ef1af0', projectId = 'd91f8bb3-fd6b-4a9b-b308-f400fdd9e460';
const beforeId = '11111111-1111-4111-8111-111111111111', newId = '22222222-2222-4222-8222-222222222222';
const project = (commitSha, deploymentId) => ({ success: true, result: { id: projectId, name: 'lythaus-marketing', production_branch: 'main',
  canonical_deployment: { id: deploymentId, project_id: projectId, project_name: 'lythaus-marketing', environment: 'production',
    url: `https://${deploymentId.slice(0, 8)}.lythaus-marketing.pages.dev`, latest_stage: { status: 'success' },
    deployment_trigger: { metadata: { branch: 'main', commit_dirty: false, commit_hash: commitSha } } } } });
const before = canonicalMarketingProject(project(base, beforeId)), next = canonicalMarketingProject(project(candidate, newId));

test('the invitation homepage requires the reviewed build and exact active Pages deployment', () => {
  const release = HOMEPAGE_RELEASE;
  const current = { commitSha: release.baseSha, deploymentId: release.baselineDeploymentId };
  const scope = { status: 'MEMBER_HOMEPAGE_ONLY' };
  const inventory = { sha256: release.artifactSha256, fileCount: release.fileCount };
  verifyMarketingArtifact(scope, current, inventory);
  for (const [claim, deployment, files] of [
    [scope, before, inventory], [scope, { ...current, deploymentId: newId }, inventory],
    [{ status: 'PRESENTATION_ONLY' }, current, inventory],
    [scope, current, { ...inventory, sha256: '0'.repeat(64) }],
    [scope, current, { ...inventory, fileCount: release.fileCount + 1 }],
  ]) assert.throws(() => verifyMarketingArtifact(claim, deployment, files), /marketing_qualified_artifact_mismatch/);
  const change = { name: 'apps/marketing-site/src/pages/index.astro', status: 'M', oldMode: '100644', newMode: '100644' };
  assert.throws(() => classifyHomepageChanges([change], () => Buffer.from('altered')), /marketing_homepage_inputs_changed/);
});

test('a stale homepage, missing invitation redirect or third-party redirect blocks release', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'member-home-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, 'index.html'), 'new homepage');
  for (const mode of ['ok', 'wrong home', 'open signup', 'external']) {
    const visited = new Set();
    const verify = () => verifyServedMemberSite(next, root, {
      assertCurrent: async () => {}, sleep: async () => {},
      fetchImpl: async (value, options) => {
        const url = new URL(value);
        assert.equal(options.redirect, 'manual');
        assert.notEqual(url.hostname, 'app.lythaus.co');
        visited.add(url.origin);
        if (url.hostname === 'www.lythaus.co')
          return Response.redirect((mode === 'external' ? 'https://other.invalid' : 'https://lythaus.co') + url.pathname, 301);
        if (url.pathname === '/') return new Response(mode === 'wrong home' ? 'other' : 'new homepage');
        if (mode === 'open signup' && url.pathname === '/signup') return new Response('register');
        return Response.redirect('https://app.lythaus.co' + (url.pathname === '/sign-in' ? '/login' : '/invite'), 302);
      },
    });
    if (mode === 'ok') {
      await verify();
      assert.deepEqual(visited, new Set([next.deploymentUrl, 'https://lythaus.co', 'https://www.lythaus.co']));
    } else await assert.rejects(verify, /marketing_(served_homepage_unverified|public_route_invalid|invitation_redirect_invalid)/);
  }
});

test('the static toolchain exception accepts only the reviewed Astro manifests', () => {
  const approved = {
    'apps/marketing-site/package.json': { base: '89abec1eefd8c09b36a8cc7cf9ba2e3d8c3970feb67d6b112d88375f7fde19ff',
      candidate: 'd6d77f7fb2aba5bf1929f422b9f035a211afdbef358e69e8e6e8ac8e9e181490' },
    'apps/marketing-site/package-lock.json': { base: 'e2433286fe599edf2ceec9d83825b2f607a8d943266bf10d28a6a1ac29f43b6d',
      candidate: 'ec454e19511f32c76e205d26f7965df5248256167a8e520c0060aa16954b123c' },
  };
  const rows = Object.keys(approved).map(name => ({ name, status: 'M', newMode: '100644', oldMode: '100644' }));
  const readHash = (side, name) => approved[name][side];
  const scoped = classifyStaticToolchainChanges([...rows, { name: 'apps/lythaus-admin-api/src/index.ts' }], readHash);
  assert.equal(scoped.status, 'STATIC_TOOLCHAIN_ONLY');
  assert.equal(scoped.repositoryChangeCount, 3);
  assert.deepEqual(scoped.changes, Object.keys(approved).sort());
  for (const name of ['apps/marketing-site/src/pages/signup.astro', 'apps/marketing-site/src/pages/index.astro',
    'apps/marketing-site/functions/worker.js', 'apps/marketing-site/public/_headers', 'design/tokens.json',
    'packages/contracts/src/password-policy.ts', '.env.production']) {
    assert.throws(() => classifyStaticToolchainChanges([...rows, { name }], readHash), /marketing_toolchain_input_set_changed/);
  }
  assert.throws(() => classifyStaticToolchainChanges(rows, () => '00'), /marketing_toolchain_input_unapproved/);
});

test('the Astro release binds the exact serving deployment and all output bytes', () => {
  const expected = STATIC_TOOLCHAIN_RELEASE, scope = { status: 'STATIC_TOOLCHAIN_ONLY' };
  const current = { commitSha: expected.baseSha, deploymentId: expected.baselineDeploymentId };
  const inventory = { sha256: expected.artifactSha256, fileCount: expected.fileCount };
  verifyMarketingArtifact(scope, current, inventory);
  for (const [releaseScope, deployment, files] of [
    [{ status: 'PRESENTATION_ONLY' }, current, inventory], [scope, { ...current, deploymentId: newId }, inventory],
    [scope, { ...current, commitSha: candidate }, inventory], [scope, current, { ...inventory, fileCount: 61 }],
    [scope, current, { ...inventory, sha256: expected.baselineArtifactSha256 }],
  ]) assert.throws(() => verifyMarketingArtifact(releaseScope, deployment, files), /marketing_qualified_artifact_mismatch/);
});

test('the Lighthouse presentation keeps the deployed signup journey and rejects the unassembled build', t => {
  const expected = LIGHTHOUSE_RELEASE, scope = { status: 'LIGHTHOUSE_PRESENTATION_ONLY' };
  const current = { commitSha: expected.baseSha, deploymentId: expected.baselineDeploymentId };
  const inventory = { sha256: expected.artifactSha256, fileCount: expected.fileCount };
  verifyMarketingArtifact(scope, current, inventory);
  assert.deepEqual(expected.files, ['index.html', 'about/index.html', 'pricing/index.html', 'features/index.html',
    'art/eddystone.svg', 'art/stormy-petrel.svg', '_astro/index.B6K0oU0y.css']);
  for (const [kind, deployment, files] of [
    [{ status: 'PRESENTATION_ONLY' }, current, inventory], [scope, { ...current, deploymentId: newId }, inventory],
    [scope, { ...current, commitSha: candidate }, inventory], [scope, current, { ...inventory, fileCount: 64 }],
    [scope, current, { ...inventory, sha256: expected.buildSha256 }],
  ]) assert.throws(() => verifyMarketingArtifact(kind, deployment, files), /marketing_qualified_artifact_mismatch/);
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'marketing-unverified-'));
  t.after(() => fs.rmSync(fixture, { recursive: true, force: true }));
  fs.writeFileSync(path.join(fixture, 'index.html'), 'unreviewed');
  const output = path.join(fixture, 'output');
  assert.throws(() => assembleLighthousePresentation(fixture, fixture, output), /marketing_lighthouse_build_mismatch/);
  assert.equal(fs.existsSync(output), false);
  const row = { name: 'web/wordmark-light.js', status: 'A', oldMode: '000000', newMode: '100644' };
  assert.throws(() => classifyLighthouseChanges([row], () => 'other'), /marketing_lighthouse_inputs_changed/);
  assert.throws(() => classifyLighthouseChanges([{ ...row, newMode: '120000' }], () => ''), /marketing_lighthouse_input_unapproved/);
});

test('actual deployed-to-main comparison admits only the reviewed presentation bytes', () => {
  const result = verifyPresentationScope(base, candidate);
  assert.equal(result.status, 'PRESENTATION_ONLY'); assert.equal(result.recovery, 'NOT_APPLICABLE');
  assert.equal(result.changes.length, 11); assert.ok(result.changes.includes('apps/marketing-site/src/pages/index.astro'));
});

test('immutable Pages and both public hosts must serve the exact candidate signup module and bytes', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'marketing-served-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'signup')); fs.mkdirSync(path.join(root, '_astro'));
  const script = '/_astro/signup.candidate.js', html = `<script type="module" src="${script}"></script>`;
  fs.writeFileSync(path.join(root, 'signup/index.html'), html);
  fs.writeFileSync(path.join(root, script), 'candidate bytes');
  const seen = [];
  function read(mode) {
    return async (value, options) => {
      assert.equal(options.redirect, 'manual');
      const url = new URL(value); seen.push(url.hostname);
      if (url.hostname === 'www.lythaus.co') return Response.redirect((mode === 'other host' ? 'https://example.invalid' : 'https://lythaus.co') + url.pathname, 301);
      const wrong = url.hostname === 'lythaus.co';
      return new Response(url.pathname === '/signup/' ? (wrong && mode === 'stale page' ? '<p>prior</p>' : html)
        : (wrong && mode === 'stale script' ? 'stale bytes' : 'candidate bytes'));
    };
  }
  const options = mode => ({ fetchImpl: read(mode), assertCurrent: async () => {}, sleep: () => assert.fail('Should not retry') });
  const result = await verifyServedSignupBundle(next, root, options('current'));
  assert.equal(result.resource, script);
  for (const host of [new URL(next.deploymentUrl).hostname, 'lythaus.co', 'www.lythaus.co']) assert.ok(seen.includes(host));
  for (const mode of ['stale page', 'stale script', 'other host']) {
    await assert.rejects(verifyServedSignupBundle(next, root, options(mode)), /marketing_(?:served_bundle_unverified|public_route_invalid)/);
  }
});

test('bounded propagation requires the same canonical candidate and the known prior module before a public-host retry', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'marketing-propagation-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'signup')); fs.mkdirSync(path.join(root, '_astro'));
  const resource = '/_astro/signup.current.js', priorResource = '/_astro/signup.prior.js';
  const html = url => `<script type="module" src="${url}"></script>`;
  fs.writeFileSync(path.join(root, 'signup/index.html'), html(resource));
  fs.writeFileSync(path.join(root, resource), 'candidate');
  const baseline = { resource: priorResource, sha256: createHash('sha256').update('previous').digest('hex') };
  for (const mode of ['previous then current', 'candidate then missing asset', 'always previous', 'unknown prior bytes',
    'wrong bytes at candidate URL', 'unrecognized markup', 'immutable changed', 'canonical changed',
    'canonical changed after reads', 'empty module response']) {
    let round = 1, boundChecks = 0, evidence;
    const options = {
      baseline, sleep: async () => { round++; }, record: item => { evidence = item; },
      assertCurrent: async () => {
        boundChecks++;
        if ((mode === 'canonical changed' && boundChecks === 3) || (mode === 'canonical changed after reads' && boundChecks === 2))
          throw new Error('marketing_candidate_not_current');
      },
      fetchImpl: async value => {
        const url = new URL(value);
        if (url.hostname === 'www.lythaus.co') return Response.redirect('https://lythaus.co' + url.pathname, 301);
        const immutable = url.origin === next.deploymentUrl;
        const delayed = !immutable && (mode === 'always previous' || round === 1);
        if (url.pathname === '/signup/') {
          if (mode === 'immutable changed' && immutable) return new Response(html(priorResource));
          if (delayed && mode === 'unrecognized markup') return new Response(html('/_astro/signup.unknown.js'));
          return new Response(html(delayed && mode !== 'candidate then missing asset' ? priorResource : resource));
        }
        if (url.pathname === priorResource) return new Response(mode === 'unknown prior bytes' ? 'unexpected' : 'previous');
        assert.equal(url.pathname, resource);
        if (delayed && mode === 'wrong bytes at candidate URL') return new Response('previous');
        if (delayed && mode === 'empty module response') return new Response(null, { status: 204 });
        return delayed ? new Response('not found', { status: 404 }) : new Response('candidate');
      },
    };
    if (['previous then current', 'candidate then missing asset'].includes(mode)) {
      const result = await verifyServedSignupBundle(next, root, options);
      assert.equal(result.attempts.length, 2);
      assert.equal(boundChecks, 4);
      assert.ok(result.attempts.every(item => item.canonicalBefore && item.canonicalAfter));
      assert.equal(result.attempts[0].observations[2].page.redirect, 'canonical_apex');
      assert.equal(result.attempts[0].observations[2].bundle.status, 404);
      if (mode === 'previous then current') assert.equal(result.attempts[0].observations[1].previousBundle.sha256, baseline.sha256);
      assert.equal(result.attempts[1].observations[1].bundle.sha256, result.sha256);
    } else {
      await assert.rejects(verifyServedSignupBundle(next, root, options), /marketing_(?:served_bundle_unverified|candidate_not_current)/, mode);
      assert.equal(evidence.attempts.length, mode === 'always previous' ? 7 : 1, mode);
      if (mode === 'canonical changed after reads') assert.equal(evidence.attempts[0].canonicalAfter, false);
    }
  }
});

for (const name of ['package-lock.json', 'apps/marketing-site/package.json', 'tools/marketing/astro-cache-policy/index.cjs',
  'packages/contracts/src/password-policy.ts', 'apps/marketing-site/src/scripts/auth-request.ts',
  'apps/marketing-site/public/_headers', 'apps/marketing-site/public/_redirects',
  'apps/marketing-site/functions/api.js', 'apps/marketing-site/public/_worker.js', 'unclassified/input.txt']) {
  test(`unreviewed dependency, auth, header, redirect or function blocks: ${name}`, () => {
    const changes = parseRawChanges(raw()); changes.push({ name, status: 'M', oldMode: '100644', newMode: '100644' });
    assert.throws(() => classifyPresentationChanges(changes, blob), /marketing_scope_unapproved/);
  });
}

test('a form or script change hidden inside an otherwise allowed source file blocks', () => {
  const changes = parseRawChanges(raw());
  assert.throws(() => classifyPresentationChanges(changes, (side, name) => name.endsWith('/index.astro') && side === 'candidate'
    ? Buffer.from('changed form behavior') : blob(side, name)), /marketing_presentation_bytes_changed/);
});

test('a CI change beyond the reviewed additional test blocks', () => {
  const changes = parseRawChanges(raw());
  changes.push({ name: '.github/workflows/ci.yml', status: 'M', oldMode: '100644', newMode: '100644' });
  assert.throws(() => classifyPresentationChanges(changes, (side, name) => name === '.github/workflows/ci.yml'
    ? Buffer.from(side === 'base' ? 'original security checks' : 'security checks removed') : blob(side, name)), /marketing_ci_change_unapproved/);
});

test('incomplete, renamed, duplicate, nonregular and nonancestor scope fails closed', () => {
  const changes = parseRawChanges(raw());
  assert.throws(() => classifyPresentationChanges(changes.slice(1), blob), /marketing_reviewed_presentation_incomplete/);
  assert.throws(() => classifyPresentationChanges([...changes, changes[0]], blob), /marketing_diff_duplicate/);
  assert.throws(() => parseRawChanges(Buffer.from(':100644 100644 ' + 'a'.repeat(40) + ' ' + 'b'.repeat(40) + ' R\0a\0b\0')), /marketing_diff_incomplete/);
  assert.throws(() => classifyPresentationChanges(changes.map((x, i) => i ? x : { ...x, newMode: '120000' }), blob), /marketing_scope_unapproved/);
  assert.throws(() => verifyPresentationScope(candidate, base), /marketing_deployed_commit_not_ancestor/);
});

test('only the exact production project and clean successful canonical deployment qualify', () => {
  for (const mutate of [x => { x.result.id = 'other'; }, x => { x.result.canonical_deployment.environment = 'preview'; },
    x => { x.result.canonical_deployment.latest_stage.status = 'active'; }, x => { x.result.canonical_deployment.deployment_trigger.metadata.commit_dirty = true; },
    x => { x.result.canonical_deployment.deployment_trigger.metadata.branch = 'other'; }, x => { x.result.canonical_deployment.url = 'https://evil.example'; }]) {
    const payload = structuredClone(project(base, beforeId)); mutate(payload);
    assert.throws(() => canonicalMarketingProject(payload), /marketing_canonical_deployment_unverified/);
  }
  assert.throws(() => assertSnapshotUnchanged(before, next), /marketing_deployment_changed_since_scope/);
  assert.throws(() => assertCandidateBound(before, null, next, candidate), /marketing_candidate_not_current/);
});

test('artifact digest binds names and bytes and refuses symlinks', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'marketing-artifact-')); t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, 'index.html'), 'first'); const a = artifactDigest(root);
  fs.writeFileSync(path.join(root, 'index.html'), 'second'); assert.notEqual(artifactDigest(root).sha256, a.sha256);
  fs.symlinkSync('index.html', path.join(root, 'link')); assert.throws(() => artifactDigest(root), /marketing_artifact_symlink_refused/);
});

test('build inputs must match the checked-out commit, including ignored untracked sources', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'marketing-checkout-')); t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-C', root, ...args], { stdio: 'ignore' });
  git('init'); fs.mkdirSync(path.join(root, 'apps/marketing-site/src'), { recursive: true });
  fs.writeFileSync(path.join(root, '.gitignore'), '*.local\n');
  const file = path.join(root, 'apps/marketing-site/src/index.js'); fs.writeFileSync(file, 'original');
  git('add', '.'); git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-m', 'fixture');
  assert.doesNotThrow(() => assertCleanBuildInputs(root));
  fs.writeFileSync(file, 'changed'); assert.throws(() => assertCleanBuildInputs(root), /marketing_tracked_build_input_modified/);
  fs.writeFileSync(file, 'original'); fs.writeFileSync(path.join(root, 'apps/marketing-site/.env.local'), 'untracked');
  assert.throws(() => assertCleanBuildInputs(root), /marketing_untracked_build_input_refused/);
});

function mockFetch(sequence, posts) {
  return async (url, options = {}) => {
    if (options.method === 'POST') { posts.push(url); const item = sequence.shift(); if (item instanceof Error) throw item; return item; }
    const item = sequence.shift(); if (item instanceof Error) throw item; return item;
  };
}
const json = value => Response.json(value);
test('rollback mutates only the bound marketing target once, then verifies provider readback', async () => {
  const posts = [], sequence = [json(project(candidate, newId)), json({ success: true }), json(project(candidate, newId)), json(project(base, beforeId))];
  const result = await rollbackMarketing({ before, candidate: next, releaseSha: candidate, token: 'synthetic', account,
    fetchImpl: mockFetch(sequence, posts), sleep: async () => {} });
  assert.equal(result.status, 'ROLLED_BACK_PROVIDER_READBACK'); assert.equal(posts.length, 1);
  assert.match(posts[0], new RegExp(`/pages/projects/lythaus-marketing/deployments/${beforeId}/rollback$`));
});

test('rollback rejects a different deployment with the baseline SHA or URL', async () => {
  const otherId = '33333333-3333-4333-8333-333333333333';
  for (const changed of [project(base, otherId), (() => {
    const sameId = project(base, beforeId);
    sameId.result.canonical_deployment.url = 'https://different.lythaus-marketing.pages.dev';
    return sameId;
  })()]) {
    const posts = [], sequence = [json(project(candidate, newId)), json({ success: true }), json(changed)];
    await assert.rejects(() => rollbackMarketing({ before, candidate: next, releaseSha: candidate, token: 'synthetic', account,
      fetchImpl: mockFetch(sequence, posts), sleep: async () => {} }), /marketing_deployment_changed_since_scope/);
    assert.equal(posts.length, 1);
  }
});

test('unchanged, replaced or uncertain deployment never causes a blind rollback', async () => {
  let posts = [];
  const untouched = await rollbackMarketing({ before, candidate: next, releaseSha: candidate, token: 'synthetic', account,
    fetchImpl: mockFetch([json(project(base, beforeId))], posts) });
  assert.equal(untouched.status, 'BASELINE_UNCHANGED'); assert.equal(posts.length, 0);
  posts = [];
  await assert.rejects(() => rollbackMarketing({ before, candidate: null, releaseSha: candidate, token: 'synthetic', account,
    fetchImpl: () => { throw new Error('provider must not be contacted'); } }), /marketing_candidate_unbound_no_rollback/);
  assert.equal(posts.length, 0);
  posts = [];
  await assert.rejects(() => rollbackMarketing({ before, candidate: next, releaseSha: candidate, token: 'synthetic', account,
    fetchImpl: mockFetch([json(project(candidate, newId)), new Error('unknown POST outcome')], posts) }), /unknown POST outcome/);
  assert.equal(posts.length, 1);
});

test('rollback compares both whole documents, routes and headers against the bound baseline', async () => {
  const plain = '1f81887c49b5d295114d1a77a831395a91d4b4a3ed2779a2d8f2c97cf26da734';
  const withBeacon = 'a22a814e7aa7564c20ff0299337ae557a0ca3c2269d32cbadf872a8960eb64d2';
  const baseline = { ...before, deploymentId: STATIC_TOOLCHAIN_RELEASE.baselineDeploymentId,
    commitSha: STATIC_TOOLCHAIN_RELEASE.baseSha };
  const rows = hash => ['https://lythaus.co', 'https://www.lythaus.co'].map(origin => ({
    origin, finalUrl: 'https://lythaus.co/', headers: { 'x-frame-options': 'DENY' }, bodySha256: hash,
  }));
  async function verify(previous, expected, observed) {
    let reads = 0, checks = 0;
    const records = [];
    await verifyRestoredPublicSurfaces(previous, expected, {
      assertCurrent: async () => { checks++; }, sleep: async () => {},
      readSurfaces: async () => observed[Math.min(reads++, observed.length - 1)],
      record: attempts => records.push(attempts.at(-1).surfaces),
    });
    assert.equal(checks, 2 * reads);
    assert.equal(records.length, reads);
    return reads;
  }
  assert.equal(await verify(baseline, rows(plain), [rows(withBeacon)]), 1);
  assert.equal(await verify(baseline, rows(withBeacon), [rows('f'.repeat(64)), rows(plain)]), 2);
  assert.equal(await verify(before, rows(plain), [rows(plain)]), 1);
  for (const changed of [rows('f'.repeat(64)), rows(withBeacon).reverse(), rows(withBeacon).slice(1),
    rows(withBeacon).map(row => ({ ...row, finalUrl: 'https://www.lythaus.co/' })),
    rows(withBeacon).map(row => ({ ...row, headers: { 'x-frame-options': 'SAMEORIGIN' } }))]) {
    await assert.rejects(() => verify(baseline, rows(plain), [changed]), /marketing_rollback_surface_unverified/);
  }
  await assert.rejects(() => verify({ ...baseline, commitSha: candidate }, rows(plain), [rows(withBeacon)]), /unverified/);
  await assert.rejects(() => verify({ ...baseline, deploymentId: newId }, rows(plain), [rows(withBeacon)]), /unverified/);
  let checks = 0;
  await assert.rejects(() => verifyRestoredPublicSurfaces(baseline, rows(plain), {
    assertCurrent: async () => { if (++checks === 2) throw Error('deployment changed'); },
    readSurfaces: async () => rows(plain), record: () => {},
  }), /deployment changed/);
});

test('public surface evidence requires both canonical hosts, headers and waitlist form', async () => {
  const headers = { 'content-security-policy': "default-src 'self'", 'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY', 'referrer-policy': 'strict-origin-when-cross-origin', 'strict-transport-security': 'max-age=300' };
  const response = url => ({ status: 200, url, headers: new Headers(headers), arrayBuffer: async () => Buffer.from('<form data-waitlist>') });
  assert.equal((await readPublicSurfaces(async url => response(url))).length, 2);
  await assert.rejects(() => readPublicSurfaces(async url => ({ ...response(url), headers: new Headers() })), /marketing_public_headers_invalid/);
});

test('exact-SHA CI and security checks are required without retrying a denied read', async () => {
  const repo = new URL('https://github.com/AsoraKK/Lythaus/').pathname.replace(/^\/|\/$/g, '');
  const env = { RELEASE_SHA: candidate, GITHUB_REPOSITORY: repo, GH_TOKEN: 'synthetic', CI_RUN_ID: '1',
    CODEQL_RUN_ID: '2', DEPENDENCY_REVIEW_RUN_ID: '3', SECRET_SCAN_RUN_ID: '4', HISTORICAL_RECONCILIATION_RUN_ID: '5' };
  const names = ['CI', 'CodeQL', 'Dependency review', 'Native secret scan', 'Historical branch reconciliation'];
  let calls = 0;
  const fetchImpl = async url => { const id = Number(url.split('/').at(-1)); calls++;
    return json({ id, name: names[id - 1], head_sha: candidate, conclusion: 'success', status: 'completed', repository: { id: 1010752912 } }); };
  assert.equal((await verifyMarketingReleaseEvidence({ env, fetchImpl })).length, 5); assert.equal(calls, 5);
  calls = 0;
  await assert.rejects(() => verifyMarketingReleaseEvidence({ env, fetchImpl: async () => { calls++; return new Response('', { status: 401 }); } }),
    /marketing_release_evidence_http_401/);
  assert.equal(calls, 1);
  await assert.rejects(() => verifyMarketingReleaseEvidence({ env, fetchImpl: async () => json({ id: 1, name: 'CI',
    head_sha: base, conclusion: 'success', status: 'completed', repository: { id: 1010752912 } }) }), /exact release SHA/);
  await assert.rejects(() => verifyMarketingReleaseEvidence({ env: { ...env, GITHUB_REPOSITORY: 'other/Lythaus' },
    fetchImpl: () => { throw new Error('unexpected request'); } }), /marketing_release_evidence_context_invalid/);
});

test('separate workflow preserves full-stack recovery and has no skip input', () => {
  const standalone = fs.readFileSync('.github/workflows/deploy-marketing-presentation.yml', 'utf8');
  const original = fs.readFileSync('.github/workflows/deploy-marketing.yml', 'utf8');
  assert.match(standalone, /environment: production/); assert.match(standalone, /marketing-presentation-evidence/);
  assert.match(standalone, /marketing-presentation-deployment\.mjs scope/); assert.match(standalone, /databaseRecovery:\"NOT_APPLICABLE\"/);
  assert.doesNotMatch(standalone, /workflow_call:|skip_recovery|OWNER_TESTING_RECOVERY_EXCEPTION|PLANETSCALE_API_TOKEN/);
  assert.match(standalone, /PUBLIC_API_BASE_URL: https:\/\/app\.lythaus\.co/);
  assert.ok(standalone.indexOf('package-member') > standalone.indexOf('validate-marketing-output'));
  assert.match(standalone, /MARKETING_FIXTURE_DIR:[\s\S]*node node_modules\/wrangler\/bin\/wrangler\.js pages deploy/);
  assert.match(standalone, /marketing-presentation-deployment\.mjs verify-served/);
  assert.match(original, /Require fresh recovery before production Pages activation/);
  assert.match(original, /verify-production-recovery-readiness\.mjs/);
});
