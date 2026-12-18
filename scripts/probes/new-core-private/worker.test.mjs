import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { capacityLogins } from '../../ci/new-core-physical-capacity-budget.mjs';
import { assess,describe } from './ramp.mjs';
import { qualify, qualifyBurst } from './capacity.mjs';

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

function fixture(mode, offset=0) {
  const logins = capacityLogins();
  const clients = [];
  const release = Array.from({length:3},()=>Promise.withResolvers());
  const env = {PROBE_ID:'smoke-1',EXPIRES_AT:new Date(Date.now()+120000).toISOString()};
  for (const role of Object.keys(logins)) env[role.toUpperCase()] = {
    connect(){}, host:'probe.hyperdrive.local', user:role, password:'private', database:'postgres', port:5432,
  };
  globalThis.makeProbeClient = config => {
    const index = clients.length;
    const fault = index===0 ? mode : undefined;
    const pid = mode==='duplicate' ? 121 : 121+index+offset;
    const client = {
      statements:[], closed:false, rounds:0, recovered:0,
      on(_, callback){ this.fail=callback; },
      async connect(){ if (fault==='connect') throw Error('private'); },
      async query(sql, params) {
        this.statements.push(sql);
        assert.ok(!/\b(INSERT|UPDATE|DELETE|DROP|COMMIT|CREATE|ALTER)\b/i.test(sql));
        if (sql.startsWith('BEGIN') || sql.startsWith('SET LOCAL')) return {};
        if (sql.includes('FROM pg_stat_activity')) {
          assert.match(sql,/OR \(backend_type IS NULL AND datname IS NOT NULL\)/);
          return {rows:[{used:fault==='busy'?45:12}]};
        }
        if (sql.startsWith('SELECT 1 FROM')) {
          if (fault==='double') throw Object.assign(Error('private'),{code:'42501'});
          return {rows:[]};
        }
        if (params) {
          assert.deepEqual(params,[logins[config.user],'xwkb9quljkzd']);
          for (const clause of ["current_database()='postgres'",'NOT pg_is_in_recovery()','session_user=current_user',
            'current_user=$1',"current_setting('cluster_name')","current_setting('max_connections')::int=50",
            "current_setting('superuser_reserved_connections')::int=3", "current_setting('reserved_connections')::int=0"]) assert.ok(sql.includes(clause));
          assert.doesNotMatch(sql,/pg_stat_ssl/);
          if (sql.includes('1 AS ok')) {
            assert.equal(this.statements.at(-2),'ROLLBACK');
            this.recovered++;
            return {rows:fault==='recovery' ? [] : [{ok:1}]};
          }
          assert.match(sql,/transaction_read_only'\)='on'/);
          if (sql.includes('clock_timestamp() AS observed')) {
            assert.ok(['burst','ramp'].includes(env.CAPACITY));
            const round=this.rounds++;
            assert.ok(clients.every(c=>!c.closed && c.recovered>=round));
            if (fault==='sharded') await release[round].promise;
            if (fault==='expired') env.EXPIRES_AT=new Date(0).toISOString();
            const clock=1797595200000+index+(fault==='clock'?0:round*1100);
            return {rows:fault==='identity' ? [] : [{observed:new Date(clock)}]};
          }
          return {rows:fault==='identity' ? [] : [{pid}]};
        }
        if (sql.includes('pg_sleep(2)')) {
          assert.equal(env.CAPACITY,'full');
          assert.match(sql,/transaction_read_only'\)='on'/);
          assert.equal(clients.filter(c=>c.statements.length>=3).length,clients.length);
          const round=this.statements.length-4;
          const start=1797595200000+index+round*2010;
          if (round===4 && fault==='expired') env.EXPIRES_AT=new Date(0).toISOString();
          return {rows:[{pid:round===5 && fault==='swapped'?999:pid,
            started:new Date(start),ended:new Date(start+(round===2 && fault==='short'?1:2000))}]};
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
        if (sql==='ROLLBACK') {
          if (mode==='sharded' && index===1) release[this.rounds-1].resolve();
          return {command:fault==='rollback'?'UNKNOWN':'ROLLBACK'};
        }
        throw Error('unexpected query');
      },
      async end(){ this.closed=true; if (fault==='double') throw Error('private'); if (fault==='close') this.fail(Error('private')); },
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

function capacity(index, mode, id='capacity-1', offset=index*6) {
  const f=fixture(mode,offset);
  f.env.CAPACITY='full';
  f.env.PROBE_ID=id;
  f.event.instanceId=id+'-'+index;
  return f;
}

function burst(index,mode) {
  const f=capacity(index,mode);
  f.env.CAPACITY='burst';
  return f;
}

function fastRounds(t) {
  const timeout=globalThis.setTimeout;
  t.mock.method(globalThis,'setTimeout',(fn,ms,...args)=>timeout(fn,ms===1000?0:ms,...args));
}

test('burst admits only the same six instance ordinals',async()=>{
  for (const id of ['capacity-1','capacity-1-6','capacity-1--1','capacity-1-05','capacity-1-0-extra','other-1-0']) {
    const f=burst(0);
    f.event.instanceId=id;
    await assert.rejects(f.run(),/pool_admission_denied/);
    assert.equal(f.clients.length,0);
  }
});

test('burst proves 105 short read-only transactions without claiming simultaneous backends',{timeout:5000},async t=>{
  fastRounds(t);
  let transactions=0;
  const samples=[];
  for(let i=0;i<6;i++) {
    const f=burst(i,'sharded');
    const result=await f.run();
    samples.push(result);
    const count=i===5?5:6;
    assert.deepEqual(result,{status:'POOL_BURST_SAMPLE',roles:count,maxConnections:50,reservedConnections:3,
      windowStartMs:1797595200000+count-1,windowEndMs:1797595202200,overlapMs:2201-count,timings:result.timings});
    assert.deepEqual(result.timings.map(t=>t.role),i===5?Array(5).fill('ISOLATED')
      :['RUNTIME','ADMIN','JOBS','PRIVACY','COORDINATOR','ISOLATED']);
    for(const timing of result.timings) {
      assert.deepEqual(Object.keys(timing),['role','connectMs','totalMs','roundMs']);
      assert.equal(timing.roundMs.length,3);
      assert.ok(timing.roundMs.every(ms=>Number.isFinite(ms) && ms>=0));
      assert.ok(timing.totalMs>=timing.connectMs+timing.roundMs.reduce((sum,ms)=>sum+ms,0));
    }
    assert.doesNotMatch(JSON.stringify(result),/private|pscale|pid|xwkb9|capacity-1|backend/i);
    for(const c of f.clients) {
      assert.equal(c.closed,true);
      assert.equal(c.recovered,3);
      assert.equal(c.statements.length,18);
      assert.doesNotMatch(c.statements.join(' '),/pg_sleep|pg_backend_pid/);
      for(let start=0;start<18;start+=6) {
        assert.deepEqual(c.statements.slice(start,start+2),['BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY',"SET LOCAL statement_timeout='3s'"]);
        assert.match(c.statements[start+2],/^SELECT clock_timestamp\(\) AS observed/);
        assert.deepEqual(c.statements.slice(start+3,start+5),['SELECT 1 / 0','ROLLBACK']);
        assert.match(c.statements[start+5],/^SELECT 1 AS ok/);
        transactions++;
      }
    }
  }
  assert.equal(transactions,105);
  assert.equal(qualifyBurst(samples,samples[0].windowEndMs).rounds,105);
});

test('burst stops on any incomplete round and exposes only fixed phases',async t=>{
  fastRounds(t);
  for(const [mode,phase] of Object.entries({identity:'identity',connect:'connect',clock:'overlap',wrong_code:'negative',
    unexpected_success:'negative',rollback:'rollback',recovery:'recovery',expired:'admission',close:'close'})) {
    const f=burst(5,mode);
    await assert.rejects(f.run(),{message:'pool_'+phase+'_failed'});
    assert.ok(f.clients.every(c=>c.closed && (!c.statements.length || c.statements.includes('ROLLBACK'))));
  }
});

test('full admission is scoped to exactly six canonical instance IDs',async()=>{
  for (const id of ['capacity-1','capacity-1-6','capacity-1--1','capacity-1-05','capacity-1-0-extra','other-1-0']) {
    const f=capacity(0);
    f.event.instanceId=id;
    await assert.rejects(f.run(),/pool_admission_denied/);
    assert.equal(f.clients.length,0);
  }
  const f=capacity(0);
  delete f.env.CAPACITY;
  await assert.rejects(f.run(),/pool_admission_denied/);
});

test('capacity uses all 35 sessions, measured overlap and one probe-scoped backend namespace',async()=>{
  const hashes=[];
  const samples=[];
  for (let i=0;i<6;i++) {
    const f=capacity(i);
    const result=await f.run();
    samples.push(result);
    const count=i===5?5:6;
    assert.equal(result.status,'POOL_CAPACITY_SAMPLE');
    assert.equal(result.roles,count);
    assert.equal(result.distinctBackends,count);
    assert.equal(result.maxConnections,50);
    assert.equal(result.reservedConnections,3);
    assert.equal(result.windowStartMs,1797595200000+count-1);
    assert.equal(result.windowEndMs,1797595212050);
    assert.equal(result.overlapMs,result.windowEndMs-result.windowStartMs);
    assert.deepEqual(result.timings.map(t=>t.role),i===5 ? Array(5).fill('ISOLATED')
      : ['RUNTIME','ADMIN','JOBS','PRIVACY','COORDINATOR','ISOLATED']);
    assert.equal(result.backendHashes.length,count);
    assert.doesNotMatch(JSON.stringify(result),/private|pscale|pid|xwkb9|capacity-1/);
    hashes.push(...result.backendHashes);
    assert.equal(f.clients.length,count);
    for (const c of f.clients) {
      assert.equal(c.closed,true);
      assert.equal(c.statements.filter(s=>s.includes('pg_sleep(2)')).length,6);
      assert.deepEqual(c.statements.slice(-3,-1),['SELECT 1 / 0','ROLLBACK']);
      assert.match(c.statements.at(-1),/^SELECT 1 AS ok/);
    }
  }
  assert.equal(new Set(hashes).size,35);
  assert.equal(qualify(samples,samples[0].windowEndMs).sessions,35);
  assert.equal(hashes[0],createHash('sha256').update('capacity-1:121').digest('hex'));
  assert.equal((await capacity(5,undefined,'capacity-1',0).run()).backendHashes[0],hashes[0]);
  assert.notEqual((await capacity(0,undefined,'capacity-2').run()).backendHashes[0],hashes[0]);
});

test('partial capacity, early termination, PID substitution and expiry roll back all sessions',async()=>{
  for (const fault of ['identity','duplicate','swapped','short','expired']) {
    const f=capacity(5,fault);
    await assert.rejects(f.run(),/pool_(identity|overlap)_failed/);
    assert.equal(f.clients.length,5);
    assert.ok(f.clients.every(c=>c.closed && c.statements.includes('ROLLBACK')));
  }
});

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

test('five production identities perform eight rounds each and retain first errors',async t=>{
  fastRounds(t);
  for(const fault of ['ok','double','busy','connect']) {
    const f=fixture(fault);
    f.env.CAPACITY='ramp';
    delete f.env.ISOLATED;
    f.event.instanceId='smoke-1-1-0';
    const result=await f.run();
    assert.equal(f.clients.length,5);
    assert.ok(f.clients.every(c=>c.closed));
    if(fault==='ok') {
      assert.equal(assess([result],1,result.windowEndMs).rounds,40);
      for(const c of f.clients) assert.equal(c.statements.filter(q=>q.startsWith('SELECT 1 FROM')).length,8);
    } else {
      const evidence=describe({output:result});
      assert.equal(evidence.stage,'client');
      assert.equal(evidence.sessions[0].phase,{double:'application',busy:'pressure',connect:'connect'}[fault]);
      if(fault==='double') {
        assert.equal(evidence.sessions[0].state,'42501');
        assert.equal(evidence.sessions[0].cleanup,true);
      }
      assert.ok(!JSON.stringify(result).includes('private'));
    }
  }
});
