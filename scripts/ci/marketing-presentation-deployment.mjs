import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { packageMemberMarketing } from '../member-release/marketing.mjs';
import { HOMEPAGE_RELEASE, LIGHTHOUSE_RELEASE, STATIC_TOOLCHAIN_RELEASE, verifyMarketingArtifact, verifyPresentationScope } from './marketing-presentation-scope.mjs';

const ACCOUNT = 'e5b7ae46e04698f507b7e4b3d4ef1af0';
const PROJECT = 'lythaus-marketing';
const PROJECT_ID = 'd91f8bb3-fd6b-4a9b-b308-f400fdd9e460';
const sha = value => /^[a-f0-9]{40}$/.test(value ?? '');
const digest = value => createHash('sha256').update(value).digest('hex');
const encode = value => `${JSON.stringify(value, null, 2)}\n`;
const endpoint = `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/pages/projects/${PROJECT}`;

export function canonicalMarketingProject(payload) {
  const project = payload?.result, deployment = project?.canonical_deployment;
  const metadata = deployment?.deployment_trigger?.metadata;
  if (payload?.success !== true || project?.id !== PROJECT_ID || project?.name !== PROJECT
    || project?.production_branch !== 'main' || deployment?.project_id !== PROJECT_ID
    || deployment?.project_name !== PROJECT || deployment?.environment !== 'production'
    || deployment?.latest_stage?.status !== 'success' || metadata?.branch !== 'main'
    || metadata?.commit_dirty !== false || !sha(metadata?.commit_hash)
    || !/^[a-f0-9-]{36}$/i.test(deployment?.id ?? '') || typeof deployment?.url !== 'string'
    || !/^https:\/\/[a-z0-9-]+\.lythaus-marketing\.pages\.dev$/i.test(deployment.url)) {
    throw new Error('marketing_canonical_deployment_unverified');
  }
  return { project: PROJECT, projectId: PROJECT_ID, branch: 'main', deploymentId: deployment.id,
    commitSha: metadata.commit_hash, deploymentUrl: deployment.url };
}

export async function readCanonical({ token, account = ACCOUNT, fetchImpl = fetch }) {
  if (account !== ACCOUNT || typeof token !== 'string' || !token) throw new Error('marketing_provider_identity_invalid');
  const response = await fetchImpl(endpoint, { method: 'GET', redirect: 'error', signal: AbortSignal.timeout(15000),
    headers: { authorization: `Bearer ${token}`, accept: 'application/json' } });
  if (!response.ok || response.redirected) throw new Error(`marketing_provider_read_failed_http_${response.status}`);
  return canonicalMarketingProject(await response.json());
}

export function artifactDigest(root) {
  const files = [];
  const walk = (directory, relative = '') => {
    for (const name of fs.readdirSync(directory).sort()) {
      if (!name || name === '.' || name === '..' || /[\x00-\x1f\x7f]/.test(name)) throw new Error('marketing_artifact_name_invalid');
      const file = path.join(directory, name), subpath = relative ? `${relative}/${name}` : name;
      const stat = fs.lstatSync(file);
      if (stat.isSymbolicLink()) throw new Error('marketing_artifact_symlink_refused');
      if (stat.isDirectory()) walk(file, subpath);
      else if (stat.isFile()) files.push({ path: subpath, size: stat.size, sha256: digest(fs.readFileSync(file)) });
      else throw new Error('marketing_artifact_entry_invalid');
    }
  };
  walk(root);
  if (!files.length || files.length > 10000) throw new Error('marketing_artifact_inventory_invalid');
  return { sha256: digest(encode(files)), fileCount: files.length };
}

export function assembleLighthousePresentation(baseline, candidate, output) {
  if (artifactDigest(baseline).sha256 !== LIGHTHOUSE_RELEASE.baselineArtifactSha256
    || artifactDigest(candidate).sha256 !== LIGHTHOUSE_RELEASE.buildSha256)
    throw new Error('marketing_lighthouse_build_mismatch');
  fs.mkdirSync(output);
  fs.cpSync(baseline, output, { recursive: true });
  for (const name of LIGHTHOUSE_RELEASE.files) {
    const target = path.join(output, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(candidate, name), target);
  }
  if (artifactDigest(output).sha256 !== LIGHTHOUSE_RELEASE.artifactSha256)
    throw new Error('marketing_qualified_artifact_mismatch');
}

