import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers';
import { NonRetryableError } from 'cloudflare:workflows';
import { classify } from './diagnostics.ts';
import { Client } from 'pg';
import { databaseClientConfig, type HyperdriveBinding } from '../../../packages/db/src/index.ts';

const roles = {
  RUNTIME: 'ewk14m4mlqyx', ADMIN: 'llz7lfnin3rf', JOBS: 'hmrt4jathnoj',
  PRIVACY: 'vh7k6gc2ep8n', COORDINATOR: 'zz9u4vjqr8j6', ISOLATED: '1rggg2c6gwtc',
} as const;
type Role = keyof typeof roles;
type Env = Record<Role, HyperdriveBinding> & { PROBE_ID: string; EXPIRES_AT: string; CAPACITY?: string };
type Params = Record<string, never>;

const reads = {
  RUNTIME:'SELECT 1 FROM identity.auth_sessions WHERE id IS NOT NULL LIMIT 1',
  ADMIN:'SELECT 1 FROM identity.admin_memberships WHERE active LIMIT 1',
  JOBS:'SELECT 1 FROM system.outbox_events WHERE dispatched_at IS NULL LIMIT 1',
  PRIVACY:'SELECT 1 FROM privacy.legal_holds WHERE active LIMIT 1',
  COORDINATOR:'SELECT 1 FROM system.production_auth_acceptance_runs WHERE expires_at > now() LIMIT 1',
};

function admit(env: Env, instanceId: string) {
  const expiry = Date.parse(env.EXPIRES_AT);
  const remaining = expiry - Date.now();
  if (typeof instanceId !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(instanceId)
    || typeof env.PROBE_ID !== 'string' || !env.PROBE_ID
    || (env.CAPACITY === 'ramp'
      ? ![1,2,3,4,5,7].some(n => Array.from({length:n},(_,i)=>env.PROBE_ID+'-'+n+'-'+i).includes(instanceId))
      : env.CAPACITY === 'full' || env.CAPACITY === 'burst'
      ? ![0,1,2,3,4,5].some(i => instanceId === env.PROBE_ID + '-' + i) : instanceId !== env.PROBE_ID)
    || typeof env.EXPIRES_AT !== 'string' || !Number.isFinite(expiry)
    || new Date(expiry).toISOString() !== env.EXPIRES_AT.replace(/(T\d\d:\d\d:\d\d)Z$/, '$1.000Z')
    || remaining <= 0 || remaining > 600_000) throw new NonRetryableError('pool_admission_denied');
}

const identity = `current_database()='postgres' AND NOT pg_is_in_recovery()
  AND session_user=current_user AND current_user=$1
  AND $2=ANY(regexp_split_to_array(current_setting('cluster_name'),'[^a-z0-9]+'))
  AND current_setting('max_connections')::int=50
  AND current_setting('superuser_reserved_connections')::int=3 AND current_setting('reserved_connections')::int=0`;

class SessionFailure extends Error {}

async function closeClient(client: Client, transaction: boolean) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    if (transaction) await client.query('ROLLBACK');
  } finally {
    try {
      await Promise.race([client.end(),new Promise<never>((_,reject)=>{
        timer=setTimeout(()=>reject(new SessionFailure('pool_close_failed')),2500);
      })]);
    } finally { clearTimeout(timer); }
  }
}

