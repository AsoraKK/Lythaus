import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

// These are the reviewed before/after bytes of the opening correction. A new
// presentation change requires its own review and an updated policy.
const PRESENTATION = Object.freeze({
  'apps/marketing-site/src/components/OpeningWordmark.astro': ['6e15db293c2c5b8b29ee7390aaf876e2bb5da005d08aa731b4681015c404f254', '447925dfdab28a24159de096af635c823f54ac8a022d12a35b559b98e45e51ce'],
  'apps/marketing-site/src/pages/index.astro': ['14f14fa6fb1e261ca4a069afee4b51426c8b14fd011060118133511742ed7085', '39dac5e56a1bbd1e6868fabb9784dd059ec00006959d9382e43e9ef9819152bd'],
  'apps/marketing-site/src/scripts/home-opening.js': ['cfe89352da44b0a5d23827b17e00e5bb54a545ac49b3ee72c287a3a17f9c47c8', 'b780d09c79146b6361a9cb124bf26792c26bb9e570e96d0fdf18f8874da0c9da'],
  'apps/marketing-site/src/styles/home-opening.css': ['6018d8dcf0f1df04627919361be846f385db84b2191f6abb0b5078cef3175b0c', '6d20a78cff287acfed4b23263c8fd84cc6fb4249501b43c9b519effd37a840ab'],
  'apps/marketing-site/src/styles/home-polish.css': ['ae846e1e2a5912251813d468097b228532bdf99c14e427e3b0e03461315509e6', '645408b00e4fc70aad271525d91997fd85f172495245481cfb587872aad98aed'],
});
const REVIEWED_NON_BUILD = Object.freeze({
  'apps/marketing-site/tests/home-opening-raster.test.mjs': 'A',
  'apps/marketing-site/tests/home-opening-state.test.mjs': 'A',
  'apps/marketing-site/tests/home-opening.browser.mjs': 'M',
  'apps/marketing-site/tests/homepage-protection.test.mjs': 'M',
  'apps/marketing-site/tests/homepage-waitlist.test.mjs': 'M',
  'docs/design-system/four-colour-contract.md': 'M',
  '.github/workflows/ci.yml': 'M',
  '.github/workflows/deploy-marketing-presentation.yml': 'A',
  'scripts/ci/marketing-presentation-scope.mjs': 'A',
  'scripts/ci/marketing-presentation-deployment.mjs': 'A',
  'scripts/ci/marketing-presentation-evidence.mjs': 'A',
  'scripts/tests/marketing-presentation-release.test.mjs': 'A',
  'scripts/tests/marketing-presentation-live.browser.mjs': 'A',
});
const sha = value => /^[a-f0-9]{40}$/.test(value ?? '');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const git = (...args) => execFileSync('git', args, { maxBuffer: 8 * 1024 * 1024 });

// These inventories were built with the production public API origin and Turnstile site key.
// The previous artifact is deployed on the immutable marketing Pages URL. Any new output needs review.
export const STATIC_TOOLCHAIN_RELEASE = Object.freeze({
  baseSha: '23c607268b20102dc7014f0a0ceaf8511f9df7ed',
  baselineDeploymentId: 'e3c87a09-5c8e-4713-ad7d-7be8b926e41e',
  baselineArtifactSha256: 'f1fd277470b9e8a34ccd8845e13913050b4aa5ebeff93a43c6cc1d433879f1a5',
  artifactSha256: 'a08614ad2ecfd86bff907fca2f5e2be736959901a0ef567a8b031da4b4828963',
  fileCount: 62,
});
const STATIC_TOOLCHAIN_INPUTS = Object.freeze({
  'apps/marketing-site/package.json': ['89abec1eefd8c09b36a8cc7cf9ba2e3d8c3970feb67d6b112d88375f7fde19ff', 'd6d77f7fb2aba5bf1929f422b9f035a211afdbef358e69e8e6e8ac8e9e181490'],
  'apps/marketing-site/package-lock.json': ['e2433286fe599edf2ceec9d83825b2f607a8d943266bf10d28a6a1ac29f43b6d', 'ec454e19511f32c76e205d26f7965df5248256167a8e520c0060aa16954b123c'],
});