export function assertCleanBuildInputs(cwd = process.cwd()) {
  try {
    execFileSync('git', ['diff', '--quiet', 'HEAD', '--'], { cwd });
    execFileSync('git', ['diff', '--cached', '--quiet', 'HEAD', '--'], { cwd });
  } catch { throw new Error('marketing_tracked_build_input_modified'); }
  const paths = ['apps/marketing-site', 'scripts/member-release/marketing.mjs', 'design', 'assets/brand', 'assets/fonts', 'tools/marketing',
    'packages/contracts/src', 'web/wordmark-light.js', 'web/wordmark-scene.svg',
    '.env', '.env.local', '.env.production', '.env.production.local', '.npmrc'];
  const untracked = execFileSync('git', ['ls-files', '--others', '-z', '--', ...paths], { cwd, maxBuffer: 8 * 1024 * 1024 })
    .toString('utf8').split('\0').filter(Boolean)
    .filter(file => !/^apps\/marketing-site\/(?:node_modules|dist|\.astro)\//.test(file));
  if (untracked.length) throw new Error('marketing_untracked_build_input_refused');
}

function assertStoredDeployment(value) {
  if (!value || value.project !== PROJECT || value.projectId !== PROJECT_ID || value.branch !== 'main'
    || !sha(value.commitSha) || !/^[a-f0-9-]{36}$/i.test(value.deploymentId ?? '')
    || !/^https:\/\/[a-z0-9-]+\.lythaus-marketing\.pages\.dev$/i.test(value.deploymentUrl ?? ''))
    throw new Error('marketing_stored_deployment_invalid');
}

export function assertSnapshotUnchanged(before, current) {
  assertStoredDeployment(before); assertStoredDeployment(current);
  if (before.deploymentId !== current.deploymentId
    || before.commitSha !== current.commitSha || before.deploymentUrl !== current.deploymentUrl)
    throw new Error('marketing_deployment_changed_since_scope');
}

export function assertCandidateBound(before, candidate, current, releaseSha) {
  assertStoredDeployment(before); assertStoredDeployment(current);
  if (!candidate) throw new Error('marketing_candidate_not_current');
  assertStoredDeployment(candidate);
  if (candidate.commitSha !== releaseSha
    || candidate.deploymentId === before.deploymentId || candidate.deploymentId !== current.deploymentId
    || candidate.commitSha !== current.commitSha || candidate.deploymentUrl !== current.deploymentUrl)
    throw new Error('marketing_candidate_not_current');
}

export async function readPublicSurfaces(fetchImpl = fetch) {
  const rows = [];
  for (const origin of ['https://lythaus.co', 'https://www.lythaus.co']) {
    const response = await fetchImpl(`${origin}/`, { redirect: 'follow', signal: AbortSignal.timeout(30000) });
    const final = new URL(response.url);
    if (response.status !== 200 || final.protocol !== 'https:' || !['lythaus.co', 'www.lythaus.co'].includes(final.hostname)
      || final.pathname !== '/' || final.search || final.hash) throw new Error('marketing_public_route_invalid');
    const headers = Object.fromEntries(['content-security-policy', 'x-content-type-options', 'x-frame-options',
      'referrer-policy', 'strict-transport-security'].map(name => [name, response.headers.get(name)]));
    if (!headers['content-security-policy'] || headers['x-content-type-options']?.toLowerCase() !== 'nosniff'
      || headers['x-frame-options']?.toLowerCase() !== 'deny' || !headers['referrer-policy']
      || !headers['strict-transport-security']) throw new Error('marketing_public_headers_invalid');
    const body = Buffer.from(await response.arrayBuffer());
    if (body.length === 0 || body.length > 2 * 1024 * 1024 || !body.includes(Buffer.from('data-waitlist')))
      throw new Error('marketing_public_form_missing');
    rows.push({ origin, finalUrl: response.url, headers, bodySha256: digest(body) });
  }
  return rows;
}

// These two entire HTML documents differ only by the zone's 367-byte analytics
// insertion immediately before </body> on the qualified rollback deployment.
const rollbackHomepage = new Set([
  '1f81887c49b5d295114d1a77a831395a91d4b4a3ed2779a2d8f2c97cf26da734',
  'a22a814e7aa7564c20ff0299337ae557a0ca3c2269d32cbadf872a8960eb64d2',
]);

export async function verifyRestoredPublicSurfaces(before, expected, {
  assertCurrent, readSurfaces = readPublicSurfaces, record,
  sleep = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds)),
}) {
  const origins = ['https://lythaus.co', 'https://www.lythaus.co'];
  const hasBothHosts = rows => Array.isArray(rows) && rows.length === origins.length
    && rows.every((row, i) => row.origin === origins[i]);
  if (!hasBothHosts(expected)) throw new Error('marketing_rollback_snapshot_invalid');
  const qualified = before.deploymentId === STATIC_TOOLCHAIN_RELEASE.baselineDeploymentId
    && before.commitSha === STATIC_TOOLCHAIN_RELEASE.baseSha;
  const observations = [];
  for (const delay of [0, 5000, 15000]) {
    if (delay) await sleep(delay);
    await assertCurrent();
    const observed = await readSurfaces();
    observations.push({ observedAt: new Date().toISOString(), surfaces: observed });
    record(observations);
    await assertCurrent();
    if (hasBothHosts(observed) && observed.every((row, i) => {
      const prior = expected[i];
      const recognized = qualified && rollbackHomepage.has(prior.bodySha256) && rollbackHomepage.has(row.bodySha256);
      return encode(prior) === encode(recognized ? { ...row, bodySha256: prior.bodySha256 } : row);
    })) return;
  }
  throw new Error('marketing_rollback_surface_unverified');
}

