import { WorkerEntrypoint } from 'cloudflare:workers';
import admin, { lookupAdmin } from '../../apps/lythaus-admin-api/src/index.ts';
import { invitationTransition } from '../../apps/lythaus-admin-api/src/invitation-authority.ts';
import { primaryDatabase } from '../../packages/db/src/restricted-session.ts';
import { ownerEmailDigest } from './identity.mjs';
import { TEXT_PUBLICATION_POLICY } from '../../packages/authenticity/src/text-publication.ts';

function environment(env, signal) {
  const audience = env.ACCESS_AUDIENCES?.split(',')[0];
  const team = env.ACCESS_TEAM_DOMAIN;
  if (!/^[a-f0-9]{64}$/.test(audience) || !/^[a-z0-9-]+\.cloudflareaccess\.com$/.test(team)) throw Error('access_unavailable');
  return {
    ...env, ownerEmailDigest, activeTextPolicy:TEXT_PUBLICATION_POLICY,
    ACCESS_AUDIENCES: audience, ACCESS_JWKS_URL: 'https://'+team+'/cdn-cgi/access/certs',
    EXPECTED_HOSTNAMES: 'admin.lythaus.co', CORS_ALLOWED_ORIGINS: 'https://admin.lythaus.co',
    DB_ADMIN_FRESH: primaryDatabase(env.DB_ADMIN_FRESH,'pscale_api_llz7lfnin3rf',signal),
    DB_PRIVACY_FRESH: primaryDatabase(env.DB_PRIVACY_FRESH,'pscale_api_vh7k6gc2ep8n',signal),
  };
}

// No public request can select an RPC method. Private calls require the
// same verified human as the Admin UI, including the enrolled subject.
export class OwnerAuthority extends WorkerEntrypoint {
  async administratorReport(assertion) {
    if (typeof assertion !== 'string' || !assertion) throw Error('access_required');
    const request = new Request('https://admin.lythaus.co/api/admin/health',
      {headers:{'cf-access-jwt-assertion':assertion}});
    const actor = await lookupAdmin(request, environment(this.env));
    return {cutoff: Date.now()+30000, userId: actor.userId};
  }
  async invitation(id,email,action) {
    return invitationTransition(environment(this.env),id,email,action);
  }
}

export default {
  async fetch(request,env) {
    const url = new URL(request.url);
    if (url.origin !== 'https://admin.lythaus.co' || !url.pathname.startsWith('/api/admin/') ||
        /^\/api\/admin\/(?:authenticity\/(?:alpha\/)?cases|production-auth-acceptance)(?:\/|$)/.test(url.pathname)) {
      return new Response(null,{status:404});
    }
    const assertion = request.headers.get('cf-access-jwt-assertion');
    if (!assertion) return new Response(null,{status:401});
    const scoped = environment(env,request.signal);
    const read = (name,ids=[]) => env.OWNER_REPORTS.summary(name,ids,assertion);
    scoped.ownerReports = {activity:ids=>read('activity',ids),verification:()=>read('verification'),delivery:()=>read('delivery')};
    scoped.invitationCodes = {
      states:ids=>env.OWNER_REPORTS.invitationStates(ids,assertion),
      addContact:async input=>{
        const response = await env.OWNER_REPORTS.addWaitlistContact(input,assertion);
        if (response.error) throw Error(response.error);
        return response;
      },
      issue:async input=>{
        const response = await env.OWNER_REPORTS.invite(input,assertion);
        if (response.error) throw Error(response.error);
        return response;
      },
    };
    const response = await admin.fetch(request,scoped);
    const headers = new Headers(response.headers);
    headers.set('cache-control','private, no-store');
    return new Response(response.body,{status:response.status,headers});
  },
};