async function smoke(env: Env, instanceId: string) {
  const full = env.CAPACITY === 'full';
  const ramp = env.CAPACITY === 'ramp';
  const burst = ramp || env.CAPACITY === 'burst';
  const selected = ramp ? Object.keys(reads) as Role[] : (full || burst) && instanceId === env.PROBE_ID + '-5' ? Array<Role>(5).fill('ISOLATED') : Object.keys(roles) as Role[];
  const sessions = selected.map(role => {
    const binding = env[role];
    if (typeof binding?.connect !== 'function') throw Error();
    const config = databaseClientConfig(binding);
    if (!('host' in config)) throw Error();
    const client = new Client({ ...config, connectionTimeoutMillis: 8000, query_timeout: 4000 });
    const session = { client, role, transaction: false, phase:'connect', failure:undefined as ReturnType<typeof classify>|undefined, cleanup:false, peak:0, connectMs: 0, pid: 0,
      started: 0, ended: 0, totalMs: 0, roundMs: [] as number[] };
    client.on('error', error => { session.failure ??= classify(error,session.phase); });
    return session;
  });
  const runAll = async (work: (session: typeof sessions[number]) => Promise<void>) => {
    const outcomes = await Promise.allSettled(sessions.map(work));
    outcomes.forEach((outcome,i) => {
      const s=sessions[i];
      if (outcome.status==='rejected') s.failure ??= classify(outcome.reason,s.phase);
    });
    const failure=sessions.find(s=>s.failure)?.failure;
    if (failure) throw new SessionFailure('pool_'+failure.phase+'_failed');
  };
  const target = (role: Role) => ['pscale_api_' + roles[role], 'xwkb9quljkzd'];
  const start = Date.now();
  const recover = async (session: typeof sessions[number]) => {
    const { client, role } = session;
    session.phase='negative';
    let denied = false;
    try { await client.query('SELECT 1 / 0'); }
    catch (error) {
      if ((error as { code?: string })?.code !== '22012') throw error;
      denied=true;
    }
    if (!denied) throw Error();
    session.phase='rollback';
    const rollback = await client.query('ROLLBACK');
    if (rollback.command !== 'ROLLBACK') throw Error();
    session.transaction=false;
    session.phase='recovery';
    const recovered = await client.query(`SELECT 1 AS ok WHERE ${identity}`, target(role));
    if (recovered.rows.length !== 1 || recovered.rows[0].ok !== 1) throw Error();
    session.totalMs = Date.now() - start;
  };
  const runBurst = async () => {
    await runAll(async session => {
      await session.client.connect();
      session.connectMs = Date.now() - start;
    });
    for (let round=0; round<(ramp ? 8 : 3); round++) {
      if (round) await new Promise<void>(resolve => setTimeout(resolve,1000));
      await runAll(async session => {
        session.phase='admission';
        admit(env,instanceId);
        const {client,role} = session;
        const began = Date.now();
        {
          session.phase='acquire';
          await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
          session.transaction=true;
          session.phase='identity';
          await client.query("SET LOCAL statement_timeout='3s'");
          const result = await client.query(`SELECT clock_timestamp() AS observed WHERE ${identity}
            AND current_setting('transaction_read_only')='on'`,target(role));
          if (result.rows.length !== 1) throw Error();
          session.phase='overlap';
          const observed = result.rows[0].observed.getTime();
          if (!Number.isSafeInteger(observed) || observed <= session.ended) throw Error();
          if (ramp) {
            session.phase='pressure';
            const pressure=await client.query(`SELECT count(*)::int AS used FROM pg_stat_activity
              WHERE backend_type='client backend' OR (backend_type IS NULL AND datname IS NOT NULL)`);
            const used=pressure.rows[0]?.used;
            if (!Number.isSafeInteger(used) || used<1 || used>44) throw Error();
            session.peak=Math.max(session.peak,used);
            session.phase='application';
            await client.query(reads[role as keyof typeof reads]);
          }
          if (round===0) session.started=observed;
          session.ended=observed;
          await recover(session);
          const elapsed = Date.now()-began;
          if (elapsed < 0) throw Error();
          session.roundMs.push(elapsed);
        }
      });
    }
  };
  const runHold = async () => {
    await runAll(async session => {
      const { client, role } = session;
      await client.connect();
      session.connectMs = Date.now() - start;
      session.phase='identity';
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      session.transaction=true;
      await client.query("SET LOCAL statement_timeout='3s'");
      const result = await client.query(`SELECT pg_backend_pid() AS pid WHERE ${identity}
        AND current_setting('transaction_read_only')='on'`, target(role));
      const pid = result.rows[0]?.pid;
      if (result.rows.length !== 1 || !Number.isSafeInteger(pid) || pid < 1) throw Error();
      session.pid = pid;
    });
    if (new Set(sessions.map(s => s.pid)).size !== selected.length) throw new SessionFailure('pool_identity_failed');
    admit(env, instanceId);
    await runAll(async session => {
      const { client } = session;
      session.phase='overlap';
      for (let i=0; i<(full ? 6 : 1); i++) {
        if (full) admit(env, instanceId);
        const sample = await client.query(`SELECT pg_backend_pid() AS pid, statement_timestamp() AS started,
          clock_timestamp() AS ended FROM pg_sleep(${full ? 2 : 0.75}) WHERE current_setting('transaction_read_only')='on'`);
        const row = sample.rows[0];
        if (sample.rows.length !== 1 || row.pid !== session.pid) throw Error();
        const started = row.started.getTime();
        const ended = row.ended.getTime();
        if (!(ended - started >= (full ? 1999 : 700) && ended - started <= 3000)) throw Error();
        if (i === 0) session.started = started;
        else if (started < session.ended) throw Error();
        session.ended = ended;
      }
      await recover(session);
    });
  };
  let primary: unknown;
  try {
    if (burst) await runBurst();
    else await runHold();
  } catch (error) { primary=error; }
  await Promise.all(sessions.map(async s=>{
    s.phase='close';
    try { await closeClient(s.client,s.transaction); }
    catch (error) { s.cleanup=true; s.failure ??= classify(error,'close'); }
  }));
  if (primary || sessions.some(s=>s.failure)) {
    const reason=primary instanceof SessionFailure ? primary.message : 'pool_close_failed';
    return {status:'SESSION_FAILED',reason,sessions:sessions.map(s=>({
      role:s.role,rounds:s.roundMs.length,cleanup:s.cleanup,issue:s.failure ?? null,
    }))};
  }
  admit(env, instanceId);
  const windowStartMs = Math.max(...sessions.map(s => s.started));
  const windowEndMs = Math.min(...sessions.map(s => s.ended));
  const overlapMs = windowEndMs - windowStartMs;
  if (!(overlapMs > 0)) throw new SessionFailure('pool_overlap_failed');
  const timings = sessions.map(({ role, connectMs, totalMs }) => {
    if (!(connectMs >= 0 && totalMs >= connectMs)) throw Error();
    return { role, connectMs, totalMs };
  });
  if (ramp) return {status:'RAMP_SAMPLE',windowStartMs,windowEndMs,
    timings:timings.map((t,i)=>({...t,roundMs:sessions[i].roundMs,peak:sessions[i].peak}))};
  if (burst) {
    return {status:'POOL_BURST_SAMPLE',roles:sessions.length,overlapMs,windowStartMs,windowEndMs,
      maxConnections:50,reservedConnections:3,
      timings:timings.map((timing,i)=>({...timing,roundMs:sessions[i].roundMs}))};
  }
  if (full) {
    const backendHashes = await Promise.all(sessions.map(async ({ pid }) => {
      const bytes = new TextEncoder().encode(env.PROBE_ID + ':' + pid);
      const digest = await crypto.subtle.digest('SHA-256', bytes);
      return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2,'0')).join('');
    }));
    admit(env, instanceId);
    return { status: 'POOL_CAPACITY_SAMPLE', roles: sessions.length, distinctBackends: sessions.length,
      overlapMs, windowStartMs, windowEndMs, backendHashes, maxConnections: 50, reservedConnections: 3, timings };
  }
  return { status: 'POOL_SMOKE_VERIFIED', roles: 6, distinctBackends: 6, overlapMs,
    maxConnections: 50, reservedConnections: 3, timings };
}

export class PoolCheck extends WorkflowEntrypoint<Env, Params> {
  async run(event: WorkflowEvent<Params>, step: WorkflowStep) {
    admit(this.env, event.instanceId);
    const outcome=await step.do('read-only pool smoke', {
      retries: { limit: 0, delay: '1 second', backoff: 'constant' }, timeout: '45 seconds',
    }, async () => {
      admit(this.env, event.instanceId);
      try { return await smoke(this.env, event.instanceId); }
      catch (error) { throw new NonRetryableError(error instanceof SessionFailure ? error.message : 'pool_smoke_failed'); }
    });
    if (outcome.status==='SESSION_FAILED' && this.env.CAPACITY!=='ramp') {
      throw new NonRetryableError(outcome.reason!);
    }
    return outcome;
  }
}