export function classifyStaticToolchainChanges(changes, readHash) {
  const inputs = changes.filter(({ name }) => !name.startsWith('apps/marketing-site/tests/')
    && /^(?:apps\/marketing-site\/|design\/|assets\/(?:brand|fonts)\/|tools\/marketing\/|packages\/contracts\/src\/|\.env(?:\.|$)|\.npmrc$)/u.test(name));
  if (inputs.length !== Object.keys(STATIC_TOOLCHAIN_INPUTS).length || new Set(inputs.map(row => row.name)).size !== inputs.length)
    throw new Error('marketing_toolchain_input_set_changed');
  for (const row of inputs) {
    const hashes = STATIC_TOOLCHAIN_INPUTS[row.name];
    if (!hashes || row.status !== 'M' || row.oldMode !== '100644' || row.newMode !== '100644'
      || readHash('base', row.name) !== hashes[0] || readHash('candidate', row.name) !== hashes[1])
      throw new Error('marketing_toolchain_input_unapproved');
  }
  return { status: 'STATIC_TOOLCHAIN_ONLY', recovery: 'NOT_APPLICABLE', changes: inputs.map(row => row.name).sort(),
    repositoryChangeCount: changes.length, qualification: STATIC_TOOLCHAIN_RELEASE };
}

// This release keeps the live account journey. Only the seven public files
// listed below are taken from the candidate build. Keep the old hashed CSS
// for clients still using a cached homepage.
export const LIGHTHOUSE_RELEASE = Object.freeze({
  baseSha: '152ac6f1d5d0d8176a30c156740079636c0e6e56',
  baselineDeploymentId: '09498bfe-fbbe-4d13-920d-2c789e85d961',
  baselineArtifactSha256: STATIC_TOOLCHAIN_RELEASE.artifactSha256,
  inputsSha256: '8e2ddd6be2dbbf8d8b991a9edd3ee902015f72a1eb10a43553a40f01abc35358',
  buildSha256: '156de37db15a7f4db63464851311f67b16cf50ae9d8a233ed77235d111e948cd',
  artifactSha256: 'e5530dff5ad4087c72f36a07d49f1ec659306b15e7ad1a85b362b4bdd3ba19ae',
  fileCount: 65,
  files: Object.freeze(['index.html', 'about/index.html', 'pricing/index.html', 'features/index.html',
    'art/eddystone.svg', 'art/stormy-petrel.svg', '_astro/index.B6K0oU0y.css']),
});

// The member release already serves the invitation-only site. These inputs
// include the intervening owner-contact contract and the shared packager.
// The 58-file packaged inventory changes only index.html.
export const HOMEPAGE_RELEASE = Object.freeze({
  baseSha: '23e7bcce3c24c0b0e8f19280793ec2e21f18d1d5',
  baselineDeploymentId: 'ba8edde0-1f1e-4666-8bce-c36cbd94ee73',
  baselineHomepageSha256: '18b3dd58c3395510b49ec7a831e0afc2e1bac11e647b132e6911f5204fdb5733',
  inputsSha256: '13b31529846c7c639669c6fa91b6b293b770323959d59af240315b440e178557',
  artifactSha256: '8dbb0842c1ed857b86225e80fdd66f478a4976f7b2f852587f5feb8bbbdec081',
  fileCount: 58,
});

export function classifyLighthouseChanges(changes, readBlob) {
  return classifyReviewedBuild(changes, readBlob, LIGHTHOUSE_RELEASE, 'LIGHTHOUSE_PRESENTATION_ONLY');
}

export function classifyHomepageChanges(changes, readBlob) {
  return classifyReviewedBuild(changes, readBlob, HOMEPAGE_RELEASE, 'MEMBER_HOMEPAGE_ONLY');
}

function classifyReviewedBuild(changes, readBlob, release, status) {
  const inputs = changes.filter(({ name }) => !name.startsWith('apps/marketing-site/tests/')
    && /^(?:apps\/marketing-site\/|scripts\/member-release\/marketing\.mjs$|web\/wordmark-|design\/|assets\/(?:brand|fonts)\/|tools\/marketing\/|packages\/contracts\/src\/|\.env(?:\.|$)|\.npmrc$)/u.test(name));
  // Bind both revisions, names, modes and change types in Git's diff order.
  const inventory = inputs.map(({ name, status, oldMode, newMode }) => {
    if (!['M', 'A'].includes(status) || newMode !== '100644' || oldMode !== (status === 'A' ? '000000' : '100644'))
      throw new Error('marketing_lighthouse_input_unapproved');
    return [name, status, oldMode, newMode, status === 'A' ? null : hash(readBlob('base', name)), hash(readBlob('candidate', name))];
  });
  if (hash(JSON.stringify(inventory)) !== release.inputsSha256)
    throw new Error(release === HOMEPAGE_RELEASE ? 'marketing_homepage_inputs_changed' : 'marketing_lighthouse_inputs_changed');
  return { status, recovery: 'NOT_APPLICABLE', changes: inputs.map(row => row.name),
    repositoryChangeCount: changes.length, qualification: release };
}

