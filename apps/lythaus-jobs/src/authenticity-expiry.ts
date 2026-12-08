import { purgeAlphaMedia } from '../../../packages/db/src/authenticity-alpha.ts';
import { purgeBetaMedia } from '../../../packages/db/src/authenticity-beta.ts';
import { expireAlphaWork } from './authenticity-alpha.ts';
import { expireBetaWork } from './authenticity-beta.ts';
import { logEvent } from '@lythaus/observability';

export async function reconcilePrivateAuthenticityExpiry(env: Parameters<typeof expireAlphaWork>[0]): Promise<void> {
  if (env.AUTHENTICITY_BETA_STORAGE_ENABLED === 'true') await expireBetaWork(env);
  if (env.AUTHENTICITY_ALPHA_ENABLED === 'true') await expireAlphaWork(env);
  if (!env.ERASURE_RECOVERY) return;
  const betaPending = await purgeBetaMedia(env.DB_JOBS_FRESH, env.MEDIA_QUARANTINE, null, env.ERASURE_RECOVERY);
  const alpha = await purgeAlphaMedia(env.DB_JOBS_FRESH, env.MEDIA_QUARANTINE, null, env.ERASURE_RECOVERY);
  if (betaPending || alpha.pending || alpha.failed) {
    logEvent({ service: 'lythaus-jobs', event: 'private_case_purge_pending', betaPending, alphaPending: alpha.pending, alphaFailed: alpha.failed });
  }
}
