import assert from 'node:assert/strict';
import { once } from 'node:events';
import net from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';

const hardMs = 5000;
const observerSql = `SELECT clock_timestamp() AS at,
  current_database() = 'postgres' AND NOT pg_is_in_recovery()
    AND current_setting('cluster_name') = 'xwkb9quljkzd' AS primary_ok,
  current_setting('max_connections')::int - current_setting('superuser_reserved_connections')::int
    - current_setting('reserved_connections')::int AS ordinary,
  count(*)::int AS total, count(*) FILTER (WHERE usename = $1)::int AS target,
  count(*) FILTER (WHERE usename = $1 AND state = 'active')::int AS sql,
  count(*) FILTER (WHERE usename = $1 AND state = 'idle')::int AS idle,
  count(*) FILTER (WHERE usename = $1
    AND (xact_start IS NOT NULL OR state LIKE 'idle in transaction%'))::int AS tx,
  count(*) FILTER (WHERE usename = $1 AND state = 'idle in transaction')::int AS idle_tx,
  count(*) FILTER (WHERE wait_event_type = 'Lock')::int AS blocked,
  (SELECT count(*)::int FROM pg_locks l JOIN pg_stat_activity s ON s.pid = l.pid
    WHERE s.usename = $1 AND l.locktype = 'advisory') AS advisory
  FROM pg_stat_activity WHERE datid IS NOT NULL`;

// One synthetic client, one loopback origin lease. A client disconnect alone
// deliberately does not retire this lease. Only the independent SQL observer
// can confirm origin cleanup before test-fixture teardown.
async function holdOriginLease(local, fault) {
  assert.equal(local.host, '127.0.0.1');
  let clientSocket, originSocket, armed = false, admissions = 0;
  const proxy = net.createServer(client => {
    if (++admissions !== 1) { client.destroy(); return; }
    clientSocket = client;
    originSocket = net.connect(local.port, '127.0.0.1');
    client.on('error', () => {});
    originSocket.on('error', () => {});
    client.on('data', chunk => {
      // Retain the origin after a client-side protocol Terminate.
      if (armed && chunk[0] === 0x58) return;
      if (!originSocket.destroyed) originSocket.write(chunk);
    });
    originSocket.on('data', chunk => {
      if (armed && fault === 'slow_first_reply') return;
      if (!client.destroyed) client.write(chunk);
    });
    originSocket.on('close', () => client.end());
  });
  proxy.listen(0, '127.0.0.1');
  await once(proxy, 'listening');
  return {
    port: proxy.address().port,
    onQuery(sql) {
      if (sql.startsWith('SET TRANSACTION READ ONLY;')) {
        armed = true;
        return sql + (fault === 'slow_first_reply' ? '; SELECT pg_catalog.pg_sleep(0.3)' : '; SELECT pg_catalog.pg_sleep(5)');
      }
      return sql;
    },
    get armed() { return armed; },
    get admissions() { return admissions; },
    async close() {
      clientSocket?.destroy();
      originSocket?.destroy();
      await new Promise(resolve => proxy.close(resolve));
    },
  };
}

export async function rehearseOriginDeadlines({ root, local, binding, activity, setFault, role = 'fixture_1243_reader', signedRequest }) {
  async function observe() {
    const start = performance.now();
    const { rows: [row] } = await root.query({text:observerSql, values:[role], query_timeout:500});
    assert.ok(performance.now() - start < 500 && row.primary_ok && row.ordinary === 22
      && row.total - row.target <= 4 && row.target <= 5 && row.total <= 19
      && row.blocked === 0, 'observer threshold or identity failed');
    return row;
  }
  const cases = signedRequest ? ['slow_first_reply','stalled_transaction','monitor_loss'] : ['slow_first_reply','stalled_transaction'];
  for (const [i, fault] of cases.entries()) {
    const relay = await holdOriginLease(local, fault);
    try {
      const first = await observe();
      await delay(15050);
      const second = await observe();
      assert.ok(second.at - first.at >= 15000 && first.target === 0 && second.target === 0);
      setFault(relay);
      const now = Math.floor(Date.now()/1000);
      const started = performance.now();
      let status, responseMs, sawActive = false, sawIdleTx = false;
      const controller = new AbortController();
      const run = signedRequest ? signedRequest(controller.signal) : activity.fetch(new Request('https://fixture.internal/health'), {
        FIXTURE_POOL:binding, START:now - 1, END:now + 299, RUN_ID:'fixture-1243-1-' + (i + 1),
        WORKER_VERSION:{id:'synthetic'},
      });
      const request = run.then(response => { status = response.status; responseMs = Math.ceil(performance.now() - started); });
      let row, elapsed;
      do {
        const tick = performance.now();
        row = await observe();
        sawActive ||= row.sql > 0;
        if (fault === 'monitor_loss' && sawActive && !controller.signal.aborted) controller.abort();
        sawIdleTx ||= row.idle_tx > 0;
        elapsed = Math.ceil(performance.now() - started);
        if (elapsed >= hardMs || (status && row.idle === row.target && row.tx === 0 && row.advisory === 0)) break;
        await delay(Math.max(0, Math.min(250 - (performance.now() - tick), hardMs - elapsed)));
      } while (true);
      const clean = elapsed < hardMs && status === (signedRequest ? 404 : 503) && row.sql === 0 && row.tx === 0
        && row.idle === row.target && row.advisory === 0;
      console.log('DISPOSABLE_ORIGIN', JSON.stringify({fault, handler:signedRequest ? 'signed_membership' : 'pool_activity', requests:relay.admissions,
        time:row.at, preSamples:[first.at,second.at], status, responseMs, elapsed,
        sawActive, sawIdleTx, activeSql:row.sql, openTransactions:row.tx,
        originSessions:row.target, advisoryLocks:row.advisory, clean}));
      assert.ok(relay.armed && relay.admissions === 1 && sawActive);
      assert.ok(clean, 'origin cleanup unverified at hard deadline');
      await request;
    } finally {
      setFault(undefined);
      await relay.close();
      for (let i = 0; i < 20 && (await observe()).target > 0; i++) await delay(25);
      assert.equal((await observe()).target, 0, 'disposable fixture teardown incomplete');
    }
  }
}
