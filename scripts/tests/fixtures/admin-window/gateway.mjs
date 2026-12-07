import { createLocalJWKSet } from 'jose';
import { verifiedHumanAccessIdentity, verifyHumanAccessAssertionWithKeySet } from '../../../../apps/lythaus-admin-api/src/solo-recovery/human-access.ts';

// Disposable synthetic deployment only. The permit contains no human or application data.
export class TrialPermit {
  constructor(state) { this.storage = state.storage; }
  async fetch() {
    const admitted = await this.storage.transaction(async tx => {
      if (await tx.get('spent')) return false;
      await tx.put('spent', true);
      return true;
    });
    return new Response(null, {status: admitted ? 204 : 409});
  }
}

const override = 'Cloudflare-Workers-Version-Overrides';
const denied = () => new Response(null, { status: 403, headers: { 'cache-control': 'no-store' } });
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.origin !== env.ORIGIN || request.method !== 'GET') return denied();
    // Construct both internal requests from scratch so no external version selector,
    // cookies, JWT or request body can be forwarded to the synthetic target.
    const safeUrl = 'https://fixture.internal/health';
    if (!url.pathname.startsWith('/trial')) return env.TARGET.fetch(new Request(safeUrl));
    const start = Number(env.START);
    const end = Number(env.END);
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end <= start || end - start > 300
        || url.pathname !== '/trial' || url.search || request.headers.has(override)
        || request.headers.has('cf-access-jwt-assertion') || request.headers.has('authorization') || request.headers.has('sec-purpose')
        || request.headers.has('purpose') || Date.now() < start * 1000 || Date.now() >= end * 1000) return denied();
    try {
      const keySet = createLocalJWKSet(JSON.parse(env.FIXTURE_JWKS));
      const synthetic = request.headers.get('x-disposable-signed-identity');
      if (!synthetic) return denied();
      const identityRequest = new Request(request.url, {headers:{'cf-access-jwt-assertion':synthetic}});
      const jwt = await verifiedHumanAccessIdentity(identityRequest, {
        ACCESS_TEAM_DOMAIN: 'fixture.cloudflareaccess.com',
        ACCESS_JWKS_URL: 'https://fixture.cloudflareaccess.com/cdn-cgi/access/certs',
        ACCESS_AUDIENCES: 'fixture-window', ACCESS_RECOVERY_AUDIENCE: 'fixture-window', freshSince: start,
      }, (token, config) => verifyHumanAccessAssertionWithKeySet(token, config, keySet));
      if (jwt.subject !== 'synthetic-owner' || jwt.email !== 'owner@example.invalid') return denied();
      const permit = env.PERMIT.get(env.PERMIT.idFromName(env.RUN_ID));
      if ((await permit.fetch('https://permit.internal/take')).status !== 204 || Date.now() >= env.END * 1000) return denied();
      const r = await env.TARGET.fetch(new Request(safeUrl, {
        headers: { [override]: env.TARGET_NAME + '="' + env.CANDIDATE + '"' },
      }));
      const body = await r.json();
      if (r.status !== 200 || body.version !== env.CANDIDATE || body.kind !== 'diagnostic'
          || body.run !== env.RUN_ID || Date.now() >= env.END * 1000) return denied();
      return Response.json({ version: body.version, kind: body.kind, run: body.run }, { headers: { 'cache-control':'no-store' } });
    } catch { return denied(); }
  },
};
