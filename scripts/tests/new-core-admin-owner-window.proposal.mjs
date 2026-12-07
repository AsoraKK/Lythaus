// Offline proposal rehearsal. There is no Cloudflare client, deployment entry point or live verifier.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { verifiedHumanAccessIdentity, verifyHumanAccessAssertionWithKeySet }
  from '../../apps/lythaus-admin-api/src/solo-recovery/human-access.ts';
import { issuer, uiAudience } from '../../apps/lythaus-admin-api/tests/fixtures/production-identity-pins.mjs';

const worker = 'lythaus-admin-api-development';
const original = '14f1b832-5f0e-45a3-a031-7fe775d53109';
const candidate = '00000000-0000-4000-8000-000000000001'; // Fixture only
const coordinator = '53692f33-6de6-45cc-8b72-08e14c6998a6';
const source = '79c914e0cba6fdf468a96b745d33a0ef1d167d5a';
const origin = 'https://admin.lythaus.co';
const path = '/api/admin/recovery/subject-diagnostic';
const override = 'Cloudflare-Workers-Version-Overrides';
const email = 'fixture-owner@example.invalid';
const pin = value => createHash('sha256').update('lythaus:diagnostic-human:v1:' + source + ':' + value.toLowerCase()).digest('hex');
const ownerPin = pin(email);
const keys = await generateKeyPair('RS256');
const keyset = createLocalJWKSet({ keys: [{ ...await exportJWK(keys.publicKey), kid: 'local' }] });
const now = Math.floor(Date.now() / 1000);
const config = { ACCESS_TEAM_DOMAIN: new URL(issuer).host, ACCESS_JWKS_URL: issuer + '/cdn-cgi/access/certs',
  ACCESS_AUDIENCES: uiAudience, ACCESS_RECOVERY_AUDIENCE: uiAudience, freshSince: now - 1 };

async function assertion(overrides = {}) {
  return new SignJWT({ iss: issuer, aud: uiAudience, iat: now, exp: now + 299,
    type: 'app', email, sub: 'local-owner', ...overrides })
    .setProtectedHeader({ alg: 'RS256', kid: 'local' }).sign(keys.privateKey);
}
function request(token, url = origin + path) {
  const req = new Request(url, { headers: {
    'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document', 'sec-fetch-user': '?1',
  } });
  if (token) req.headers.set('Cf-Access-Jwt-Assertion', token);
  return req;
}

// Models a single protected monitor process. A new process starts disarmed. The live
// one-shot channel and edge rules must be independently qualified before publication.
function monitor() {
  let state = 'closed';
  return {
    arm() { assert.equal(state, 'closed'); state = 'armed'; },
    take() { if (state !== 'armed') return false; state = 'spent'; return true; },
    close() { state = 'spent'; },
  };
}
async function select(req, controller, send, seconds = now) {
  if (req.method !== 'GET' || req.url !== origin + path || req.body || req.headers.has(override)
    || req.headers.has('authorization') || req.headers.has('purpose') || req.headers.has('sec-purpose')
    || req.headers.get('sec-fetch-site') !== 'same-origin' || req.headers.get('sec-fetch-mode') !== 'navigate'
    || req.headers.get('sec-fetch-dest') !== 'document' || req.headers.get('sec-fetch-user') !== '?1'
    || (req.headers.has('origin') && req.headers.get('origin') !== origin)
    || seconds < now - 1 || seconds >= now + 299 - 15) return false;
  let identity;
  try {
    identity = await verifiedHumanAccessIdentity(req, config, (jwt, verified) =>
      verifyHumanAccessAssertionWithKeySet(jwt, verified, keyset));
  } catch { return false; }
  if (pin(identity.email) !== ownerPin || identity.expiresAt - seconds * 1000 < 15000 || !controller.take()) return false;
  // Service binding only. The original serving version handles this transport path statically.
  const internal = new Request(origin + '/health', { headers: {
    'Cf-Access-Jwt-Assertion': req.headers.get('Cf-Access-Jwt-Assertion'),
    [override]: worker + '="' + candidate + '"',
  } });
  const response = await send(internal);
  if (response.status !== 200 || !response.headers.get('cache-control')?.includes('no-store')
    || response.headers.get('content-type')?.split(';')[0] !== 'application/json') return false;
  const body = await response.json();
  return body.status === 'verified' && body.workerVersionId === candidate && body.sourceCommit === source
    && body.membershipCount === 1 && body.subjectBindingMatchCount === 1
    && body.membershipRevoked === false && body.principalDeleted === false
    && ['intendedHumanVerified','databaseTransactionReadOnly','databaseTargetMatchesPinnedMain','subjectBindingMatches',
      'activeMembershipMatches','originalBootstrapPrincipal','membershipIsAdministrator','membershipActive','principalLocked']
      .every(key=>body[key] === true);
}
// The two-version contract for the fixed fixture override. Cloudflare owns the real parser.
function providerSelection(headers, deployed) {
  if (headers.get(override) === worker + '="' + candidate + '"' && deployed.some(v => v.id === candidate)) return candidate;
  return deployed.find(v => v.percentage === 100)?.id;
}
function edgeIngress(req, deployed, controller, send) {
  // The selector sees the original headers. Rejection on this path precedes all transformations.
  const url = new URL(req.url);
  if (url.origin === origin && url.pathname.startsWith('/api/admin/production-auth-acceptance/')) return coordinator;
  if (url.pathname === path || url.pathname.startsWith(path + '/')) return select(req, controller, send);
  const canonical = new Headers(req.headers);
  canonical.delete(override);
  assert.equal(canonical.has(override), false);
  return providerSelection(canonical, deployed);
}
const split = [{ id: original, percentage: 100 }, { id: candidate, percentage: 0 }];
const validReceipt = { status:'verified',workerVersionId:candidate,sourceCommit:source,membershipCount:1,
  subjectBindingMatchCount:1,membershipRevoked:false,principalDeleted:false,intendedHumanVerified:true,
  databaseTransactionReadOnly:true,databaseTargetMatchesPinnedMain:true,subjectBindingMatches:true,
  activeMembershipMatches:true,originalBootstrapPrincipal:true,membershipIsAdministrator:true,
  membershipActive:true,principalLocked:true };
