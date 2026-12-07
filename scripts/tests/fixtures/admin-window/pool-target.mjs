import { Client } from 'pg';
import { beginDedicatedClientRetirement, closeDedicatedClient } from '../../../../packages/db/src/autocommit.ts';
import { diagnosticNativeClientConfig } from '../../../../packages/db/src/new-core-diagnostic-transaction.ts';

// One simple-query message is one implicit PostgreSQL transaction. The origin
// commits or rolls it back even when the client cannot send another message.
const probeSql = `SET TRANSACTION READ ONLY;
  SET LOCAL transaction_timeout = '1500ms';
  SET LOCAL statement_timeout = '750ms';
  SET LOCAL lock_timeout = '100ms';
  SELECT current_database() = 'lythaus_diag_1243_fixture'
    AND current_user = 'fixture_1243_reader' AND session_user = current_user
    AND current_setting('transaction_read_only') = 'on' AND NOT pg_is_in_recovery() AS verified`;

// Separate, private hosted fixture for producing one identifiable pool observation.
// It has no public target routes and accepts only service-binding health requests.
export default {
  async fetch(request, env) {
    const started = performance.now();
    const headers = { 'cache-control':'no-store', 'x-fixture-version':env.WORKER_VERSION.id };
    const stopped = () => new Response(null, {status:503, headers});
    const now = Date.now();
    const start = Number(env.START);
    const end = Number(env.END);
    if (request.url !== 'https://fixture.internal/health' || request.method !== 'GET'
        || !/^fixture-1243-[1-9][0-9]*-[1-9][0-9]*$/.test(env.RUN_ID)
        || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end - start > 300
        || now < start * 1000 || now + 5000 >= end * 1000
        || env.FIXTURE_POOL?.database !== 'lythaus_diag_1243_fixture') return stopped();
    const client = new Client({ ...diagnosticNativeClientConfig(env.FIXTURE_POOL),
      connectionTimeoutMillis:750, query_timeout:750 });
    let timer;
    let error = false;
    let rejectStop;
    let ok = false;
    const stop = new Promise((_, reject) => { rejectStop = reject; });
    const abort = () => {
      error = true;
      rejectStop(Error('fixture_stopped'));
    };
    client.on('error', abort);
    const retirement = beginDedicatedClientRetirement(client, abort);
    async function read() {
      await client.connect();
      if (error || client.getTransactionStatus() !== 'I') {
        abort();
        return;
      }
      const result = await client.query(probeSql);
      clearTimeout(timer);
      if (error || performance.now() - started >= 750 || client.getTransactionStatus() !== 'I'
          || !Array.isArray(result) || result.map(item => item.command).join(',') !== 'SET,SET,SET,SET,SELECT'
          || result[4].rowCount !== 1 || result[4].rows[0]?.verified !== true) {
        abort();
        return;
      }
      ok = true;
    }
    const workTimer = setTimeout(abort, 3000);
    timer = setTimeout(abort, 750);
    try {
      await Promise.race([read(), stop]);
    } catch { error = true; }
    finally {
      clearTimeout(timer);
      clearTimeout(workTimer);
      const socket = retirement.captureSocket();
      if (error) {
        try { void Promise.resolve(socket?.close()).catch(() => {}); } catch {}
      }
      try { await closeDedicatedClient(client, socket, {closeMs:750,forceMs:250}); }
      catch { error = true; }
      finally { retirement.finishCleanup(); }
    }
    if (!ok || error || performance.now() - started >= 5000) return stopped();
    return Response.json({ kind:'diagnostic', version:env.WORKER_VERSION.id, run:env.RUN_ID }, {headers});
  },
};
