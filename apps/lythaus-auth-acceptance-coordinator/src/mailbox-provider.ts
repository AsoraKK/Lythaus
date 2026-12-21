type DnsAnswer = { type?: number; data?: string };

export function mailboxDomain(email: string): string {
  const match = /^[^@\s]+@([a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,63})$/i.exec(email);
  if (!match || match[1].includes('..') || match[1].length > 253) throw new Error('acceptance_mailbox_invalid');
  return match[1].toLowerCase();
}

function classifyMx(body: unknown, ownerOnly: boolean) {
  const result = body as { Status?: number; TC?: boolean; Answer?: DnsAnswer[] } | null;
  if (!result || result.Status !== 0 || result.TC === true || !Array.isArray(result.Answer)) throw new Error('acceptance_mailbox_provider_unknown');
  const providers = result.Answer.filter(answer => answer.type === 15).map(answer => {
    const host = /^\d+\s+([a-z0-9.-]+)\.?$/i.exec(answer.data ?? '')?.[1].replace(/\.$/, '').toLowerCase();
    if (host && /^(?:alt[1-4]\.)?gmail-smtp-in\.l\.google\.com$/.test(host)) return 'google';
    if (host === 'smtp.google.com' || host?.endsWith('.aspmx.l.google.com') || host === 'aspmx.l.google.com' || host?.endsWith('.aspmx.googlemail.com')) return 'google';
    if (host?.endsWith('.protection.outlook.com')) return 'microsoft';
    if (ownerOnly && host && /^(?:mx|smtpin)[23]?\.zoho\.com$/.test(host)) return 'zoho';
    throw new Error('acceptance_mailbox_provider_unknown');
  });
  if (providers.length === 0 || new Set(providers).size !== 1) throw new Error('acceptance_mailbox_provider_unknown');
  return providers[0];
}

export function classifyMailboxMx(body: unknown) {
  return classifyMx(body, false);
}

export function ownerMailboxPair(initial: string, resend: string): boolean {
  return (initial === 'google' && (resend === 'microsoft' || resend === 'zoho'))
    || (resend === 'google' && (initial === 'microsoft' || initial === 'zoho'));
}

type MailboxFailure = 'missing' | 'invalid' | 'dns_timeout' | 'dns_transport' | 'dns_http'
  | 'dns_redirect' | 'dns_json' | 'dns_answer' | 'mx_unrecognized';

export class MailboxObservationError extends Error {
  readonly category: string;
  constructor(category: string, message = 'acceptance_mailbox_provider_unknown') {
    super(message);
    this.category = category;
  }
}

export function observeMailboxProviders(primary: string, resend: string) {
  return observe(primary, resend, false);
}

export function observeOwnerMailboxProviders(primary: string, resend: string) {
  return observe(primary, resend, true);
}

async function observe(primary: string, resend: string, ownerOnly: boolean) {
  const failure = (index: number, reason: MailboxFailure) => new MailboxObservationError(
    (index === 0 ? 'primary_' : 'secondary_') + reason,
    reason === 'invalid' || reason === 'missing' ? 'acceptance_mailbox_invalid' : undefined);
  const domains = [primary, resend].map((email, i) => {
    if (!email) throw failure(i, 'missing');
    try { return mailboxDomain(email); } catch { throw failure(i, 'invalid'); }
  });
  if (domains[0] === domains[1]) throw new MailboxObservationError('same_domain', 'acceptance_second_mail_provider_required');
  const providers = await Promise.all(domains.map(async (domain, i) => {
    let response: Response;
    const signal = AbortSignal.timeout(5000);
    try {
      response = await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(domain)}&type=MX`, {
        headers: { accept: 'application/dns-json' }, redirect: 'manual', signal,
      });
    } catch { throw failure(i, signal.aborted ? 'dns_timeout' : 'dns_transport'); }
    if (!response.ok) throw failure(i, response.status >= 300 && response.status < 400 ? 'dns_redirect' : 'dns_http');
    let body: {Status?: number; TC?: boolean; Answer?: DnsAnswer[]} | null;
    try { body = await response.json(); } catch { throw failure(i, signal.aborted ? 'dns_timeout' : 'dns_json'); }
    if (body?.Status !== 0 || body.TC === true || !Array.isArray(body.Answer)
      || !body.Answer.some(a => a?.type === 15)) throw failure(i, 'dns_answer');
    try { return ownerOnly ? classifyMx(body, true) : classifyMailboxMx(body); } catch { throw failure(i, 'mx_unrecognized'); }
  }));
  if (providers[0] === providers[1]) throw new MailboxObservationError('same_provider', 'acceptance_second_mail_provider_required');
  if (ownerOnly && !ownerMailboxPair(providers[0], providers[1]))
    throw new MailboxObservationError('unsupported_pair', 'acceptance_mailbox_provider_unknown');
  return { source: 'dns_mx_observation', initial: providers[0], resend: providers[1], observedAt: new Date().toISOString() };
}
