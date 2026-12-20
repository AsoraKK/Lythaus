import { transactionWithVerifiedFailureCleanup as transaction, type DatabaseClient, type HyperdriveBinding } from '@lythaus/db';
import { hmacLookup } from '@lythaus/security';
import { verifiedHumanAccessIdentity } from './solo-recovery/human-access.ts';
import { SUBJECT_DIAGNOSTIC_SQL, SUBJECT_DIAGNOSTIC_SESSION_SQL } from './solo-recovery/subject-diagnostic.ts';
import { casesSql } from './owner-cases.ts';

const host = 'https://admin-new-core-test.lythaus.co';
const health = '/api/admin/health';
const cases = '/api/admin/moderation/cases';
const assets = ['/flags', '/owner.js', '/owner.css'];
const documentHtml = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Lythaus Admin · Owner testing</title>
<link rel="stylesheet" href="/owner.css"><script defer src="/owner.js"></script></head>
<body><div id="root"></div></body></html>`;
declare const LythausPanel: { js: string; css: string };

type Env = {
  DB_ADMIN_FRESH: HyperdriveBinding;
  DB_PRIVACY_FRESH: HyperdriveBinding;
  ACCESS_SUBJECT_HMAC_KEY: string;
  OWNER_PIN: string;
  ACCESS_TEAM_DOMAIN: string;
  ACCESS_AUDIENCES: string;
  OWNER_SOURCE: string;
  WORKER_VERSION: { id: string; tag: string };
};

async function digest(bytes: Uint8Array) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),
    byte => byte.toString(16).padStart(2,'0')).join('');
}

export const ownerReadLock = "SELECT pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended('lythaus:restricted-owner:read',0)) AS admitted";
const waitForOwnerRead = "SELECT true AS admitted FROM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('lythaus:restricted-owner:read',0))";

export async function verifyOwnerReadSession(client: DatabaseClient, role: string, admitted?: () => boolean, queue = false) {
  if (admitted && !admitted()) throw Error('owner_window');
  await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
  if (admitted) {
    if (!admitted()) throw Error('owner_window');
    await client.query("SET LOCAL transaction_timeout='4s'");
  }
  await client.query("SET LOCAL statement_timeout='3s'");
  if (admitted && !admitted()) throw Error('owner_window');
  const result = await client.query(SUBJECT_DIAGNOSTIC_SESSION_SQL,['xwkb9quljkzd']);
  const row = result.rows[0];
  if (result.rowCount !== 1 || row.database_name !== 'postgres' || row.current_user !== role ||
      row.session_user !== role || row.transaction_read_only !== 'on' || row.branch_primary !== true) throw Error();
  if (admitted) {
    if (!admitted()) throw Error('owner_window');
    if (queue) await client.query("SET LOCAL lock_timeout='1500ms'");
    const lock = await client.query(queue ? waitForOwnerRead : ownerReadLock);
    if (!admitted()) throw Error('owner_window');
    if (lock.rowCount !== 1 || lock.rows[0]?.admitted !== true) throw Error('owner_read_busy');
  }
}

export function createOwnerCheck(verify = verifiedHumanAccessIdentity, run = transaction, admitted?: () => boolean) {
  return async (request: Request, env: Env) => {
    const url = new URL(request.url);
    const headers = new Headers({
      'cache-control': 'private, no-store',
      'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
      'referrer-policy': 'no-referrer',
      'x-content-type-options': 'nosniff',
      'x-frame-options': 'DENY',
    });
    const deny = (status: number) => new Response(null,{status,headers});
    const origin = admitted ? 'https://admin.lythaus.co' : host;
    if (url.origin !== origin || request.method !== 'GET' || request.body !== null ||
        (admitted && (![health,cases].includes(url.pathname) || !admitted())) ||
        ![...assets,health,cases].includes(url.pathname) || url.search || url.hash ||
        ['authorization','cf-access-client-id','cf-access-client-secret','cloudflare-workers-version-overrides'].some(name=>request.headers.has(name)) ||
        (request.headers.has('origin') && request.headers.get('origin') !== origin)) return deny(404);
    const version = env.WORKER_VERSION;
    if (!version?.id || !/^[0-9a-f-]{36}$/.test(version.id) || !/^[0-9a-f]{40}$/.test(version.tag) ||
        version.tag !== env.OWNER_SOURCE || !env.ACCESS_SUBJECT_HMAC_KEY ||
        !/^[a-z0-9-]+\.cloudflareaccess\.com$/.test(env.ACCESS_TEAM_DOMAIN) ||
        !/^[a-f0-9]{64}$/.test(env.ACCESS_AUDIENCES)) return deny(503);
    let identity;
    try {
      identity = await verify(request, {
        ACCESS_TEAM_DOMAIN: env.ACCESS_TEAM_DOMAIN,
        ACCESS_JWKS_URL: 'https://'+env.ACCESS_TEAM_DOMAIN+'/cdn-cgi/access/certs',
        ACCESS_AUDIENCES: env.ACCESS_AUDIENCES,
        ACCESS_RECOVERY_AUDIENCE: env.ACCESS_AUDIENCES,
        freshSince: Math.floor(Date.now()/1000)-3600,
      });
      const pin = await digest(new TextEncoder().encode('lythaus:owner-panel:v1:'+version.tag+':'+identity.email.toLowerCase()));
      if (pin !== env.OWNER_PIN || identity.expiresAt <= Date.now()) return deny(403);
    } catch { return deny(401); }
    headers.set('x-lythaus-source-sha',version.tag);
    headers.set('x-lythaus-worker-version',version.id);
    if (assets.includes(url.pathname)) {
      const [type,body] = url.pathname === '/flags' ? ['text/html',documentHtml]
        : url.pathname === '/owner.js' ? ['text/javascript',LythausPanel.js] : ['text/css',LythausPanel.css];
      headers.set('content-type',type+'; charset=utf-8');
      return new Response(body,{headers});
    }
    headers.set('x-correlation-id',crypto.randomUUID());
    const start = Date.now();
    try {
      const match = await digest(Uint8Array.from(atob(hmacLookup(identity.subject,env.ACCESS_SUBJECT_HMAC_KEY)),c=>c.charCodeAt(0)));
      const ensureOpen = () => { if (admitted && !admitted()) throw Error('owner_window'); };
      ensureOpen();
      const body = await run(env.DB_ADMIN_FRESH,async client=>{
        await verifyOwnerReadSession(client,'pscale_api_llz7lfnin3rf',admitted);
        ensureOpen();
        const members = await client.query(SUBJECT_DIAGNOSTIC_SQL);
        ensureOpen();
        const row = members.rows[0];
        if (members.rowCount !== 1 || members.rows.length !== 1 || row.binding_checksum !== match ||
            row.role !== 'administrator' || row.active !== true || row.revoked !== false ||
            row.principal_deleted !== false || row.principal_status !== 'locked' || row.bootstrap_principal !== true) return null;
        if (url.pathname === cases) {
          const items = (await client.query(casesSql)).rows;
          ensureOpen();
          return {items};
        }
        const stamp = await client.query('SELECT current_timestamp AS database_time');
        ensureOpen();
        return {status:'ok',database:stamp.rows[0]};
      });
      ensureOpen();
      if (!body) return Response.json({error:'admin_role_required'},{status:403,headers});
      if (url.pathname === health) {
        await run(env.DB_PRIVACY_FRESH,async client=>{
          await verifyOwnerReadSession(client,'pscale_api_vh7k6gc2ep8n',admitted);
          ensureOpen();
          await client.query('SELECT 1 FROM privacy.legal_holds WHERE active LIMIT 1');
          ensureOpen();
        });
      }
      ensureOpen();
      if (identity.expiresAt <= Date.now()) return deny(401);
      headers.set('server-timing','db;dur='+String(Date.now()-start));
      return Response.json(body,{headers});
    } catch {
      return Response.json({error:'owner_read_unavailable',correlationId:headers.get('x-correlation-id')},{status:503,headers});
    }
  };
}

export default {fetch:createOwnerCheck()};
