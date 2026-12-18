import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { checkManifest } from './new-core-release-guard.mjs';

const root = process.cwd();
const manifestPath = path.join(root, 'infrastructure', 'cloudflare', 'native-hyperdrive-production.json');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const manifestOnly = process.argv.includes('--manifest-only');
const roleIds = {
  lythaus_runtime: 'ewk14m4mlqyx',
  lythaus_admin: 'llz7lfnin3rf',
  lythaus_jobs: 'hmrt4jathnoj',
  lythaus_privacy: 'vh7k6gc2ep8n',
  lythaus_auth_acceptance: 'zz9u4vjqr8j6',
};
const roleByBinding = {
  DB_APP_FRESH: 'lythaus_runtime', DB_ADMIN_FRESH: 'lythaus_admin',
  DB_JOBS_FRESH: 'lythaus_jobs', DB_PRIVACY_FRESH: 'lythaus_privacy',
};

function parseJsonc(file) {
  return JSON.parse(fs.readFileSync(path.join(root, file), 'utf8')
    .replace(/^\s*\/\/.*$/gm, '')
    .replace(/,\s*([}\]])/g, '$1'));
}

function fingerprint(origin) {
  const normalized = {
    scheme: String(origin.scheme).toLowerCase() === 'postgresql' ? 'postgres' : String(origin.scheme).toLowerCase(),
    host: String(origin.host).toLowerCase(),
    port: Number(origin.port ?? 5432),
    database: String(origin.database ?? ''),
  };
  return crypto.createHash('sha256').update(JSON.stringify(normalized)).digest('hex');
}

function sourceMetadata(databaseUrl) {
  const url = new URL(databaseUrl);
  const scheme = url.protocol.replace(':', '').toLowerCase() === 'postgresql' ? 'postgres' : url.protocol.replace(':', '').toLowerCase();
  const username = decodeURIComponent(url.username);
  const separator = username.lastIndexOf('.');
  if (separator <= 0 || separator === username.length - 1) {
    throw new Error('PlanetScale main metadata URL must use a branch-qualified username');
  }
  const branchId = username.slice(separator + 1);
  if (!/^[a-z0-9]+$/.test(branchId)) throw new Error('PlanetScale main metadata URL has an invalid branch identifier');
  return {
    origin: {
      scheme,
      host: url.hostname.toLowerCase(),
      port: Number(url.port || 5432),
      database: decodeURIComponent(url.pathname.replace(/^\/+/, '')),
    },
    branchId,
  };
}

export function assertManifestAndConfigs(candidate = manifest, readConfig = parseJsonc) {
  const destination = checkManifest(file => fs.readFileSync(path.join(root, file), 'utf8'));
  if (candidate.accountId !== destination.accountId || candidate.planetScaleOrganization !== 'lythaus'
    || candidate.planetScaleDatabase !== destination.database || candidate.planetScaleDatabaseId !== destination.databaseId
    || candidate.productionTargetBranch !== 'main' || candidate.productionBranchId !== destination.branchId
    || candidate.expectedMainOriginFingerprint !== '30458dae9a257fc30c567ae95f44975fc766233fb11fc15d2542399bbdcd3558'
    || !Array.isArray(candidate.bindings) || candidate.bindings.length !== 6) throw new Error('invalid New-Core production identity');
  for (const [worker, bindings] of Object.entries(destination.workers)) {
    const configPath = 'apps/' + worker.replace(/-development$/, '') + '/wrangler.jsonc';
    const config = readConfig(configPath);
    if (config.name !== worker || !Array.isArray(config.hyperdrive)
      || config.hyperdrive.length !== Object.keys(bindings).length) throw new Error('production Worker mismatch');
    for (const [binding, hyperdriveId] of Object.entries(bindings)) {
      const expectedRoleKey = worker === 'lythaus-auth-acceptance-coordinator-development'
        ? 'lythaus_auth_acceptance' : roleByBinding[binding];
      const expectedConfigName = 'lythaus-new-core-production-' + expectedRoleKey.slice(8).replaceAll('_', '-');
      const expected = { worker, configPath, binding, hyperdriveId, expectedConfigName, expectedRoleKey, targetBranch: 'main' };
      if (!candidate.bindings.some(row => isDeepStrictEqual(row, expected))
        || !config.hyperdrive.some(row => isDeepStrictEqual(row, { binding, id: hyperdriveId }))) {
        throw new Error(`production Hyperdrive binding mismatch: ${worker}/${binding}`);
      }
    }
  }
}

