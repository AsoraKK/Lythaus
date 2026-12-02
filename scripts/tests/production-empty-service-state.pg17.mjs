// Run with Node 22.23.4 against a clean serving-source checkout and an unpacked
// @electric-sql/pglite 0.3.7 package. The database exists only in WASM memory.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [checkout, packageDirectory] = process.argv.slice(2);
assert.ok(checkout && packageDirectory);
const source = resolve(checkout);
const tool = resolve(packageDirectory);
const git = (...args) => execFileSync('git',['-C',source,...args],{encoding:'utf8'}).trim();
assert.equal(git('rev-parse','HEAD'),'2961ad91f9ad62ff3276f87195b0a7a821b559e1');
assert.equal(git('status','--porcelain'),'');
assert.equal(process.version,'v22.23.4');
assert.equal(JSON.parse(readFileSync(resolve(tool,'package.json'),'utf8')).version,'0.3.7');
const { PGlite } = await import(pathToFileURL(resolve(tool,'dist/index.js')).href);
const extensions = Object.fromEntries(['pgcrypto','pg_trgm','unaccent'].map(name => [
  name, {name,setup: async () => ({bundlePath:pathToFileURL(resolve(tool,'dist',name+'.tar.gz'))})},
]));
const db = new PGlite('memory://',{extensions});

async function checkEmptyServiceState(client) {
  const { reserveBudgetInTransaction } = await import(pathToFileURL(resolve(source,'packages/db/src/budget.ts')).href);
  const { relayTransactionalEmailOutbox } = await import(pathToFileURL(resolve(source,'apps/lythaus-jobs/src/transactional-email-runtime.ts')).href);
  const census = async () => (await client.query(`SELECT
    (SELECT count(*)::int FROM moderation.policy_versions) AS moderation,
    (SELECT count(*)::int FROM trust.policy_versions) AS trust,
    (SELECT count(*)::int FROM system.cost_kill_switches) AS switches,
    (SELECT count(*)::int FROM system.cost_budget_periods) AS periods,
    (SELECT count(*)::int FROM system.cost_budget_reservations) AS reservations,
    (SELECT count(*)::int FROM system.cost_usage_events) AS usage,
    (SELECT count(*)::int FROM system.transactional_email_outbox) AS email,
    (SELECT count(*)::int FROM system.production_auth_acceptance_runs) AS acceptance`)).rows[0];
  const empty = {moderation:0,trust:0,switches:0,periods:0,reservations:0,usage:0,email:0,acceptance:0};
  assert.deepEqual(await census(),empty);
  const reservation = async (cost, status) => {
    await client.query('BEGIN ISOLATION LEVEL SERIALIZABLE');
    try {
      const result = await reserveBudgetInTransaction(client,{
        period:'2000-01',operation:'fixture',operationClass:'essential',estimatedCostUsd:cost,
        idempotencyKey:'fixture',config:{limitUsd:10,warningUsd:5,optionalAnalysisUsd:7,essentialOnlyUsd:8,deepScanStopUsd:9},
      });
      assert.equal(result.status,status);
      assert.equal(result.projectedSpendUsd,cost);
      assert.deepEqual((await client.query('SELECT limit_usd::int AS ceiling FROM system.cost_budget_periods')).rows,[{ceiling:10}]);
    } finally { await client.query('ROLLBACK'); }
  };
  await reservation(0.01,'reserved');
  await reservation(10,'rejected');
  await client.query("INSERT INTO system.cost_kill_switches (key,enabled) VALUES ('global',true)");
  await reservation(0.01,'rejected');
  await client.query("DELETE FROM system.cost_kill_switches WHERE key='global'");
  for (const enabled of ['true', 'false']) {
    let claims = 0;
    let sends = 0;
    const env = {
      DB_JOBS_FRESH: {},
      TRANSACTIONAL_EMAIL_DISPATCH_ENABLED: enabled,
      EMAIL_PROVIDER_MODE: 'cloudflare',
      EMAIL: { send() { sends++; throw new Error('fixture attempted email'); } },
    };
    await relayTransactionalEmailOutbox(env, {
      async transaction(_binding, work) {
        claims++;
        await client.query('BEGIN');
        try { return await work(client); } finally { await client.query('ROLLBACK'); }
      },
    });
    assert.equal(claims, 1, 'scheduled relay still checks the outbox with dispatch hints disabled');
    assert.equal(sends, 0);
  }
  assert.deepEqual(await census(),empty);
}

try {
  const version = (await db.query("SELECT current_setting('server_version_num')::int AS version")).rows[0].version;
  assert.equal(Math.floor(version/10000),17);
  const migrations = resolve(source,'database/planetscale/migrations');
  const files = readdirSync(migrations).filter(name=>/^\d{4}_.+\.sql$/.test(name)).sort();
  assert.equal(files.length,22);
  for (const file of files) await db.exec(readFileSync(resolve(migrations,file),'utf8'));
  globalThis.fetch = async () => { throw new Error('external requests are disabled in this fixture'); };
  await checkEmptyServiceState({async query(sql,params) {
    const result = await db.query(sql,params);
    return {...result,rowCount:/^\s*SELECT\b/i.test(sql) ? result.rows.length : result.affectedRows};
  }});
  console.log(JSON.stringify({postgres:version,canonicalMigrations:files.length,belowLimit:'reserved',
    atLimit:'rejected',globalHold:'rejected',emptyOutboxSends:0,providerCalls:0}));
} finally { await db.close(); }