// The previous signup module was verified on the immutable deployment bound by STATIC_TOOLCHAIN_RELEASE.
const previousSignup = Object.freeze({
  resource: '/_astro/signup.astro_astro_type_script_index_0_lang.B-KXfGgn.js',
  sha256: '77eeee3fff728fded891b45dd47fa82afa9598f595ddcfb59275411135b7a40b',
});

export async function verifyServedSignupBundle(candidate, artifactDir, {
  assertCurrent, record = () => {}, baseline = previousSignup, fetchImpl = fetch,
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)),
}) {
  assertStoredDeployment(candidate);
  const signup = fs.readFileSync(path.join(artifactDir, 'signup/index.html'), 'utf8');
  const scriptPattern = /<script type="module" src="(\/_astro\/signup\.[\w.-]+\.js)">/g;
  const scripts = [...signup.matchAll(scriptPattern)];
  if (scripts.length !== 1) throw new Error('marketing_signup_bundle_unidentified');
  const resource = scripts[0][1];
  const expected = digest(fs.readFileSync(path.join(artifactDir, resource)));
  const hosts = [candidate.deploymentUrl, 'https://lythaus.co', 'https://www.lythaus.co'];
  const deadline = AbortSignal.timeout(180000);
  async function get(origin, route) {
    const options = { redirect: 'manual', signal: AbortSignal.any([deadline, AbortSignal.timeout(10000)]) };
    const evidence = { status: null, redirectStatus: null, redirect: null };
    try {
      let response = await fetchImpl(origin + route, options);
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        evidence.redirectStatus = response.status;
        evidence.status = response.status;
        evidence.redirect = 'unexpected';
        const location = response.headers.get('location');
        if (origin !== 'https://www.lythaus.co' || response.status === 303 || !location
          || new URL(location, origin).href !== 'https://lythaus.co' + route) return { evidence };
        evidence.redirect = 'canonical_apex';
        response = await fetchImpl('https://lythaus.co' + route, options);
      }
      evidence.status = response.status;
      if (response.status !== 200) return { evidence };
      const bytes = Buffer.from(await response.arrayBuffer());
      evidence.sha256 = digest(bytes);
      return { evidence, bytes };
    } catch {
      evidence.readFailed = true;
      return { evidence };
    }
  }
  async function observe(origin) {
    const [page, bundle] = await Promise.all([get(origin, '/signup/'), get(origin, resource)]);
    const matches = page.bytes ? [...page.bytes.toString('utf8').matchAll(scriptPattern)] : [];
    const reference = matches.length === 1 ? matches[0][1] : null;
    page.evidence.version = !page.bytes ? 'unavailable' : reference === resource ? 'candidate'
      : reference === baseline.resource ? 'baseline' : 'unknown';
    bundle.evidence.version = !bundle.bytes ? 'unavailable' : bundle.evidence.sha256 === expected ? 'candidate' : 'unknown';
    const result = { origin, page: page.evidence, bundle: bundle.evidence };
    if (page.evidence.version === 'baseline') {
      const previous = await get(origin, baseline.resource);
      result.previousBundle = { ...previous.evidence, version: previous.evidence.sha256 === baseline.sha256 ? 'baseline' : 'unknown' };
    }
    return result;
  }
  const delays = [0, 5000, 10000, 15000, 30000, 30000, 30000];
  const attempts = [];
  for (const delay of delays) {
    if (delay) await sleep(delay);
    if (deadline.aborted) break;
    await assertCurrent();
    const observations = await Promise.all(hosts.map(observe));
    const attempt = { observedAt: new Date().toISOString(), canonicalBefore: true, canonicalAfter: false, observations };
    attempts.push(attempt);
    const receipt = { deploymentId: candidate.deploymentId, sourceSha: candidate.commitSha, hosts, resource, sha256: expected, baseline, attempts };
    try { await assertCurrent(); attempt.canonicalAfter = true; }
    finally { record(receipt); }
    if (observations.every(row => row.page.version === 'candidate' && row.bundle.version === 'candidate')) return receipt;
    if (observations.some(row => [row.page, row.bundle, row.previousBundle].some(result => result?.redirect === 'unexpected')))
      throw new Error('marketing_public_route_invalid');
    const immutable = observations[0];
    if (immutable.page.version !== 'candidate' || immutable.bundle.version !== 'candidate') break;
    // Only the verified prior module on a public host or a missing new asset can be propagation.
    if (!observations.slice(1).every(row =>
      (row.page.version === 'candidate' || (row.page.version === 'baseline' && row.previousBundle?.version === 'baseline'))
      && (row.bundle.version === 'candidate' || row.bundle.status === 404))) break;
  }
  throw new Error('marketing_served_bundle_unverified');
}

