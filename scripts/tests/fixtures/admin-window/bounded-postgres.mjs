import assert from 'node:assert/strict';
import { once } from 'node:events';
import net from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';

const caps = { other: 4, isolated: 10, admin: 5, total: 19 };
const hardMs = 5000;
const workMs = 3000;
const acquireMs = 750;
const label = 'disposable-window-client';

function within(promise, ms, reason) {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => {
    timer = setTimeout(() => reject(Error(reason)), Math.max(0, ms));
  })]).finally(() => clearTimeout(timer));
}

function checkSample(row) {
  for (const [key, cap] of Object.entries(caps)) {
    assert.ok(Number.isInteger(row[key]) && row[key] >= 0 && row[key] <= cap, 'primary_limit');
  }
  assert.equal(row.other + row.isolated + row.admin, row.total, 'sample_incomplete');
  assert.ok(row.primary && row.blocked === 0, 'primary_contention');
}

export async function rehearseBoundedWindow({ Client, local, login, root, sessionSql, lockSql, memberSql }) {
  assert.equal(local.host, '127.0.0.1');
  const sql = `SELECT clock_timestamp() AS observed,
    NOT pg_is_in_recovery() AND current_setting('cluster_name') = 'xwkb9quljkzd' AS primary,
    count(*) FILTER (WHERE usename <> $1 AND usename <> 'fixture_isolated')::int AS other,
    count(*) FILTER (WHERE usename = 'fixture_isolated')::int AS isolated,
    count(*) FILTER (WHERE usename = $1)::int AS admin, count(*)::int AS total,
    count(*) FILTER (WHERE wait_event_type = 'Lock')::int AS blocked,
    count(*) FILTER (WHERE application_name = $2 AND xact_start IS NOT NULL)::int AS active,
    count(*) FILTER (WHERE application_name = $2)::int AS tagged
    FROM pg_stat_activity WHERE datid IS NOT NULL`;
  const sample = async () => (await root.query(sql, [login, label])).rows[0];
  const pre = await sample();
  checkSample(pre);
  await sleep(15050);
  const next = await sample();
  checkSample(next);
  assert.ok(next.observed - pre.observed >= 15000);
  console.log('Disposable primary baseline', ...[pre, next].map(row => JSON.stringify({
    utc: row.observed, other: row.other, isolated: row.isolated, admin: row.admin, total: row.total,
  })));

  async function attempt(fault = 'none', port = local.port) {
    const start = performance.now();
    const client = new Client({ ...local, port, user: login, application_name: label });
    let connectionStarted = false;
    let activeSeen = false;
    let acquired = false;
    let outcome;
    let closed = false;
    let interrupted = false;
    let timeout;
    let poll;
    let rejectStop;
    const stop = new Promise((_, reject) => { rejectStop = reject; });
    const retire = () => {
      if (connectionStarted) client.connection.stream.destroy();
    };
    const abort = reason => {
      if (interrupted) return;
      interrupted = true;
      rejectStop(Error(reason));
      retire();
    };
    client.on('error', () => abort('connection_error'));
    const remaining = () => hardMs - (performance.now() - start);
    const workTimer = setTimeout(() => abort('work_deadline'), workMs);
    async function monitor() {
      const during = await within(sample(), 500, 'missing_monitor');
      if (interrupted) return;
      if (fault === 'monitor_gap' && activeSeen) throw Error('missing_monitor');
      if (fault === 'threshold' && activeSeen) checkSample({ ...during, other: caps.other + 1 });
      checkSample(during);
      activeSeen ||= during.active === 1;
    }
    function scheduleMonitor() {
      poll = setTimeout(async () => {
        try {
          await monitor();
          if (!interrupted) scheduleMonitor();
        } catch (error) { abort(error.message); }
      }, 250);
    }
    async function work() {
      if (fault === 'preconnect_deadline') await sleep(workMs + 100);
      if (interrupted) throw Error('work_deadline');
      connectionStarted = true;
      timeout = setTimeout(() => abort('slow_acquisition'), acquireMs);
      await client.connect();
      await client.query('BEGIN READ ONLY');
      await client.query("SET LOCAL transaction_timeout = '1500ms'; SET LOCAL statement_timeout = '750ms'; SET LOCAL lock_timeout = '100ms'");
      const { rows: [identity] } = await client.query(sessionSql, ['xwkb9quljkzd']);
      assert.deepEqual(identity, { database_name:'postgres', current_user:login, session_user:login,
        transaction_read_only:'on', branch_primary:true });
      clearTimeout(timeout);
      acquired = true;
      const lock = await client.query(lockSql);
      if (!lock.rows[0].acquired) throw Error('contention');
      // The controller requires an independent, fresh observation while this
      // exact transaction is still open. No monitor contact means no lookup.
      await monitor();
      assert.ok(activeSeen, 'no_inflight_observation');
      scheduleMonitor();
      if (['sql_timeout','monitor_gap','threshold'].includes(fault)) await client.query('SELECT pg_sleep(5)');
      const members = await client.query(memberSql);
      assert.equal(members.rowCount, 1);
      assert.ok(members.rows[0].bootstrap_principal && members.rows[0].active);
      await client.query('COMMIT');
    }
    try {
      await Promise.race([work(), stop]);
      outcome = 'passed';
    } catch (error) {
      outcome = error.code === '57014' ? 'statement_timeout' : error.message;
      if (error.code === 'ECONNREFUSED') outcome = 'connection_error';
    } finally {
      clearTimeout(workTimer);
      clearTimeout(timeout);
      clearTimeout(poll);
      interrupted = true;
      retire();
      // Direct fixture sockets must be closed. A pooled hosted origin can
      // remain idle, so its acceptance instead checks lease, transaction and lock.
      if (connectionStarted) {
        await within(client.end().catch(() => {}), remaining(), 'cleanup_unknown');
      }
      do {
        const row = await within(sample(), Math.min(500, remaining()), 'cleanup_unknown');
        if (row.tagged === 0 && row.active === 0) { closed = true; break; }
        await sleep(20);
      } while (remaining() > 0);
    }
    assert.ok(closed && remaining() > 0, 'cleanup_unknown');
    console.log('Disposable attempt', JSON.stringify({ fault, outcome, acquired, activeSeen,
      cleanupVerified:true, elapsedMs:Math.ceil(performance.now() - start) }));
    return { outcome, activeSeen, connectionStarted };
  }

  assert.equal((await attempt()).outcome, 'passed');
  assert.equal((await attempt('sql_timeout')).outcome, 'statement_timeout');
  assert.equal((await attempt('monitor_gap')).outcome, 'missing_monitor');
  assert.match((await attempt('threshold')).outcome, /primary_limit/);
  await root.query('BEGIN');
  try {
    assert.ok((await root.query(lockSql)).rows[0].acquired);
    assert.equal((await attempt('held_lock')).outcome, 'contention');
  } finally { await root.query('ROLLBACK'); }
  const stalled = net.createServer(socket => { socket.resume(); });
  stalled.listen(0, '127.0.0.1');
  await once(stalled, 'listening');
  try {
    const peerClosed = once(stalled, 'connection').then(([socket]) => once(socket, 'close'));
    const started = performance.now();
    assert.equal((await attempt('stalled_handshake', stalled.address().port)).outcome, 'slow_acquisition');
    await within(peerClosed, hardMs - (performance.now() - started), 'upstream_socket_open');
    assert.ok(performance.now() - started < hardMs);
  } finally { await new Promise(resolve => stalled.close(resolve)); }
  const disposablePort = net.createServer();
  disposablePort.listen(0, '127.0.0.1');
  await once(disposablePort, 'listening');
  const closedPort = disposablePort.address().port;
  await new Promise(resolve => disposablePort.close(resolve));
  assert.equal((await attempt('refused_connect', closedPort)).outcome, 'connection_error');
  const late = await attempt('preconnect_deadline');
  assert.ok(late.outcome === 'work_deadline' && !late.connectionStarted);
  await sleep(150);
  assert.equal((await sample()).tagged, 0);
  await root.query('BEGIN READ ONLY');
  try {
    assert.ok((await root.query(lockSql)).rows[0].acquired);
    assert.equal((await root.query(memberSql)).rowCount, 1);
    assert.equal((await root.query('SELECT count(*)::int AS n FROM system.audit_events')).rows[0].n, 1);
  } finally { await root.query('ROLLBACK'); }
}
