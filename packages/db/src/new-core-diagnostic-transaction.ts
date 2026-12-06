import { Client } from 'pg';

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

export async function diagnosticReadOnlyTransaction<T>(
  binding: DiagnosticHyperdriveBinding,
  work: (client: Client) => Promise<T>,
): Promise<T> {
  const client = new Client({
    ...diagnosticNativeClientConfig(binding),
    connectionTimeoutMillis: 3000,
    query_timeout: 5000,
  });
  let begun = false;
  let connectionFailed = false;
  const onError = () => { connectionFailed = true; };
  client.on('error', onError);
  try {
    await client.connect();
    const started = await client.query('BEGIN READ ONLY');
    if (started.command !== 'BEGIN') throw new Error('subject_diagnostic_transaction_failed');
    begun = true;
    await client.query("SET LOCAL transaction_timeout = '8s'");
    const result = await work(client);
    if (connectionFailed) throw new Error('subject_diagnostic_transaction_failed');
    const committed = await client.query('COMMIT');
    if (committed.command !== 'COMMIT' || connectionFailed) throw new Error('subject_diagnostic_transaction_failed');
    return result;
  } catch (error) {
    if (begun) await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    try { await client.end(); } finally { client.removeListener('error', onError); }
  }
}