// The invitation site has no marketing signup bundle. Verify the actual
// published documents and redirects without following any link into the app.
export async function verifyServedMemberSite(candidate, artifactDir, {
  assertCurrent, record = () => {}, fetchImpl = fetch,
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)),
}) {
  assertStoredDeployment(candidate);
  const expected = digest(fs.readFileSync(path.join(artifactDir, 'index.html')));
  const hosts = [candidate.deploymentUrl, 'https://lythaus.co', 'https://www.lythaus.co'];
  const attempts = [];
  async function get(origin, route) {
    const options = { redirect: 'manual', signal: AbortSignal.timeout(15000) };
    const response = await fetchImpl(origin + route, options);
    if (origin !== hosts[2]) return response;
    if (![301, 308].includes(response.status) || response.headers.get('location') !== hosts[1] + route)
      throw new Error('marketing_public_route_invalid');
    return fetchImpl(hosts[1] + route, options);
  }
  async function observe(origin) {
    const home = await get(origin, '/');
    if (home.status !== 200) throw new Error('marketing_public_route_invalid');
    const sha256 = digest(Buffer.from(await home.arrayBuffer()));
    for (const [route, target] of [['/signup', '/invite'], ['/invite', '/invite'], ['/sign-in', '/login']]) {
      const response = await get(origin, route);
      if (response.status !== 302 || response.headers.get('location') !== 'https://app.lythaus.co' + target)
        throw new Error('marketing_invitation_redirect_invalid');
    }
    return { origin, sha256, accountRedirects: 'PASS' };
  }
  for (const delay of [0, 5000, 15000, 30000]) {
    if (delay) await sleep(delay);
    await assertCurrent();
    const observations = await Promise.all(hosts.map(observe));
    await assertCurrent();
    attempts.push(observations);
    record({ expected, attempts });
    if (observations.every(row => row.sha256 === expected)) return;
    if (observations[0].sha256 !== expected || observations.some(row =>
      row.sha256 !== expected && row.sha256 !== HOMEPAGE_RELEASE.baselineHomepageSha256)) break;
  }
  throw new Error('marketing_served_homepage_unverified');
}