const receipt = body => Response.json(body, { headers:{ 'cache-control':'private, no-store' } });

test('default and externally supplied selection use the original on both Admin ingress surfaces', () => {
  for (const url of [origin + '/api/admin/health', 'https://admin-api.lythaus.co/health']) {
    const req = request(undefined, url);
    assert.equal(edgeIngress(req, split), original);
    req.headers.append(override, worker + '="' + candidate + '"');
    assert.equal(providerSelection(req.headers,split),candidate);
    assert.equal(edgeIngress(req,split),original);
    assert.equal(providerSelection(req.headers,[split[0]]),original);
    req.headers.append(override.toLowerCase(), worker + '="' + candidate + '"');
    assert.equal(edgeIngress(req, split), original);
  }
  const coordinatorRequest=request(undefined, origin + '/api/admin/production-auth-acceptance/fixture');
  assert.equal(edgeIngress(coordinatorRequest,split),coordinator);
});
test('only one fresh signed owner request gets an internal selection', async () => {
  const controller = monitor();
  controller.arm();
  const other = await assertion({ email: 'other@example.invalid', sub: 'different-human' });
  const owner = await assertion();
  const invalid = [request(), request(other), request(await assertion({ aud: 'machine-app' })),
    request(await assertion({ type: 'service', common_name: 'fixture' })), request(await assertion({ iat: now - 100 })),
    request(owner, origin + path + '?extra=1'), request(owner, 'https://admin-api.lythaus.co' + path),
    new Request(origin + path, {method:'POST'}), request(owner.slice(0, -8) + 'invalid!')];
  const prefetched = request(owner); prefetched.headers.set('sec-purpose','prefetch'); invalid.push(prefetched);
  const injected = request(owner); injected.headers.set(override,'fixture'); invalid.push(injected);
  const crossSite = request(owner); crossSite.headers.set('sec-fetch-site','cross-site'); invalid.push(crossSite);
  let sent = 0;
  const dispatch = async internal => {
    sent++;
    assert.equal(internal.url, origin + '/health');
    assert.equal(internal.headers.get(override), worker + '="' + candidate + '"');
    assert.equal(providerSelection(internal.headers,split),candidate);
    assert.equal(internal.headers.has('cookie'), false);
    assert.equal(internal.headers.has('authorization'), false);
    return receipt(validReceipt);
  };
  for (const req of invalid) {
    const outcome = await edgeIngress(req,split,controller,dispatch);
    assert.equal(outcome,false);
  }
  assert.equal(await select(request(owner),controller,dispatch,now+298),false);
  assert.equal(sent,0);
  const pair=await Promise.all([select(request(owner),controller,dispatch), select(request(owner),controller,dispatch)]);
  assert.deepEqual(pair.sort(),[false,true]);
  assert.equal(await select(request(owner),controller,dispatch),false);
  assert.equal(sent,1);
});
test('static fallback, wrong version, wrong source and incomplete JSON cannot prove a match',async () => {
  const owner = await assertion();
  for (const value of [{status:'ok',service:'lythaus-admin-api'}, {...validReceipt,workerVersionId:original},
    {...validReceipt,sourceCommit:'0'.repeat(40)}, {...validReceipt,originalBootstrapPrincipal:undefined},
    {...validReceipt,membershipCount:2}]) {
    const controller=monitor(); controller.arm();
    assert.equal(await edgeIngress(request(owner),split,controller,()=>receipt(value)),false);
    assert.equal(await edgeIngress(request(owner),split,controller,()=>assert.fail('retried')),false);
  }
});
test('lost monitor and uncertain dispatch close admission without retry', async () => {
  const owner=await assertion();
  const lost=monitor(); lost.close();
  assert.equal(await select(request(owner),lost,()=>assert.fail('monitor closed')),false);
  const controller=monitor();
  assert.equal(await select(request(owner),controller,()=>assert.fail('restart opened admission')),false);
  controller.arm();
  await assert.rejects(select(request(owner),controller,()=>{throw Error('outcome unknown');}),/outcome unknown/);
  assert.equal(await select(request(owner),controller,()=>assert.fail('retried')),false);
  assert.throws(()=>controller.arm());
});