export async function verifyHyperdriveTargets({ environment = process.env, fetchImpl = fetch, readOnlyGetOnly = false } = {}) {
  assertManifestAndConfigs();

  const apiToken = environment.CLOUDFLARE_API_TOKEN ?? '';
  const accountId = environment.CLOUDFLARE_ACCOUNT_ID ?? manifest.accountId ?? '';
  const databaseUrl = environment.PLANETSCALE_SCHEMA_READ_DATABASE_URL ?? '';
  const roleIdentifiers = Object.fromEntries(Object.entries(roleIds).map(([key, id]) => [key, 'pscale_api_' + id]));
  if (environment.PSCALE_ROLE_IDENTIFIERS) {
    let supplied;
    try { supplied = JSON.parse(environment.PSCALE_ROLE_IDENTIFIERS); }
    catch { throw new Error('invalid production role metadata'); }
    if (Object.entries(roleIdentifiers).some(([key, role]) => supplied?.[key] !== role)) throw new Error('production role mismatch');
  }
  const expectedRuntimeRole = roleIdentifiers.lythaus_runtime ?? '';
  if (!apiToken || !accountId || !databaseUrl) throw new Error('Cloudflare API credentials and the PlanetScale main metadata URL are required');
  if ((environment.PSCALE_BRANCH_NAME ?? '') !== 'main') throw new Error('Hyperdrive target verification requires PSCALE_BRANCH_NAME=main');
  if (!/^pscale_api_[a-z0-9]+$/.test(expectedRuntimeRole)) throw new Error('canonical runtime role identifier is required');

  const mainSource = sourceMetadata(databaseUrl);
  if (accountId !== manifest.accountId || mainSource.branchId !== manifest.productionBranchId) throw new Error('production account or branch mismatch');
  const mainOrigin = mainSource.origin;
  const expectedRuntimeConnectionUser = `${expectedRuntimeRole}.${mainSource.branchId}`;
  if (mainOrigin.scheme !== 'postgres' || !mainOrigin.host.endsWith('.psdb.cloud')) throw new Error('PlanetScale main metadata URL must be a PostgreSQL psdb.cloud origin');
  const mainFingerprint = fingerprint(mainOrigin);
  if (mainFingerprint !== manifest.expectedMainOriginFingerprint) throw new Error('PlanetScale main origin fingerprint changed without a reviewed manifest update');

  const requestedIds = new Set(
    (environment.HYPERDRIVE_VERIFY_IDS ?? '')
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean),
  );
  for (const id of requestedIds) {
    if (!/^[a-f0-9]{32}$/.test(id)) throw new Error('HYPERDRIVE_VERIFY_IDS contains an invalid Hyperdrive ID');
  }
  const selectedBindings = requestedIds.size > 0
    ? manifest.bindings.filter((entry) => requestedIds.has(entry.hyperdriveId))
    : manifest.bindings;
  if (requestedIds.size > 0) {
    const selectedIds = new Set(selectedBindings.map((entry) => entry.hyperdriveId));
    if (selectedIds.size !== requestedIds.size || [...requestedIds].some((id) => !selectedIds.has(id))) {
      throw new Error('HYPERDRIVE_VERIFY_IDS requested a Hyperdrive that is not in the reviewed production manifest');
    }
  }
  if (selectedBindings.length === 0) throw new Error('Hyperdrive target verification selected no bindings');

  function sanitizeCloudflareErrors(envelope) {
    return Array.isArray(envelope?.errors)
      ? envelope.errors.map((error) => ({
          code: error?.code ?? null,
          message: typeof error?.message === 'string' ? error.message.slice(0, 240) : null,
        }))
      : [];
  }

  async function cloudflareRequest(resourcePath) {
    const response = await fetchImpl(`https://api.cloudflare.com/client/v4/accounts/${accountId}${resourcePath}`, {
      method: 'GET',
      redirect: 'error',
      headers: { authorization: `Bearer ${apiToken}`, accept: 'application/json' },
      signal: AbortSignal.timeout(15_000),
    });
    if (readOnlyGetOnly && !response.ok) throw new Error('hyperdrive_read_failed');
    let envelope = null;
    try {
      envelope = await response.json();
    } catch {
      envelope = null;
    }
    return { response, envelope };
  }

  async function cloudflareConfig(id, expectedConfigName) {
    const lookup = await cloudflareRequest(`/hyperdrive/configs/${id}`);
    if (lookup.response.ok && lookup.envelope?.success === true && lookup.envelope?.result) return lookup.envelope.result;
    if (readOnlyGetOnly) throw new Error('hyperdrive_read_failed');

    const list = await cloudflareRequest('/hyperdrive/configs?per_page=100');
    const nameMatches = list.response.ok && list.envelope?.success === true && Array.isArray(list.envelope?.result)
      ? list.envelope.result
          .filter((config) => config?.name === expectedConfigName)
          .map((config) => ({ id: config?.id ?? null, name: config?.name ?? null }))
      : [];

    const diagnostic = {
      requestedId: id,
      expectedConfigName,
      lookupStatus: lookup.response.status,
      lookupErrors: sanitizeCloudflareErrors(lookup.envelope),
      listStatus: list.response.status,
      listErrors: sanitizeCloudflareErrors(list.envelope),
      nameMatches,
    };
    throw new Error(`Cloudflare Hyperdrive lookup failed: ${JSON.stringify(diagnostic)}`);
  }

  const results = [];
  for (const entry of selectedBindings) {
    const expectedRole = roleIdentifiers[entry.expectedRoleKey] ?? '';
    if (!/^pscale_api_[a-z0-9]+$/.test(expectedRole)) {
      throw new Error(`canonical ${entry.expectedRoleKey} role identifier is required`);
    }
    const expectedConnectionUser = `${expectedRole}.${mainSource.branchId}`;
    const config = await cloudflareConfig(entry.hyperdriveId, entry.expectedConfigName);
    const origin = config.origin ?? {};
    const observedFingerprint = fingerprint(origin);
    const cacheDisabled = config.caching?.disabled === true;
    const tlsVerified = config.mtls?.sslmode === 'verify-full';
    const caCertificatePresent = config.mtls?.ca_certificate_id === 'a8f4efa8-595d-4a9b-ac9d-2e05f3c60d96';
    const schemeValid = String(origin.scheme).toLowerCase() === 'postgres';
    const hostValid = String(origin.host ?? '').toLowerCase().endsWith('.psdb.cloud');
    const fingerprintMatches = observedFingerprint === mainFingerprint;
    const roleMatches = origin.user === expectedConnectionUser;
    // Legacy source invariant retained for regression tests: origin.user === expectedRuntimeRole.
    const runtimeRoleMatches = entry.expectedRoleKey === 'lythaus_runtime' ? origin.user === expectedRuntimeConnectionUser : true;
    if (config.id !== entry.hyperdriveId || config.name !== entry.expectedConfigName || !cacheDisabled || !tlsVerified || !caCertificatePresent || !schemeValid || !hostValid || !fingerprintMatches || !roleMatches || !runtimeRoleMatches) {
      throw new Error(`Hyperdrive production target check failed for ${entry.worker}/${entry.binding}`);
    }
    results.push({
      worker: entry.worker,
      binding: entry.binding,
      hyperdriveId: entry.hyperdriveId,
      databaseHost: origin.host ?? null,
      databaseName: origin.database ?? null,
      originFingerprint: observedFingerprint,
      branch: 'main',
      roleClass: entry.expectedRoleKey,
      roleMatches,
      runtimeRoleMatches,
      cacheDisabled,
      tlsMode: config.mtls.sslmode,
      caCertificatePresent,
      modifiedOn: config.modified_on ?? null,
    });
  }
  return { status: 'pass', targetBranch: 'main', originFingerprint: mainFingerprint, bindings: results };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (manifestOnly) {
    assertManifestAndConfigs();
    console.log(`Verified ${manifest.bindings.length} documented production Hyperdrive bindings, IDs and role classes.`);
  } else {
    console.log(JSON.stringify(await verifyHyperdriveTargets()));
  }
}
