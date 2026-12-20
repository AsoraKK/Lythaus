import handler from '../../apps/lythaus-jobs/src/index.ts';
import { applicationEntry } from './application-entry.mjs';
import { WorkerEntrypoint, WorkflowEntrypoint } from 'cloudflare:workers';
import { controlledMail } from './controlled-mail.mjs';

export class OwnerJobs extends WorkerEntrypoint {
  async deliver(message,assertion,stamp) {
    return controlledMail(this.env,message,assertion,stamp);
  }
}

class Paused extends WorkflowEntrypoint {
  async run() { throw Error('restricted_background_fenced'); }
}
export class AccountDeleteWorkflow extends Paused {}
export class AccountExportWorkflow extends Paused {}
export class RetentionCleanupWorkflow extends Paused {}
export class AppealLifecycleWorkflow extends Paused {}
export class BackupValidationWorkflow extends Paused {}

export default applicationEntry('jobs',handler,env=>env.OWNER_AUTHORITY,{jobs:"pscale_api_hmrt4jathnoj",privacy:"pscale_api_vh7k6gc2ep8n"});
