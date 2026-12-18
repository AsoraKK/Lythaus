import assert from 'node:assert/strict';
import test from 'node:test';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';

import { parseAccessAudiences, requireActiveAdminMembership, verifiedAccessSubject } from '../src/admin-access-runtime-policy.ts';

const configuration = {
  ACCESS_JWKS_URL: 'https://lythaus.cloudflareaccess.com/cdn-cgi/access/certs',
  ACCESS_AUDIENCES: 'admin-ui-audience,admin-api-audience',
  ACCESS_TEAM_DOMAIN: 'lythaus.cloudflareaccess.com',
};

test('requires a Cloudflare Access assertion', async () => {
  await assert.rejects(() => verifiedAccessSubject(new Request('https://admin-api.lythaus.co/api/admin/waitlist'), configuration), /access_required/);
});

test('collapses an invalid Access JWT to a safe authentication error', async () => {
  const request = new Request('https://admin-api.lythaus.co/api/admin/waitlist', {
    headers: { 'cf-access-jwt-assertion': 'invalid-jwt' },
  });
  await assert.rejects(() => verifiedAccessSubject(request, configuration, async () => {
    throw new Error('signature detail');
  }), /access_assertion_invalid/);
});

test('accepts only a verified subject and preserves issuer and audience configuration', async () => {
  const request = new Request('https://admin-api.lythaus.co/api/admin/waitlist', {
    headers: { 'cf-access-jwt-assertion': 'verified-jwt' },
  });
  let seen;
  const subject = await verifiedAccessSubject(request, configuration, async (assertion, received) => {
    seen = { assertion, received };
    return { sub: 'access-subject', type: 'app', email: 'owner@example.invalid', iat: Math.floor(Date.now() / 1000) };
  });
  assert.equal(subject, 'access-subject');
  assert.equal(seen.assertion, 'verified-jwt');
  assert.deepEqual(seen.received, {
    ACCESS_JWKS_URL: configuration.ACCESS_JWKS_URL,
    ACCESS_AUDIENCES: ['admin-ui-audience', 'admin-api-audience'],
    ACCESS_TEAM_DOMAIN: configuration.ACCESS_TEAM_DOMAIN,
  });
  await assert.rejects(() => verifiedAccessSubject(request, configuration, async () => ({})), /access_subject_missing/);
  for (const sub of [undefined, '', ' ', 12, ' owner ', 'Owner']) {
    await assert.rejects(() => verifiedAccessSubject(request, configuration, async () => ({ sub, email: 'fixture@example.invalid' })), /access_subject_missing/);
  }
});

test('fails closed when Access verification configuration is malformed', async () => {
  const request = new Request('https://admin-api.lythaus.co/api/admin/waitlist', {
    headers: { 'cf-access-jwt-assertion': 'verified-jwt' },
  });
  await assert.rejects(() => verifiedAccessSubject(request, { ACCESS_AUDIENCES: 'audience' }), /access_verification_not_configured/);
  await assert.rejects(() => verifiedAccessSubject(request, { ACCESS_AUDIENCES: 'audience', ACCESS_JWKS_URL: 'not-a-url' }), /access_verification_not_configured/);
  for (const domain of [undefined, '', 'team.example.invalid', 'user@team.cloudflareaccess.com', 'team.cloudflareaccess.com:443']) {
    await assert.rejects(verifiedAccessSubject(request, {
      ...configuration, ACCESS_TEAM_DOMAIN: domain, ACCESS_JWKS_URL: `https://${domain}/cdn-cgi/access/certs`,
    }, () => assert.fail('unexpected verifier')), /access_verification_not_configured/);
  }
  for (const url of [undefined, 'http://lythaus.cloudflareaccess.com/cdn-cgi/access/certs',
    'https://other.cloudflareaccess.com/cdn-cgi/access/certs', configuration.ACCESS_JWKS_URL + '?override=1',
    configuration.ACCESS_JWKS_URL + '#fragment', configuration.ACCESS_JWKS_URL + '/extra']) {
    await assert.rejects(verifiedAccessSubject(request, { ...configuration, ACCESS_JWKS_URL: url },
      () => assert.fail('unexpected verifier')), /access_verification_not_configured/);
  }
});

test('signed Admin requests accept both human audiences and deny services and invalid assertions', async t => {
  const keys = await generateKeyPair('RS256');
  const other = await generateKeyPair('RS256');
  const jwk = { ...await exportJWK(keys.publicKey), kid: 'fixture', alg: 'RS256' };
  t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(String(url), configuration.ACCESS_JWKS_URL);
    return Response.json({ keys: [jwk] });
  });
  const now = Math.floor(Date.now() / 1000);
  async function verify(patch = {}, key = keys.privateKey) {
    const jwt = await new SignJWT({
      iss: 'https://' + configuration.ACCESS_TEAM_DOMAIN, sub: 'owner-subject', email: 'owner@example.invalid',
      type: 'app', aud: ['admin-ui-audience'], iat: now, exp: now + 300, ...patch,
    }).setProtectedHeader({ alg: 'RS256', kid: 'fixture' }).sign(key);
    const request = new Request('https://admin.lythaus.co/api/admin/health', {
      headers: { 'cf-access-jwt-assertion': jwt },
    });
    return verifiedAccessSubject(request, configuration);
  }
  assert.equal(await verify(), 'owner-subject');
  assert.equal(await verify({ aud: 'admin-api-audience' }), 'owner-subject');
  for (const patch of [
    { common_name: 'fixture-service' }, { common_name: null }, { type: 'service' }, { type: undefined },
    { email: undefined }, { email: ' ' }, { sub: undefined }, { iss: undefined },
    { iss: 'https://other.cloudflareaccess.com' }, { aud: 'unrelated' }, { iat: now + 120 },
    { iat: undefined }, { exp: now - 1 }, { exp: undefined }, { nbf: now + 120 },
  ]) await assert.rejects(verify(patch), { message: 'access_assertion_invalid' });
  await assert.rejects(verify({}, other.privateKey), { message: 'access_assertion_invalid' });
});

test('requires a non-empty, distinct comma-separated audience allowlist', () => {
  assert.deepEqual(parseAccessAudiences('admin-ui, admin-api'), ['admin-ui', 'admin-api']);
  assert.deepEqual(parseAccessAudiences(''), []);
  assert.deepEqual(parseAccessAudiences('admin-ui,admin-ui'), []);
  assert.deepEqual(parseAccessAudiences(undefined), []);
});

test('denies missing membership and returns only a valid active membership actor', () => {
  assert.throws(() => requireActiveAdminMembership(undefined), /admin_role_required/);
  assert.deepEqual(requireActiveAdminMembership({ user_id: '01900000-0000-7000-8000-000000000001', role: 'administrator' }), {
    userId: '01900000-0000-7000-8000-000000000001', role: 'administrator',
  });
});
