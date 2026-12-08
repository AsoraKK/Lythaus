import { Client, type QueryResultRow } from 'pg';
import { beginDedicatedClientRetirement, closeDedicatedClient } from './autocommit.ts';

export interface DiagnosticHyperdriveBinding {
  readonly connect?: () => unknown;
  readonly scheme?: string;
  readonly host?: string;
  readonly port?: number;
  readonly user?: string;
  readonly password?: string;
  readonly database?: string;
}

const managedHostname = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*hyperdrive\.local$/i;
const virtualPostgresHostname = /^[0-9a-f]{32}\.workers\.alt$/;

function validSessionField(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && !value.includes('\0');
}

export function diagnosticNativeClientConfig(binding: DiagnosticHyperdriveBinding) {
  if (!binding || typeof binding !== 'object' || typeof binding.connect !== 'function') {
    throw new Error('subject_diagnostic_binding_invalid');
  }
  const { host, port, user, password, database } = binding;
  const virtual = typeof host === 'string' && virtualPostgresHostname.test(host);
  if (typeof host !== 'string' || host.length > 253 || !(managedHostname.test(host) || virtual)
    || typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535
    || (virtual && (port !== 5432 || binding.scheme !== 'postgresql'))
    || !validSessionField(user) || !validSessionField(password) || !validSessionField(database)) {
    throw new Error('subject_diagnostic_binding_invalid');
  }
  // This is the native workerd socket. The protected target preflight verifies origin TLS and the trusted CA.
  return { host, port, user, password, database, ssl: false as const };
}

export async function readDiagnosticSnapshot<T extends QueryResultRow>(
  binding: DiagnosticHyperdriveBinding, sql: string, workDeadline: number, signal: AbortSignal,
): Promise<T> {
  const remaining = Math.min(750, workDeadline - performance.now());
  if (signal.aborted || remaining <= 0) throw new Error('subject_diagnostic_deadline');
  const expires = performance.now() + remaining;
  const client = new Client({ ...diagnosticNativeClientConfig(binding),
    connectionTimeoutMillis: Math.ceil(remaining), query_timeout: Math.ceil(remaining) });
  let stopped = false;
  let interrupted = false;
  let rejectRead!: (error: Error) => void;
  const interruption = new Promise<never>((_, reject) => { rejectRead = reject; });
  const abort = () => { interrupted = true; stopped = true; rejectRead(new Error('subject_diagnostic_interrupted')); };
  const retirement = beginDedicatedClientRetirement(client, abort);
  client.on('error', abort);
  signal.addEventListener('abort', abort, {once:true});
  const timer = setTimeout(abort, remaining);
  async function read() {
    await client.connect();
    if (stopped || performance.now() >= expires || client.getTransactionStatus() !== 'I') {
      throw new Error('subject_diagnostic_acquisition_failed');
    }
    const results = await client.query<T>(sql);
    if (stopped || performance.now() >= expires || client.getTransactionStatus() !== 'I'
      || !Array.isArray(results) || results.map(r => r.command).join(',') !== 'SET,SET,SET,SET,SELECT'
      || results[4].rowCount !== 1) throw new Error('subject_diagnostic_transaction_failed');
    return results[4].rows[0] as T;
  }
  try {
    return await Promise.race([read(), interruption]);
  } finally {
    stopped = true;
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
    const socket = retirement.captureSocket();
    try { await closeDedicatedClient(client, socket, {closeMs: 750, forceMs: 250}); }
    finally { retirement.finishCleanup(); }
    if (signal.aborted || interrupted) throw new Error('subject_diagnostic_interrupted');
  }
}
