import {capacityLogins} from './new-core-physical-capacity-budget.mjs';
const branch = 'xwkb9quljkzd';
// One invocation holds one origin transaction, never application data. No more
// than 20 one-second waits; a disconnect ends the transaction and is a failure.
export async function holdLoadSession(client,role,signal,pin) {
  const expected=capacityLogins(pin);
  if (!Object.hasOwn(expected,role)) throw Error('unknown_role');
  let failed=false;
  client.on('error',()=>{failed=true;});
  try {
    await client.connect();
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await client.query("SET LOCAL application_name='lythaus-capacity-load'");
    const {rows} = await client.query("SELECT session_user::text AS session_user,current_user::text AS effective_user WHERE current_database()='postgres' AND NOT pg_is_in_recovery() AND session_user=current_user AND current_user=$1 AND $2=ANY(regexp_split_to_array(current_setting('cluster_name'),'[^a-z0-9]+'))",[expected[role],branch]);
    if (rows.length!==1 || rows[0].session_user!==expected[role] || rows[0].effective_user!==expected[role]) throw Error('load_identity_mismatch');
    for (let i=0;i<20;i++) {
      if (signal.aborted || failed) throw Error('load_stopped');
      await client.query('SELECT pg_sleep(1)');
    }
    await client.query('ROLLBACK');
    if (failed || signal.aborted) throw Error('load_stopped');
    return {role,sessionUser:rows[0].session_user,effectiveUser:rows[0].effective_user,completed:true,seconds:20};
  } finally { await client.end(); }
}

// Use three distinct direct connections with ordinary credentials. Each
// transaction stays observable until the controller releases it or it expires.
export async function openOrdinaryResponder(client,signal) {
  let closing;
  const close=()=>{
    signal.removeEventListener('abort',onAbort);
    closing ??= client.end();
    return closing;
  };
  const onAbort=()=>{void close().catch(()=>{});};
  client.on('error',onAbort);
  signal.throwIfAborted();
  signal.addEventListener('abort',onAbort,{once:true});
  try {
    await client.connect();
    await client.query('BEGIN READ ONLY');
    await client.query("SET LOCAL application_name='lythaus-capacity-responder'; SET LOCAL idle_in_transaction_session_timeout='12s'; SET LOCAL statement_timeout='3s'");
    const {rows}=await client.query(`SELECT pg_backend_pid() AS pid FROM pg_roles r
      WHERE r.rolname=session_user AND current_user=session_user AND NOT r.rolsuper AND NOT r.rolreplication
      AND NOT pg_has_role(r.oid,'pg_use_reserved_connections','USAGE') AND current_database()='postgres'
      AND NOT pg_is_in_recovery() AND $1=ANY(regexp_split_to_array(current_setting('cluster_name'),'[^a-z0-9]+'))
      AND (SELECT ssl FROM pg_stat_ssl WHERE pid=pg_backend_pid())`,[branch]);
    if (rows.length!==1 || !Number.isSafeInteger(rows[0].pid) || rows[0].pid<=0 || signal.aborted || closing) throw Error('responder_not_ordinary_or_wrong_target');
    return {pid:rows[0].pid,close};
  } catch(error) {await close();throw error;}
}

export async function readCapacityPrimary(observer,responderPids=[],pin) {
  const expected=capacityLogins(pin);
  if (!Array.isArray(responderPids) || responderPids.length>3 || new Set(responderPids).size!==responderPids.length
    || !responderPids.every(pid=>Number.isSafeInteger(pid) && pid>0)) throw Error('invalid_responder_pids');
  await observer.query('SELECT pg_stat_clear_snapshot()');
  const {rows}=await observer.query(`SELECT statement_timestamp() AS at,
    current_setting('max_connections')::int AS maximum,current_setting('superuser_reserved_connections')::int AS super_reserved,
    current_setting('reserved_connections')::int AS reserved,
    count(*)::int AS ordinary_upper,
    count(*) FILTER (WHERE NOT coalesce(datname='postgres' AND usename=ANY($2::text[])
      AND (state='idle' OR application_name='lythaus-capacity-load'),false)
      AND NOT (pid=ANY($3::int[]) AND application_name='lythaus-capacity-responder'))::int AS other_clients,
    count(*) FILTER (WHERE datname='postgres' AND application_name='lythaus-capacity-load' AND xact_start IS NOT NULL)::int AS load_transactions,
    coalesce(array_agg(pid) FILTER (WHERE pid=ANY($3::int[]) AND datname='postgres'
      AND application_name='lythaus-capacity-responder' AND state='idle in transaction'),'{}') AS responders,
    ARRAY(SELECT count(s.pid)::int FROM unnest($2::text[]) WITH ORDINALITY AS r(name,ord)
      LEFT JOIN pg_stat_activity s ON s.usename=r.name AND s.datname='postgres' AND s.backend_type='client backend'
        AND s.application_name='lythaus-capacity-load' AND s.state='active' AND s.query='SELECT pg_sleep(1)'
      GROUP BY r.ord ORDER BY r.ord) AS counts
    FROM pg_stat_activity WHERE backend_type='client backend'
    HAVING current_database()='postgres' AND NOT pg_is_in_recovery()
      AND $1=ANY(regexp_split_to_array(current_setting('cluster_name'),'[^a-z0-9]+'))
      AND pg_has_role(current_user,'pg_read_all_stats','USAGE')
      AND (SELECT ssl FROM pg_stat_ssl WHERE pid=pg_backend_pid())`,[branch,Object.values(expected),responderPids]);
  if (rows.length!==1 || rows[0].counts.length!==Object.keys(expected).length) throw Error('primary_observation_unavailable');
  const row=rows[0];
  return {at:row.at.toISOString(),primaryObserved:true,maxConnections:row.maximum,superReserved:row.super_reserved,
    reserved:row.reserved,ordinaryUsed:row.ordinary_upper,otherClients:row.other_clients,
    loadTransactions:row.load_transactions,responderPids:row.responders,
    activeByRole:Object.fromEntries(Object.keys(expected).map((role,i)=>[role,row.counts[i]]))};
}
