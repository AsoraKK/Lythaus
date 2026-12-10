const expected = Object.freeze({isolated:'pscale_api_1rggg2c6gwtc',admin:'pscale_api_llz7lfnin3rf',
  runtime:'pscale_api_ewk14m4mlqyx',jobs:'pscale_api_hmrt4jathnoj',privacy:'pscale_api_vh7k6gc2ep8n'});
const branch = 'xwkb9quljkzd';
// One invocation holds one origin transaction, never application data. No more
// than 20 one-second waits; a disconnect ends the transaction and is a failure.
export async function holdLoadSession(client,role,signal) {
  if (!Object.hasOwn(expected,role)) throw Error('unknown_role');
  let failed=false;
  client.on('error',()=>{failed=true;});
  try {
    await client.connect();
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const {rows} = await client.query("SELECT current_database()='postgres' AND NOT pg_is_in_recovery() AND session_user=current_user AND current_user=$1 AND $2=ANY(regexp_split_to_array(current_setting('cluster_name'),'[^a-z0-9]+')) AS verified",[expected[role],branch]);
    if (rows.length!==1 || rows[0].verified!==true) throw Error('load_identity_mismatch');
    for (let i=0;i<20;i++) {
      if (signal.aborted || failed) throw Error('load_stopped');
      await client.query('SELECT pg_sleep(1)');
    }
    await client.query('ROLLBACK');
    if (failed || signal.aborted) throw Error('load_stopped');
    return {role,completed:true,seconds:20};
  } finally { await client.end(); }
}