function verifyClosure(receipt, baseline) {
  assert.deepEqual(receipt.adminVersions,[{id:original,percentage:100}]);
  assert.deepEqual(receipt.coordinatorVersions,[{id:coordinator,percentage:100}]);
  assert.equal(receipt.immutableResourcesMatch,true);
  assert.deepEqual(receipt.routes,baseline.routes);
  assert.deepEqual(receipt.previewSettings,baseline.previewSettings);
  assert.equal(receipt.admissionClosed,true);
  assert.equal(receipt.selectorRemoved,true);
  assert.equal(receipt.candidateReadback,404);
  assert.deepEqual(receipt.originalReadback,{status:200,worker:'c8cf659212be4915a78ec7f861e8ad81',id:original});
  assert.equal(receipt.authorizedInventoryComplete,true);
  assert.equal(receipt.deployable.includes(original),true);
  assert.equal(receipt.deployable.includes(candidate),false);
  assert.equal(receipt.connectorReferences,0);
  assert.deepEqual(receipt.events,['close-admission','restore-A','verify-sole-A','remove-B','verify-absence',
    'remove-selector','restore-ingress','verify-baseline']);
}
test('closure requires original only, closed admission, complete authorized readback and zero references', () => {
  const baseline={routes:['fdd1069c3f0c44828a94c509e85692a6','e5df5ef89cf54e00bd9f86bc61729672'],
    previewSettings:{enabled:false,previews_enabled:false}};
  const closed={...baseline,adminVersions:[split[0]],coordinatorVersions:[{id:coordinator,percentage:100}],
    immutableResourcesMatch:true,admissionClosed:true,selectorRemoved:true,candidateReadback:404,
    originalReadback:{status:200,worker:'c8cf659212be4915a78ec7f861e8ad81',id:original},
    events:['close-admission','restore-A','verify-sole-A','remove-B','verify-absence','remove-selector',
      'restore-ingress','verify-baseline'],authorizedInventoryComplete:true, deployable:[original],connectorReferences:0};
  verifyClosure(closed,baseline);
  for (const drift of [{adminVersions:split},{coordinatorVersions:[]},{immutableResourcesMatch:false},
    {routes:[]},{previewSettings:{enabled:true}},{admissionClosed:false},{selectorRemoved:false},
    {candidateReadback:403},{originalReadback:{status:403}},{originalReadback:{status:200,worker:'other',id:original}},
    {deployable:[]},{deployable:[original,candidate]},{events:['restore-ingress',...closed.events.slice(0,-1)]},
    {authorizedInventoryComplete:false},{connectorReferences:1}]) {
    assert.throws(()=>verifyClosure({...closed,...drift},baseline));
  }
});
