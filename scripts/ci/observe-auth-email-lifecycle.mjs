import { parseRealEmailAcceptanceEvidence } from './real-email-acceptance-evidence.mjs';

const ACCOUNT = 'e5b7ae46e04698f507b7e4b3d4ef1af0';
const QUEUE = 'lythaus-email-lifecycle-dev';
const EVENTS = ['message.delivered', 'message.deferred', 'message.bounced', 'message.failed', 'message.rejected', 'message.complained'].sort();

export async function lifecycleSubscription(env) {
  const token = env.CLOUDFLARE_API_TOKEN;
  if (env.CLOUDFLARE_ACCOUNT_ID !== ACCOUNT || !token || /\s/.test(token)) {
    throw new Error('cloudflare_lifecycle_observer_unavailable');
  }
  const read = async path => {
    const stage = path.startsWith('/queues?') ? 'queues' : 'subscriptions';
    let reason = 'cloudflare_lifecycle_observation_unavailable';
    try {
      const response = await fetch('https://api.cloudflare.com/client/v4/accounts/' + ACCOUNT + path, {
        method: 'GET', headers: { authorization: 'Bearer ' + token },
        redirect: 'manual', signal: AbortSignal.timeout(12_000),
      });
      if (!response.ok || response.redirected) {
        if (Number.isInteger(response.status) && response.status >= 400 && response.status < 600) {
          reason = 'cloudflare_lifecycle_' + stage + '_http_' + response.status;
        }
        throw new Error();
      }
      const body = await response.json();
      if (body?.success !== true || !Array.isArray(body.result)
        || body.result_info?.total_count > body.result.length || body.result_info?.total_pages > 1) throw new Error();
      return body.result;
    } catch (error) {
      if (error?.name === 'TimeoutError') reason = 'cloudflare_lifecycle_' + stage + '_timeout';
      throw new Error(reason);
    }
  };
  const queues = await read('/queues?per_page=100');
  const queue = queues.filter(item => item?.queue_name === QUEUE || item?.name === QUEUE);
  const id = queue[0]?.queue_id ?? queue[0]?.id;
  if (queue.length !== 1 || !id || typeof id !== 'string') throw new Error('cloudflare_lifecycle_queue_ambiguous');
  const subscriptions = await read('/event_subscriptions/subscriptions?per_page=100');
  const matches = subscriptions.filter(item => item?.destination?.queue_id === id
    && item.source?.type === 'email.sending' && (item.source.domain ?? item.source.sending_domain) === 'mail.lythaus.co');
  const events = matches[0]?.events;
  if (matches.length !== 1 || matches[0].enabled !== true || !Array.isArray(events)
    || events.length !== EVENTS.length || !EVENTS.every(event => events.includes(event))) {
    throw new Error('cloudflare_lifecycle_subscription_drift');
  }
  return {
    source: 'cloudflare_email_sending_queue_subscription_observation', domain: 'mail.lythaus.co',
    status: 'enabled', events: EVENTS.map(event => event.slice(8)), observedAt: new Date().toISOString(),
  };
}

export async function observeProviderForRun(body, releaseSha, acceptanceRunId, env, expectedCandidate) {
  if (body?.status !== 'PROVIDER_CHECK_REQUIRED' || body.source !== 'runtime_observation'
    || body.releaseSha !== releaseSha || body.acceptanceRunId !== acceptanceRunId
    || !expectedCandidate?.workerName || !expectedCandidate.workerVersionId
    || body.candidate?.workerName !== expectedCandidate.workerName
    || body.candidate?.workerVersionId !== expectedCandidate.workerVersionId
    || Object.hasOwn(body, 'lifecycleSubscription')) throw new Error('auth_acceptance_observer_binding_mismatch');
  const observed = await lifecycleSubscription(env);
  return parseRealEmailAcceptanceEvidence({ ...body, status: 'PASSED', lifecycleSubscription: observed }, releaseSha, expectedCandidate);
}
