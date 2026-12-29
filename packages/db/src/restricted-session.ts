import type { Client } from 'pg';
import type { HyperdriveBinding } from './index.ts';

export interface OwnerWindow {
  readonly readOnly?: boolean;
  readonly adminRead?: boolean;
  readonly role: string;
  readonly cutoff: number;
  readonly signal: AbortSignal;
  readonly current: () => Promise<boolean>;
  readonly uncertain: () => void;
}

const bindings = new WeakMap<HyperdriveBinding, { source: HyperdriveBinding; window: OwnerWindow }>();
const productionSessions = new WeakSet<OwnerWindow>();

// Per-request database limits protect the primary independently of member
// access. Keep the branch, login and pre-commit checks on every transaction.
// The owner rehearsal's three global slots are not an application limit.
export function primaryDatabase(source: HyperdriveBinding, role: string, signal = new AbortController().signal) {
  const cutoff = Date.now() + 120_000;
  const binding = ownerDatabase(source, {
    role, signal, cutoff, current: async () => !signal.aborted && Date.now() < cutoff,
    uncertain: () => console.error('primary_commit_uncertain'),
  });
  productionSessions.add(bindings.get(binding)!.window);
  return binding;
}

export function ownerDatabase(source: HyperdriveBinding, window: OwnerWindow): HyperdriveBinding {
  if (!source || bindings.has(source) || !/^pscale_api_[a-z0-9]{12}$/.test(window.role)) throw Error('owner_binding');
  const key = Object.freeze({ get connectionString(): string { throw Error('owner_unmanaged_connection'); } });
  bindings.set(key, {source, window: Object.freeze({...window})});
  return key;
}

export function ownerSession(binding: HyperdriveBinding) {
  return bindings.get(binding);
}

export function checkDeadline(scope: OwnerWindow, margin = 5000) {
  if (!Number.isSafeInteger(scope.cutoff) || scope.signal.aborted || Date.now() + margin >= scope.cutoff)
    throw Error('owner_window_closed');
}

async function refresh(scope: OwnerWindow) {
  checkDeadline(scope);
  if (await scope.current() !== true) throw Error('owner_writer_fenced');
  checkDeadline(scope);
}

const identity = `SELECT current_database() = 'postgres' AND NOT pg_catalog.pg_is_in_recovery()
  AND current_user = $1 AND session_user = $1
  AND 'xwkb9quljkzd' = ANY(pg_catalog.regexp_split_to_array(current_setting('cluster_name'), '[^a-z0-9]+'))
  AND pg_catalog.clock_timestamp() < pg_catalog.to_timestamp(($2::bigint - 5000) / 1000.0) AS permitted`;
const acquire = "SELECT pg_catalog.pg_try_advisory_xact_lock(171022, $1) AS admitted";

const rateLimit = "INSERT INTO system.rate_limit_windows (scope, subject_hash, window_started_at, request_count, expires_at) VALUES ('admin-api', $1, $2, 1, $2::timestamptz + interval '2 minutes') ON CONFLICT (scope, subject_hash, window_started_at) DO UPDATE SET request_count = system.rate_limit_windows.request_count + 1 WHERE system.rate_limit_windows.request_count < 120 RETURNING request_count";
const auditRead = /^INSERT INTO system\.audit_events \(id, actor_id, action, target_type, (?:target_id, )?reason_code, correlation_id(?:, metadata)?\) VALUES \(\$1, \$2, '(?:marketing\.waitlist_viewed|identity\.(?:users_viewed|user_viewed|auth_summary_viewed|email_health_viewed))', '[a-z_.]+', (?:(?:NULL|\$3), )?'[A-Z_]+', \$[34](?:, (?:\$4|'\{\}')::jsonb)?\)$/;

export async function restrictedClient(client: Client, scope: OwnerWindow) {
  checkDeadline(scope);
  if (scope.readOnly) await client.query('SET TRANSACTION READ ONLY');
  const production = productionSessions.has(scope);
  await client.query(production ? "SET LOCAL transaction_timeout = '30s'" : "SET LOCAL transaction_timeout = '4s'");
  await client.query("SET LOCAL statement_timeout = '2500ms'");
  await client.query("SET LOCAL lock_timeout = '500ms'");
  await refresh(scope);
  let admission: Promise<void> | undefined;
  let securityRecord = false;
  let failed = false;
  async function admit() {
    checkDeadline(scope);
    const result = await client.query(identity, [scope.role, scope.cutoff]);
    if (result.rowCount !== 1 || result.rows[0]?.permitted !== true) throw Error('owner_primary_mismatch');
    if (production) return;
    for (let slot = 1; slot <= 3; slot++) {
      if ((await client.query(acquire, [slot])).rows[0]?.admitted === true) return;
    }
    throw Error('owner_capacity_busy');
  }
  const view = {
    async query(sql: string, values?: unknown[]) {
      try {
        checkDeadline(scope);
        if (typeof sql !== 'string' || (values !== undefined && !Array.isArray(values))) throw Error('owner_sql_shape');
        const text = sql.trim();
        const isolation = /^SET TRANSACTION (?:ISOLATION LEVEL (?:REPEATABLE READ|SERIALIZABLE)(?:, READ ONLY)?|READ ONLY)$/i;
        if (!admission && isolation.test(text)) return await client.query(text);
        if (scope.adminRead) {
          if (securityRecord) throw Error('admin_security_record_only');
          if (!admission) {
            const statement = text.replace(/\s+/g, ' ');
            securityRecord = statement === rateLimit || auditRead.test(statement);
            if (!securityRecord) await client.query('SET TRANSACTION READ ONLY');
          }
          if (!securityRecord && !/^(?:select|with)\b/i.test(text)) throw Error('admin_read_only');
        }
        if (!/^(?:select|with|insert|update|delete)\b/i.test(text)
          && !/^(?:SAVEPOINT|ROLLBACK TO SAVEPOINT|RELEASE SAVEPOINT) [a-z_]+$/i.test(text)
          && !/^SET LOCAL statement_timeout = '1500ms'$/i.test(text)) throw Error('owner_sql_control');
        await (admission ??= admit());
        checkDeadline(scope);
        const command = { text, values: values ?? [], queryMode: 'extended' };
        return client.query(command);
      } catch (error) {
        failed = true;
        throw error;
      }
    },
  };
  return {
    view: view as unknown as Client,
    async beforeCommit() {
      if (failed) throw Error('owner_transaction_refused');
      await (admission ??= admit());
      await refresh(scope);
      const final = await client.query(identity, [scope.role, scope.cutoff]);
      if (final.rows[0]?.permitted !== true || failed) throw Error('owner_commit_cutoff');
      checkDeadline(scope);
    },
  };
}
