import packet from '../../database/planetscale/proposals/new-core-auth-acceptance-views.json' with {type:'json'};
import {expectedDelta} from './new-core-coordinator-view-projection.mjs';
import {requireUnchangedForecast} from './new-core-coordinator-view-forecast.mjs';
import {forecastDigest,verifyUncommittedViews} from './new-core-coordinator-view-readback.mjs';

const migration=`SELECT current_user='lythaus_migrations' AND current_user=session_user
    AND current_database()='postgres' AND NOT pg_is_in_recovery()
    AND current_setting('server_version_num')::int/10000=17
    AND 'xwkb9quljkzd'=ANY(regexp_split_to_array(current_setting('cluster_name'),'[^a-z0-9]+'))
    AND current_setting('transaction_read_only')='off'
    AND current_setting('transaction_isolation')='repeatable read'
    AND current_schemas(false)=ARRAY['pg_catalog']::name[]
    AND rolcanlogin AND rolvaliduntil='infinity'::timestamptz
    AND NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls OR rolinherit)
    AND NOT EXISTS (SELECT FROM pg_auth_members WHERE member=r.oid)
    AND NOT pg_has_role(current_user,'postgres','SET') AS scoped
  FROM pg_roles r WHERE rolname=current_user`;

function statements() {
  expectedDelta(packet,'lythaus_auth_acceptance');
  const sql=packet.statements.join('\n').split(';').map(value=>value.trim());
  if (sql.pop()!=='' || sql.length!==11 || !sql.every((value,index)=>index>=3 && index<9
    ? value.startsWith('CREATE VIEW system.acceptance_')
    : value.startsWith('GRANT ') && value.endsWith('TO lythaus_auth_acceptance'))) throw Error('packet_changed');
  return sql;
}

export async function commitCoordinatorViews(client,control,receipt,servicePins) {
  const sql=statements();
  const digest=forecastDigest(receipt);
  let disconnected=false,open=false,sent=false;
  const lost=()=>{disconnected=true;};
  const check=()=>{
    if (control.packetSha256!==packet.statementsSha256 || control.forecastSha256!==digest
      || receipt?.packetSha256!==packet.statementsSha256 || forecastDigest(receipt)!==digest) throw Error('review_changed');
    if (disconnected || control.withinWindow()!==true) throw Error('window_or_connection_closed');
  };
  const recheck=async()=>{
    check();
    if (await control.recheck()!==true) throw Error('review_changed');
    check();
  };
  client.on('error',lost);
  try {
    await recheck();
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ WRITE');
    open=true;
    await client.query("SET LOCAL lock_timeout='3s'");
    await client.query("SET LOCAL statement_timeout='15s'");
    await client.query("SET LOCAL idle_in_transaction_session_timeout='20s'");
    await client.query('SET LOCAL search_path=pg_catalog');
    await client.query('SET LOCAL row_security=off');
    const {rows:identity}=await client.query(migration);
    if (identity.length!==1 || identity[0].scoped!==true) throw Error('grantor_changed');
    const {rows:[lock]}=await client.query("SELECT pg_try_advisory_xact_lock(hashtext('lythaus-schema-migrations')) AS ok");
    if (lock?.ok!==true) throw Error('schema_operation_active');
    await client.query(`LOCK TABLE system.production_auth_acceptance_runs, system.production_auth_acceptance_events,
      system.transactional_email_outbox, system.audit_events, identity.users, identity.email_verification_tokens,
      identity.password_reset_tokens IN ACCESS SHARE MODE`);
    await requireUnchangedForecast(client,receipt,servicePins);
    for(const statement of sql) {
      check();
      const result=await client.query(statement);
      if (result.command!==(statement.startsWith('GRANT ')?'GRANT':'CREATE')) throw Error('unexpected_command');
    }
    const verified=await verifyUncommittedViews(client,receipt);
    if (verified.forecastSha256!==digest || verified.status!=='COORDINATOR_VIEWS_UNCOMMITTED'
      || verified.serviceMembership!==false) throw Error('readback_mismatch');
    await recheck();
    sent=true;
    const result=await client.query('COMMIT');
    if (result.command!=='COMMIT' || disconnected) throw Error('commit_unconfirmed');
    return {...verified,status:'COORDINATOR_VIEWS_COMMITTED_WITHOUT_MEMBERSHIP'};
  } catch (error) {
    if (sent) throw Error('commit_outcome_unknown');
    if (open) {
      const result=await client.query('ROLLBACK').catch(()=>null);
      if (result?.command!=='ROLLBACK') throw Error('rollback_unconfirmed');
    }
    throw error;
  } finally {
    client.off('error',lost);
  }
}
