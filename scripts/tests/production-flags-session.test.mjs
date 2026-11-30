import assert from 'node:assert/strict';
import test from 'node:test';
import transition from '../../infrastructure/cloudflare/production-database-transition.json' with {type:'json'};
import { observedAccessChallenge, verifyPagesAsset, verifyProductionAdminReads, verifyProductionFlagsSession }
  from '../ci/verify-production-flags-session.mjs';

const origin = 'https://admin.lythaus.co';
const flags = origin + '/flags';
const frame = {};
const page = { mainFrame: () => frame, url: () => flags };
const pins = { pagesDeploymentId: '4921acf4-0951-4ae8-87ce-2b1ec98ed0ef',
  versionId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', sourceSha: 'b'.repeat(40) };
const headers = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'private, no-store',
  'x-lythaus-worker-version': pins.versionId, 'x-lythaus-source-sha': pins.sourceSha };
const health = { status: 'ok', role: 'administrator', database: { database_time: '2026-11-29T18:00:00Z' } };
const cases = { items: [{ id: 'fixture', state: 'open' }] };
const asset = text => ({ body: async () => Buffer.from(text) });

function response(url, body, replacement = {}) {
  const request = { method: () => 'GET', frame: () => frame, resourceType: () => 'fetch',
    redirectedFrom: () => null, isNavigationRequest: () => false, ...replacement.request };
  return { url: () => url, frame: () => frame, status: () => 200, fromServiceWorker: () => false,
    headerValue: async name => ({ ...headers, ...replacement.headers })[name] ?? null, json: async () => body,
    ...replacement, request: () => request };
}

const healthResponse = overrides => response(origin + '/api/admin/health', health, overrides);
const casesResponse = overrides => response(origin + '/api/admin/moderation/cases', cases, overrides);

test('requires the approved Pages deployment and normal production flags origin', async () => {
  await assert.rejects(verifyProductionFlagsSession(page, { ...pins, pagesDeploymentId: pins.versionId }), /release_pins/);
  for (const url of ['https://control.lythaus.co/flags', 'https://admin-new-core-test.lythaus.co/flags', flags + '?preview=1']) {
    await assert.rejects(verifyProductionFlagsSession({ ...page, url: () => url }, pins), /owner_navigation/);
  }
});

test('checks Wrangler Pages file fingerprints using body bytes and original extension', async () => {
  await verifyPagesAsset(asset('<html>Fixture</html>'), 'html', '895103342be63a014f9c9f6dd04c27bb');
  await verifyPagesAsset(asset('/* fixture */'), 'js', 'aa8c6ed71502ef7424912711c43e478d');
  await assert.rejects(verifyPagesAsset(asset('/* fixture */ '), 'js', 'aa8c6ed71502ef7424912711c43e478d'), /asset_mismatch/);
  await assert.rejects(verifyPagesAsset(asset('/* fixture */'), 'html', 'aa8c6ed71502ef7424912711c43e478d'), /asset_mismatch/);
});

test('rejects a copied shell or changed module even when the normal API reads pass', async () => {
  const document = response(flags, null, { headers: { 'content-type': 'text/html' },
    request: { resourceType: () => 'document' }, ...asset('<html>Fixture</html>') });
  const module = response(origin + '/assets/index-LyXb-4KK.js', null, { headers: { 'content-type': 'text/javascript' },
    request: { resourceType: () => 'script' }, ...asset('/* fixture */') });
  const responses = [healthResponse(), casesResponse(), module];
  const fixture = { ...page, reload: async () => document,
    waitForResponse: async predicate => responses.find(predicate) ?? Promise.reject(new Error('response_missing')) };
  await assert.rejects(verifyProductionFlagsSession(fixture, pins), /pages_asset_mismatch/);
  module.url = () => 'https://alternate.example/assets/index-LyXb-4KK.js';
  await assert.rejects(verifyProductionFlagsSession(fixture, pins), /response_missing/);
});

test('requires both ordinary main-frame API reads from the pinned Worker and actual administrator', async () => {
  await verifyProductionAdminReads(page, pins, healthResponse(), casesResponse());
  for (const override of [
    { headers: { 'x-lythaus-source-sha': 'c'.repeat(40) } }, { headers: { 'x-lythaus-worker-version': null } },
    { headers: { 'cache-control': 'public, max-age=3600' } }, { headers: { 'content-type': 'text/html' } },
    { url: () => 'https://admin-api.lythaus.co/api/admin/health' }, { request: { method: () => 'POST' } },
    { status: () => 403 }, { request: { resourceType: () => 'document' } }, { request: { redirectedFrom: () => ({}) } },
    { fromServiceWorker: () => true }, { request: { frame: () => ({}) } },
  ]) {
    await assert.rejects(verifyProductionAdminReads(page, pins, healthResponse(override), casesResponse()), /mismatch/);
    await assert.rejects(verifyProductionAdminReads(page, pins, healthResponse(), casesResponse(override)), /mismatch/);
  }
  for (const body of [{ ...health, role: 'owner' }, { status: 'ok' }, { ...health, database: { database_time: 'unavailable' } }]) {
    await assert.rejects(verifyProductionAdminReads(page, pins, healthResponse({ json: async () => body }), casesResponse()), /health_mismatch/);
  }
  await assert.rejects(verifyProductionAdminReads(page, pins, healthResponse(), casesResponse({ json: async () => ({}) })), /moderation_contract/);
});

test('requires a fresh top-level Access challenge at the exact production application', async () => {
  const issuer = transition.destination.productionAdminDiagnostic.uiIssuer;
  const location = issuer + '/cdn-cgi/access/login/admin.lythaus.co?opaque=fixture';
  const challenge = (destination, status = 302) => response(flags, null, { status: () => status,
    request: { resourceType: () => 'document', isNavigationRequest: () => true }, headers: { location: destination } });
  assert.equal(await observedAccessChallenge(challenge(location), page), true);
  for (const destination of [null, location.replace(issuer, 'https://other.cloudflareaccess.com'), location.replace('admin.lythaus.co?', 'control.lythaus.co?')]) {
    assert.equal(await observedAccessChallenge(challenge(destination), page), false);
  }
  assert.equal(await observedAccessChallenge(challenge(location, 200), page), false);
});