export async function rollbackMarketing({ before, candidate, releaseSha, token, account = ACCOUNT, fetchImpl = fetch,
  sleep = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds)) }) {
  if (!candidate) throw new Error('marketing_candidate_unbound_no_rollback');
  const current = await readCanonical({ token, account, fetchImpl });
  if (before.deploymentId === current.deploymentId && before.commitSha === current.commitSha) {
    assertSnapshotUnchanged(before, current);
    return { status: 'BASELINE_UNCHANGED', before };
  }
  assertCandidateBound(before, candidate, current, releaseSha);
  const response = await fetchImpl(`${endpoint}/deployments/${encodeURIComponent(before.deploymentId)}/rollback`, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
    headers: { authorization: `Bearer ${token}`, accept: 'application/json', 'content-type': 'application/json' },
  });
  if (!response.ok || response.redirected || (await response.json())?.success !== true)
    throw new Error('marketing_rollback_unacknowledged_no_retry');
  for (let attempt = 0; attempt < 6; attempt++) {
    const restored = await readCanonical({ token, account, fetchImpl });
    if (restored.commitSha === before.commitSha || restored.deploymentId === before.deploymentId
      || restored.deploymentUrl === before.deploymentUrl) {
      assertSnapshotUnchanged(before, restored);
      return { status: 'ROLLED_BACK_PROVIDER_READBACK', before, restored };
    }
    assertCandidateBound(before, candidate, restored, releaseSha);
    if (attempt < 5) await sleep(2000);
  }
  throw new Error('marketing_rollback_readback_unverified');
}

