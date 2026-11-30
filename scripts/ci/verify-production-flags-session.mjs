import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const wranglerRequire = createRequire(require.resolve('wrangler/package.json'));
const { hash } = wranglerRequire('blake3-wasm');
const flags = 'https://admin.lythaus.co/flags';
const origin = new URL(flags).origin;
const issuerSha256 = require('../../infrastructure/cloudflare/production-database-transition.json').destination.productionAdminDiagnostic.uiIssuerSha256;
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const commit = /^[a-f0-9]{40}$/;

// Cloudflare's canonical production deployment and immutable Pages file map.
// Reconcile all pins against the protected cutover packet before opening a session.
const productionPages = Object.freeze({
  deploymentId: '4921acf4-0951-4ae8-87ce-2b1ec98ed0ef',
  sourceSha: '2961ad91f9ad62ff3276f87195b0a7a821b559e1',
  documentHash: '4e9e29968478c77dfa324bb962f8be0a',
  modulePath: '/assets/index-LyXb-4KK.js',
  moduleHash: '2c3ac300d54115a6f5a2ee523baebbb2',
});

function validatePins({ pagesDeploymentId, versionId, sourceSha }) {
  if (pagesDeploymentId !== productionPages.deploymentId || typeof versionId !== 'string' || !uuid.test(versionId)
      || typeof sourceSha !== 'string' || !commit.test(sourceSha)) {
    throw new Error('production_flags_release_pins_required');
  }
}

function browserGet(response, page, url, types) {
  if (!response || response.url() !== url || response.frame() !== page.mainFrame()) return false;
  const request = response.request();
  return request.method() === 'GET' && request.frame() === page.mainFrame() && types.includes(request.resourceType());
}

async function exactResponse(response, page, url, types, mediaTypes) {
  if (!browserGet(response, page, url, types) || response.status() !== 200 || response.fromServiceWorker()
      || response.request().redirectedFrom()
      || !mediaTypes.includes((await response.headerValue('content-type'))?.split(';')[0].trim().toLowerCase())) {
    throw new Error('production_flags_response_mismatch');
  }
}

export async function verifyPagesAsset(response, extension, expectedHash) {
  // Wrangler Pages hashes base64-encoded bytes followed by the extension.
  const actual = hash((await response.body()).toString('base64') + extension).toString('hex').slice(0, 32);
  if (actual !== expectedHash) throw new Error('production_flags_pages_asset_mismatch');
}

async function workerJson(response, page, path, pins) {
  await exactResponse(response, page, origin + path, ['fetch', 'xhr'], ['application/json']);
  if (await response.headerValue('x-lythaus-worker-version') !== pins.versionId
      || await response.headerValue('x-lythaus-source-sha') !== pins.sourceSha
      || !(await response.headerValue('cache-control'))?.toLowerCase().split(',').some(value => value.trim() === 'no-store')) {
    throw new Error('production_flags_worker_mismatch');
  }
  return response.json();
}

export async function verifyProductionAdminReads(page, pins, health, cases) {
  const [healthData, casesData] = await Promise.all([
    workerJson(health, page, '/api/admin/health', pins), workerJson(cases, page, '/api/admin/moderation/cases', pins),
  ]);
  if (healthData?.status !== 'ok' || healthData.role !== 'administrator'
      || typeof healthData.database?.database_time !== 'string' || !Number.isFinite(Date.parse(healthData.database.database_time))) {
    throw new Error('production_flags_database_health_mismatch');
  }
  if (!Array.isArray(casesData?.items) || !casesData.items.every(row =>
    typeof row?.id === 'string' && row.id.length > 0 && typeof row.state === 'string' && row.state.length > 0)) {
    throw new Error('production_flags_moderation_contract_mismatch');
  }
}

export async function verifyProductionFlagsSession(page, pins) {
  validatePins(pins);
  if (page.url() !== flags) throw new Error('production_flags_owner_navigation_required');
  const moduleUrl = origin + productionPages.modulePath;
  const observe = (url, types) => page.waitForResponse(response => browserGet(response, page, url, types), { timeout: 30000 });
  const [health, cases, module, document] = await Promise.all([
    observe(origin + '/api/admin/health', ['xhr', 'fetch']), observe(origin + '/api/admin/moderation/cases', ['xhr', 'fetch']),
    observe(moduleUrl, ['script']), page.reload({ waitUntil: 'domcontentloaded' }),
  ]);
  await exactResponse(document, page, flags, ['document'], ['text/html']);
  await exactResponse(module, page, moduleUrl, ['script'], ['application/javascript', 'text/javascript']);
  await Promise.all([verifyPagesAsset(document, 'html', productionPages.documentHash),
    verifyPagesAsset(module, 'js', productionPages.moduleHash), verifyProductionAdminReads(page, pins, health, cases)]);
  for (const name of ['Moderation cases', 'Cases']) {
    await page.getByRole('heading', { name, exact: true }).waitFor({ state: 'visible' });
  }
  if (page.url() !== flags || await page.locator('.notice.error:visible').count()) throw new Error('production_flags_ui_failed');
  return { hostname: 'admin.lythaus.co', pagesDeploymentId: productionPages.deploymentId, pagesSourceSha: productionPages.sourceSha,
    versionId: pins.versionId, sourceSha: pins.sourceSha, pagesDocumentAndModuleVerified: true,
    administratorHealthStatus: 200, uiModerationStatus: 200 };
}

export async function observedAccessChallenge(response, page) {
  if (!browserGet(response, page, flags, ['document']) || !response.request().isNavigationRequest()
      || response.fromServiceWorker() || response.request().redirectedFrom() || ![302, 303, 307].includes(response.status())) return false;
  try {
    const redirect = new URL(await response.headerValue('location'), flags);
    return createHash('sha256').update(redirect.origin).digest('hex') === issuerSha256
      && redirect.pathname === '/cdn-cgi/access/login/admin.lythaus.co';
  } catch {
    return false;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let browser;
  try {
    const [pagesDeploymentId, versionId, sourceSha] = process.argv.slice(2);
    const pins = { pagesDeploymentId, versionId, sourceSha };
    if (process.argv.length !== 5) throw new Error('production_flags_release_pins_required');
    validatePins(pins);
    const { chromium } = await import('playwright');
    browser = await chromium.launch({ headless: false });
    const context = await browser.newContext({ serviceWorkers: 'block', acceptDownloads: false });
    const page = await context.newPage();
    const session = await context.newCDPSession(page);
    await session.send('Network.enable');
    await session.send('Network.setCacheDisabled', { cacheDisabled: true });
    await Promise.all([
      page.waitForResponse(response => observedAccessChallenge(response, page)),
      page.goto(flags, { waitUntil: 'commit' }),
    ]);
    console.log('Complete the production Cloudflare Access sign-in in the opened browser.');
    await page.waitForURL(flags, { timeout: 300000 });
    await page.getByRole('heading', { name: 'Moderation cases', exact: true }).waitFor({ state: 'visible', timeout: 300000 });
    console.log(JSON.stringify({ ...await verifyProductionFlagsSession(page, pins), freshAccessChallenge: true }));
    console.log('Your verified production session is open. Close the window when finished.');
    if (!page.isClosed()) await page.waitForEvent('close', { timeout: 0 });
  } catch {
    console.error('The production flags session was not verified.');
    process.exitCode = 1;
  } finally {
    await browser?.close();
  }
}
