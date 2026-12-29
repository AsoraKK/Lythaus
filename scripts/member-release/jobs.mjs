import { WorkerEntrypoint } from 'cloudflare:workers';
import jobs from '../../apps/lythaus-jobs/src/index.ts';
import { dispatchTransactionalEmailQueueMessage, relayTransactionalEmailOutbox } from '../../apps/lythaus-jobs/src/transactional-email-runtime.ts';
import { primaryDatabase } from '../../packages/db/src/restricted-session.ts';

export {AccountDeleteWorkflow, AccountExportWorkflow, RetentionCleanupWorkflow, AppealLifecycleWorkflow, BackupValidationWorkflow}
  from '../../apps/lythaus-jobs/src/index.ts';

function environment(env) {
  return {
    ...env, ENVIRONMENT:'production',
    DB_JOBS_FRESH: primaryDatabase(env.DB_JOBS_FRESH,'pscale_api_hmrt4jathnoj'),
    DB_PRIVACY_FRESH: primaryDatabase(env.DB_PRIVACY_FRESH,'pscale_api_vh7k6gc2ep8n'),
    EMAIL_PROVIDER_MODE:'cloudflare', EMAIL_FROM:'no-reply@mail.lythaus.co',
    EMAIL_INVITE_BASE_URL:'https://app.lythaus.co/invite',
    EMAIL_PASSWORD_RESET_BASE_URL:'https://lythaus.co/reset-password?token=',
    TRANSACTIONAL_EMAIL_DISPATCH_ENABLED:'true',
    invitationCodes:{transition:(...args)=>env.OWNER_AUTHORITY.invitation(...args)},
  };
}

// Retain the original private service binding. Only signed, committed
// outbox references are accepted. It cannot send a caller-supplied email.
export class OwnerJobs extends WorkerEntrypoint {
  async deliver(message) {
    return dispatchTransactionalEmailQueueMessage(environment(this.env),message);
  }
}

export default {
  async fetch() { return new Response(null,{status:404}); },
  async queue(batch,env) { return jobs.queue(batch,environment(env)); },
  async scheduled(event,env) {
    const scoped=environment(env);
    // The regular schedule includes the mail relay. Recover lost queue
    // hints even if another scheduled task fails before that step.
    try { await jobs.scheduled(event,scoped); }
    catch (error) {
      await relayTransactionalEmailOutbox(scoped);
      throw error;
    }
  }
};
