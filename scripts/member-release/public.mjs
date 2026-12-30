import application from '../../apps/lythaus-public-api/src/index.ts';
import { addOwnerWaitlistContact, invitationStates, issueInvitation } from '../../apps/lythaus-public-api/src/invitation-codes.ts';
import { primaryDatabase } from '../../packages/db/src/restricted-session.ts';
import { OwnerReports as ExistingReports } from '../owner-check/public.mjs';
import { publicationProbe } from './publication-probe.mjs';

function environment(env, signal) {
  return {
    ...env,
    DB_APP_FRESH: primaryDatabase(env.DB_APP_FRESH,'pscale_api_ewk14m4mlqyx',signal),
    EXPECTED_HOSTNAMES: 'app.lythaus.co', ENVIRONMENT: 'production',
    CORS_ALLOWED_ORIGINS: 'https://app.lythaus.co,https://lythaus.co,https://www.lythaus.co',
    WAITLIST_INVITES_REQUIRED: 'true', TURNSTILE_REQUIRED: 'true',
    // No inherited upload flag may turn the text exception into a media path.
    MEDIA_UPLOADS_ENABLED: 'false',
    TURNSTILE_EXPECTED_HOSTNAMES: 'lythaus.co,www.lythaus.co,app.lythaus.co',
    EMAIL_PROVIDER_MODE: 'cloudflare', TRANSACTIONAL_EMAIL_DISPATCH_ENABLED: 'true',
    invitationCodes: {transition:(...args)=>env.OWNER_AUTHORITY.invitation(...args)},
    checkPublicText: input=>env.JOBS_COMPATIBILITY.checkPublicText(input),
  };
}

export class OwnerReports extends ExistingReports {
  async addWaitlistContact(input,assertion) {
    const owner = await this.env.OWNER_AUTHORITY.administratorReport(assertion);
    if (input.actorId !== owner.userId) return {error:'admin_role_required'};
    try { return await addOwnerWaitlistContact(environment(this.env),input); }
    catch (error) {
      const safe = ['admin_role_required','invalid_email','user_email_exists','waitlist_duplicate'];
      return {error:safe.includes(error.message)?error.message:'waitlist_unavailable'};
    }
  }
  async invitationStates(ids, assertion) {
    await this.env.OWNER_AUTHORITY.administratorReport(assertion);
    return invitationStates(environment(this.env),ids);
  }
  async invite(input,assertion) {
    const owner = await this.env.OWNER_AUTHORITY.administratorReport(assertion);
    if (input.actorId !== owner.userId ||
      await this.env.OWNER_AUTHORITY.invitation(input.waitlistId,input.email,'check') !== true) {
      return {error:'waitlist_invite_not_eligible'};
    }
    try { return await issueInvitation(environment(this.env),input); }
    catch (error) {
      const safe = ['admin_role_required','waitlist_invite_not_eligible','user_email_exists'];
      return {error:safe.includes(error.message)?error.message:'auth_email_dispatch_unavailable'};
    }
  }
}

export default {
  async fetch(request,env) {
    const url = new URL(request.url);
    if (url.origin !== 'https://app.lythaus.co' || !url.pathname.startsWith('/api/') ||
        url.pathname.startsWith('/api/internal/') || url.pathname.startsWith('/api/beta/') ||
        /^\/api\/authenticity\/(?:alpha\/)?cases(?:\/|$)/.test(url.pathname)) {
      return new Response(null,{status:404});
    }
    if(request.method==='POST' && url.pathname==='/api/health') return publicationProbe(request,env);
    const scoped = environment(env,request.signal);
    const response = await application.fetch(request,scoped);
    const headers = new Headers(response.headers);
    headers.set('cache-control','private, no-store');
    headers.set('vary','Origin, Authorization');
    headers.set('x-lythaus-source-sha',env.WORKER_VERSION.tag);
    return new Response(response.body,{status:response.status,headers});
  }
};