export function verifyMarketingArtifact(scope, before, inventory) {
  for (const [status, release] of [
    ['MEMBER_HOMEPAGE_ONLY', HOMEPAGE_RELEASE],
    ['LIGHTHOUSE_PRESENTATION_ONLY', LIGHTHOUSE_RELEASE],
    ['STATIC_TOOLCHAIN_ONLY', STATIC_TOOLCHAIN_RELEASE],
  ]) {
    if (before.commitSha !== release.baseSha && scope.status !== status) continue;
    if (scope.status !== status || before.commitSha !== release.baseSha
      || before.deploymentId !== release.baselineDeploymentId
      || inventory.sha256 !== release.artifactSha256 || inventory.fileCount !== release.fileCount)
      throw new Error('marketing_qualified_artifact_mismatch');
    return;
  }
  if (scope.status !== 'PRESENTATION_ONLY') throw new Error('marketing_qualified_artifact_mismatch');
}

export function parseRawChanges(bytes) {
  const entries = bytes.toString('utf8').split('\0');
  if (entries.pop() !== '' || entries.length % 2) throw new Error('marketing_diff_incomplete');
  const changes = [];
  for (let i = 0; i < entries.length; i += 2) {
    const match = /^:(\d{6}) (\d{6}) ([a-f0-9]{40}) ([a-f0-9]{40}) ([A-Z])$/.exec(entries[i]);
    const name = entries[i + 1];
    if (!match || !/^[A-Za-z0-9._/-]+$/.test(name) || name.includes('..')) throw new Error('marketing_diff_invalid');
    changes.push({ oldMode: match[1], newMode: match[2], oldId: match[3], newId: match[4], status: match[5], name });
  }
  if (new Set(changes.map(row => row.name)).size !== changes.length) throw new Error('marketing_diff_duplicate');
  return changes;
}

export function classifyPresentationChanges(changes, readBlob) {
  if (!Array.isArray(changes) || new Set(changes.map(row => row.name)).size !== changes.length)
    throw new Error('marketing_diff_duplicate');
  const found = new Set();
  for (const row of changes) {
    const approved = PRESENTATION[row.name];
    const expectedStatus = approved ? 'M' : REVIEWED_NON_BUILD[row.name];
    if (!expectedStatus || row.status !== expectedStatus
      || row.newMode !== '100644' || row.oldMode !== (row.status === 'A' ? '000000' : '100644')) {
      throw new Error(`marketing_scope_unapproved:${row.name}`);
    }
    if (approved) {
      if (hash(readBlob('base', row.name)) !== approved[0] || hash(readBlob('candidate', row.name)) !== approved[1])
        throw new Error(`marketing_presentation_bytes_changed:${row.name}`);
      found.add(row.name);
    }
    if (row.name === '.github/workflows/ci.yml') {
      const old = readBlob('base', row.name).toString('utf8');
      const current = readBlob('candidate', row.name).toString('utf8');
      const anchor = '      - name: Reject retired provider dependencies\n        run: node scripts/validate-no-retired-provider-dependencies.mjs\n';
      const addition = '      - name: Validate marketing presentation release boundary\n        run: node --test scripts/tests/marketing-presentation-release.test.mjs\n';
      if (old.split(anchor).length !== 2 || current !== old.replace(anchor, anchor + addition))
        throw new Error('marketing_ci_change_unapproved');
    }
  }
  if (found.size !== Object.keys(PRESENTATION).length) throw new Error('marketing_reviewed_presentation_incomplete');
  return Object.freeze({ status: 'PRESENTATION_ONLY', recovery: 'NOT_APPLICABLE', changes: changes.map(row => row.name).sort() });
}

export function verifyPresentationScope(baseSha, candidateSha) {
  if (!sha(baseSha) || !sha(candidateSha) || baseSha === candidateSha) throw new Error('marketing_commit_identity_invalid');
  try { git('merge-base', '--is-ancestor', baseSha, candidateSha); }
  catch { throw new Error('marketing_deployed_commit_not_ancestor'); }
  const changes = parseRawChanges(git('diff', '--no-ext-diff', '--no-renames', '--no-abbrev', '--raw', '-z', baseSha, candidateSha, '--'));
  const readBlob = (side, name) => git('show', `${side === 'base' ? baseSha : candidateSha}:${name}`);
  const classified = baseSha === HOMEPAGE_RELEASE.baseSha
    ? classifyHomepageChanges(changes, readBlob)
    : baseSha === LIGHTHOUSE_RELEASE.baseSha
    ? classifyLighthouseChanges(changes, readBlob)
    : baseSha === STATIC_TOOLCHAIN_RELEASE.baseSha
    ? classifyStaticToolchainChanges(changes, (side, name) => hash(readBlob(side, name)))
    : classifyPresentationChanges(changes, readBlob);
  return { schemaVersion: 1, baseSha, candidateSha, ...classified };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { console.log(JSON.stringify(verifyPresentationScope(process.argv[2], process.argv[3]))); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
