import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { capacityLogins } from '../../ci/new-core-physical-capacity-budget.mjs';

const mocks = new Map([
  ['cloudflare:workers', 'export class WorkflowEntrypoint { constructor(env) { this.env=env; } }'],
  ['cloudflare:workflows', 'export class NonRetryableError extends Error {}'],
  ['pg', 'export class Client { constructor(config) { return globalThis.makeProbeClient(config); } }'],
]);
const hooks = registerHooks({resolve(specifier, context, next) {
  if (!mocks.has(specifier)) return next(specifier, context);
  return {shortCircuit:true,url:'data:text/javascript,'+encodeURIComponent(mocks.get(specifier))};
}});
const probe = await import('./worker.ts');
hooks.deregister();

function fixture(mode) {
  const logins = capacityLogins();
  const clients = [];
  const env = {PROBE_ID:'smoke-1',EXPIRES_AT:new Date(Date.now()+120000).toISOString()};
  for (const role of Object.keys(logins)) env[role.toUpperCase()] = {
    connect(){}, host:'probe.hyperdrive.local', user:role, password:'private', database:'postgres', port:5432,
  };
  globalThis.makeProbeClient = config => {
    const index = clients.length;
    const fault = index===0 ? mode : undefined;
    const pid = mode==='duplicate' ? 121 : 121+index;
    const client = {
      statements:[], closed:false,
      on(_, callback){ this.fail=callback; },
      async connect(){ if (fault==='connect') throw Error('private'); },
      async query(sql, params) {
        this.statements.push(sql);
        assert.ok(!/\b(INSERT|UPDATE|DELETE|DROP|COMMIT|CREATE|ALTER)\b/i.test(sql));
        if (sql.startsWith('BEGIN') || sql.startsWith('SET LOCAL')) return {};
        if (params) {
          assert.deepEqual(params,[logins[config.user],'xwkb9quljkzd']);
          for (const clause of ["current_database()='postgres'",'NOT pg_is_in_recovery()','session_user=current_user',
            'current_user=$1',"current_setting('cluster_name')","current_setting('max_connections')::int=50",
            "current_setting('superuser_reserved_connections')::int=3", "current_setting('reserved_connections')::int=0"]) assert.ok(sql.includes(clause));
          assert.doesNotMatch(sql,/pg_stat_ssl/);
          if (sql.includes('1 AS ok')) return {rows:fault==='recovery' ? [] : [{ok:1}]};
          assert.match(sql,/transaction_read_only'\)='on'/);
          return {rows:fault==='identity' ? [] : [{pid}]};
        }
        if (sql.includes('pg_sleep(0.75)')) {
          assert.equal(clients.filter(c=>c.statements.length>=3).length,6);
          const start = fault==='disjoint' ? 1000 : index;
          return {rows:[{pid:fault==='swapped'?999:pid,started:new Date(start),ended:new Date(start+750)}]};
        }
        if (sql==='SELECT 1 / 0') {
          if (fault==='unexpected_success') return {};
          throw Object.assign(Error('private'),{code:fault==='wrong_code'?'42501':'22012'});
        }
        if (sql==='ROLLBACK') return {command:fault==='rollback'?'UNKNOWN':'ROLLBACK'};
        throw Error('unexpected query');
      },
      async end(){ this.closed=true; if (fault==='close') this.fail(Error('private')); },
    };
    clients.push(client);
    return client;
  };
  const event = {instanceId:env.PROBE_ID};
  const step = {do:async (_,options,callback)=>{
    assert.equal(options.retries.limit,0);
    assert.equal(options.timeout,'45 seconds');
    if (mode==='delayed') env.EXPIRES_AT=new Date(0).toISOString();
    return callback();
  }};
  return {env,event,clients,run:()=>new probe.PoolCheck(env).run(event,step)};
}

test('only the configured Workflow can start a short-lived probe',async()=>{
  assert.deepEqual(Object.keys(probe),['PoolCheck']);
  for (const change of [
    f=>f.event.instanceId='other', f=>f.env.PROBE_ID=f.event.instanceId='',
    f=>f.env.EXPIRES_AT=new Date(0).toISOString(), f=>f.env.EXPIRES_AT=new Date(Date.now()+660000).toISOString(),
    f=>f.env.EXPIRES_AT='bad', f=>f.env.EXPIRES_AT=f.env.EXPIRES_AT.replace('Z','+00:00'),
    f=>f.env.RUNTIME={connectionString:'private'}, f=>f.env.JOBS.host='external.invalid',
  ]) {
    const f=fixture(); change(f);
    await assert.rejects(f.run(),/pool_admission_denied|pool_smoke_failed/);
    assert.ok(f.clients.every(c=>!c.statements.length));
  }
  await assert.rejects(fixture('delayed').run(),/pool_admission_denied/);
});

test('six distinct simultaneous backends roll back SQL failures and recover without disclosing identity',async()=>{
  const f=fixture();
  const result=await f.run();
  assert.deepEqual(result,{status:'POOL_SMOKE_VERIFIED',roles:6,distinctBackends:6,overlapMs:745,
    maxConnections:50,reservedConnections:3,timings:result.timings});
  assert.deepEqual(result.timings.map(t=>t.role),['RUNTIME','ADMIN','JOBS','PRIVACY','COORDINATOR','ISOLATED']);
  for (const t of result.timings) assert.deepEqual(Object.keys(t),['role','connectMs','totalMs']);
  assert.doesNotMatch(JSON.stringify(result),/private|pscale|pid|xwkb9/);
  for (const client of f.clients) {
    assert.equal(client.closed,true);
    assert.equal(client.statements.length,7);
    assert.equal(client.statements[0],'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    assert.deepEqual(client.statements.slice(4,6),['SELECT 1 / 0','ROLLBACK']);
    assert.match(client.statements[6],/^SELECT 1 AS ok/);
  }
});

test('drift, partial failures and ambiguous cleanup fail closed without retries',async()=>{
  for (const mode of ['connect','identity','swapped','duplicate','disjoint','unexpected_success','wrong_code','rollback','recovery','close']) {
    const f=fixture(mode);
    const phase={connect:'connect',identity:'identity',swapped:'overlap',duplicate:'identity',disjoint:'overlap',
      unexpected_success:'negative',wrong_code:'negative',rollback:'rollback',recovery:'recovery',close:'close'}[mode];
    await assert.rejects(f.run(),{message:'pool_'+phase+'_failed'});
    if (mode==='identity') assert.ok(f.clients.every(c=>c.statements.at(-1)==='ROLLBACK'));
    assert.equal(f.clients.length,6);
    assert.ok(f.clients.every(c=>c.closed));
  }
});
