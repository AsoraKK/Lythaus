import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { importPKCS8, SignJWT } from 'jose';

// Deliberately no configurability for account hostnames, target script or paths.
const origins = ['https://diag-1243-ui-test.lythaus.co', 'https://diag-1243-api-test.lythaus.co'];
const target = 'lythaus-diag-1243-target';
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const [phase, run, ordinary, candidate] = process.argv.slice(2);
assert.ok(['baseline', 'exercise', 'restored'].includes(phase));
assert.match(run ?? '', /^fixture-1243-[1-9][0-9]*-[1-9][0-9]*$/);
assert.match(ordinary ?? '', uuid);
if (phase !== 'baseline') {
  assert.match(candidate ?? '', uuid);
  assert.notEqual(ordinary, candidate);
}
const selectors = { 'Cloudflare-Workers-Version-Overrides': target + '="' + candidate + '"' };
async function probe(origin, path, headers, expectedKind, expectedVersion, allowEdgeDenial = false) {
  const result = await fetch(origin + path, { headers, redirect:'error', signal:AbortSignal.timeout(5000) });
  if (expectedKind === 'denied' || (allowEdgeDenial && result.status === 403)) {
    assert.equal(result.status, 403);
    assert.ok(!result.headers.has('x-fixture-version'), 'denial must originate upstream of the target');
    await result.body?.cancel();
    return;
  }
  assert.equal(result.status, 200);
  const receipt = await result.json();
  assert.deepEqual({ kind:receipt.kind, version:receipt.version, run:receipt.run },
    { kind:expectedKind, version:expectedVersion, run });
}
for (const origin of origins) {
  await probe(origin, '/health', {}, 'ordinary', ordinary);
  if (phase !== 'baseline') {
    await probe(origin, '/health', selectors, 'ordinary', ordinary, true);
    const duplicates = new Headers(selectors);
    duplicates.append('CLOUDFLARE-WORKERS-VERSION-OVERRIDES', selectors['Cloudflare-Workers-Version-Overrides']);
    await probe(origin, '/health', duplicates, 'ordinary', ordinary, true);
  }
}
if (phase === 'exercise') {
  // Supplied by the same disposable run that configured only the fixture's
  // public JWKS. Never use a production assertion, Cloudflare key or disk file.
  const privateKey = await importPKCS8(readFileSync(0, 'utf8'), 'RS256');
  async function signed(subject, audience) {
    const assertion = await new SignJWT({ type:'app', sub:subject, email:'owner@example.invalid' })
      .setProtectedHeader({ alg:'RS256', kid:'local' }).setIssuer('https://fixture.cloudflareaccess.com')
      .setAudience(audience).setIssuedAt().setExpirationTime('1m').sign(privateKey);
    return { 'x-disposable-signed-identity':assertion };
  }
  const owner = await signed('synthetic-owner', 'fixture-window');
  for (const headers of [{}, await signed('synthetic-other', 'fixture-window'),
    await signed('synthetic-owner', 'wrong-audience'), { ...owner, ...selectors }]) {
    await probe(origins[0], '/trial', headers, 'denied');
  }
  await probe(origins[0], '/trial', owner, 'diagnostic', candidate);
  await probe(origins[0], '/trial', owner, 'denied');
}
console.log('Hosted disposable selection passed', { phase, run, ordinary, candidate });