async function main() {
  const operation = process.argv[2], directory = process.env.MARKETING_RELEASE_DIR;
  const releaseSha = process.env.RELEASE_SHA ?? '', token = process.env.CLOUDFLARE_API_TOKEN ?? '';
  const account = process.env.CLOUDFLARE_ACCOUNT_ID ?? '', artifact = 'apps/marketing-site/dist';
  if (!directory || !path.isAbsolute(directory) || !sha(releaseSha)) throw new Error('marketing_release_context_invalid');
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const file = name => path.join(directory, `${name}.json`);
  const read = name => JSON.parse(fs.readFileSync(file(name), 'utf8'));
  const write = (name, value) => fs.writeFileSync(file(name), encode(value), { mode: 0o600 });
  if (operation === 'snapshot') write('before', await readCanonical({ token, account }));
  else if (operation === 'snapshot-surface') write('before-surface', await readPublicSurfaces());
  else if (operation === 'scope') {
    assertCleanBuildInputs();
    const before = read('before'), scope = verifyPresentationScope(before.commitSha, releaseSha);
    write('scope', { ...scope, baselineDeploymentId: before.deploymentId });
  } else if (operation === 'package-member') {
    const before = read('before'), scope = read('scope');
    if (scope.status !== 'MEMBER_HOMEPAGE_ONLY' || scope.candidateSha !== releaseSha
      || before.commitSha !== HOMEPAGE_RELEASE.baseSha || before.deploymentId !== HOMEPAGE_RELEASE.baselineDeploymentId)
      throw new Error('marketing_scope_binding_invalid');
    packageMemberMarketing(process.argv[3], artifact, process.env.PUBLIC_TURNSTILE_SITE_KEY);
  } else if (operation === 'assemble') {
    const before = read('before'), scope = read('scope');
    if (scope.status !== 'LIGHTHOUSE_PRESENTATION_ONLY' || scope.candidateSha !== releaseSha
      || before.commitSha !== LIGHTHOUSE_RELEASE.baseSha || before.deploymentId !== LIGHTHOUSE_RELEASE.baselineDeploymentId)
      throw new Error('marketing_scope_binding_invalid');
    assembleLighthousePresentation(process.argv[3], process.argv[4], artifact);
  } else if (operation === 'artifact') {
    assertCleanBuildInputs();
    const before = read('before'), scope = read('scope');
    if (scope.candidateSha !== releaseSha || scope.baseSha !== before.commitSha
      || scope.baselineDeploymentId !== before.deploymentId)
      throw new Error('marketing_scope_binding_invalid');
    const inventory = artifactDigest(artifact);
    verifyMarketingArtifact(scope, before, inventory);
    write('artifact', { releaseSha, baselineDeploymentId: before.deploymentId, scopeSha256: digest(encode(scope)),
      ...inventory, databaseRecovery: 'NOT_APPLICABLE' });
  } else if (operation === 'predeploy') {
    assertCleanBuildInputs();
    const before = read('before'), scope = read('scope'), expected = read('artifact');
    const inventory = artifactDigest(artifact);
    verifyMarketingArtifact(scope, before, inventory);
    if (scope.candidateSha !== releaseSha || expected.releaseSha !== releaseSha
      || expected.baselineDeploymentId !== before.deploymentId || expected.scopeSha256 !== digest(encode(scope))
      || expected.sha256 !== inventory.sha256) throw new Error('marketing_artifact_binding_invalid');
    assertSnapshotUnchanged(before, await readCanonical({ token, account }));
  } else if (operation === 'bind') {
    const before = read('before'), candidate = await readCanonical({ token, account });
    if (candidate.commitSha !== releaseSha || candidate.deploymentId === before.deploymentId
      || candidate.deploymentUrl !== process.env.MARKETING_DEPLOYMENT_URL) throw new Error('marketing_candidate_binding_invalid');
    write('candidate', candidate);
  } else if (operation === 'verify-served') {
    const { status } = read('scope');
    if (['MEMBER_HOMEPAGE_ONLY', 'STATIC_TOOLCHAIN_ONLY', 'LIGHTHOUSE_PRESENTATION_ONLY'].includes(status)) {
      const before = read('before'), candidate = read('candidate');
      const verify = status === 'MEMBER_HOMEPAGE_ONLY' ? verifyServedMemberSite : verifyServedSignupBundle;
      await verify(candidate, artifact, {
        assertCurrent: async () => assertCandidateBound(before, candidate, await readCanonical({ token, account }), releaseSha),
        record: receipt => write('served-bundle', receipt),
      });
    }
  } else if (operation === 'verify-current') {
    const before = read('before'), candidate = read('candidate');
    assertCandidateBound(before, candidate, await readCanonical({ token, account }), releaseSha);
    const expected = read('artifact');
    if (expected.releaseSha !== releaseSha || expected.sha256 !== artifactDigest(artifact).sha256)
      throw new Error('marketing_artifact_binding_invalid');
  } else if (operation === 'rollback') {
    const before = read('before'), candidate = fs.existsSync(file('candidate')) ? read('candidate') : null;
    try { write('rollback', await rollbackMarketing({ before, candidate, releaseSha, token, account })); }
    catch (error) {
      const blocker = /^marketing_[a-z0-9_]+$/.test(error.message ?? '') ? error.message : 'marketing_rollback_unknown_outcome';
      write('rollback', { status: 'BLOCKED_OR_UNCERTAIN', blocker });
      throw error;
    }
  } else if (operation === 'verify-rollback-surface') {
    const rollback = read('rollback');
    if (!['BASELINE_UNCHANGED', 'ROLLED_BACK_PROVIDER_READBACK'].includes(rollback.status)) throw new Error('marketing_rollback_surface_unverified');
    const before = read('before');
    await verifyRestoredPublicSurfaces(before, read('before-surface'), {
      assertCurrent: async () => assertSnapshotUnchanged(before, await readCanonical({ token, account })),
      record: observations => write('rollback-surfaces', observations),
    });
    write('rollback', { ...rollback, status: rollback.status === 'BASELINE_UNCHANGED'
      ? 'BASELINE_UNCHANGED_AND_SURFACES_VERIFIED' : 'ROLLED_BACK_AND_SURFACES_VERIFIED' });
  } else throw new Error('marketing_operation_invalid');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
