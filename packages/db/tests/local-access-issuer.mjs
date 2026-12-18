import assert from 'node:assert/strict';
import { createAccessIssuer } from '../../../scripts/tests/fixtures/cloudflare-access-assertions.mjs';

export async function localAccessIssuer(team, audience) {
  const domain = `${team}.cloudflareaccess.com`;
  const issuer = `https://${domain}`;
  const certs = `${issuer}/cdn-cgi/access/certs`;
  const { issue, jwks } = await createAccessIssuer(issuer, audience);
  return {
    issue,
    bindings: { ACCESS_JWKS_URL: certs, ACCESS_TEAM_DOMAIN: domain, ACCESS_AUDIENCES: audience },
    async fetch(input, init) {
      assert.equal(input.url ?? String(input), certs);
      assert.equal(init?.method ?? input.method ?? 'GET', 'GET');
      return Response.json(jwks);
    },
  };
}
