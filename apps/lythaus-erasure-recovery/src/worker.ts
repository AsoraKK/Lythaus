import { WorkerEntrypoint } from 'cloudflare:workers';
import { transaction, type HyperdriveBinding } from '@lythaus/db';
import { createRecoveryService } from './service.ts';
import { sweepRecoveryCopies } from './erasure.ts';
import type { Bucket, RecoveryDependencies } from './protocol.ts';

interface Env {
  RECOVERY_DB: HyperdriveBinding;
  SOURCE_QUARANTINE: Bucket;
  SOURCE_APPROVED: Bucket;
  SOURCE_EXPORTS: Bucket;
  RECOVERY_PRIVATE: Bucket;
}
function dependencies(env: Env): RecoveryDependencies {
  return {
    sources: { quarantine: env.SOURCE_QUARANTINE, approved: env.SOURCE_APPROVED, exports: env.SOURCE_EXPORTS },
    vault: env.RECOVERY_PRIVATE,
    transaction: (operation) => transaction(env.RECOVERY_DB, operation),
  };
}
export class PublicSources extends WorkerEntrypoint<Env> {
  fetch(request: Request) {
    return createRecoveryService('public', dependencies(this.env)).fetch(request);
  }
}
export class JobSources extends WorkerEntrypoint<Env> {
  fetch(request: Request) {
    return createRecoveryService('jobs', dependencies(this.env)).fetch(request);
  }
}
export default {
  fetch() {
    return new Response(null, { status: 404, headers: { 'cache-control': 'no-store' } });
  },
  async scheduled(_event: unknown, env: Env) {
    await sweepRecoveryCopies(dependencies(env));
  },
};
