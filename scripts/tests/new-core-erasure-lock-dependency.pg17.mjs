import assert from 'node:assert/strict';
import { test } from 'node:test';
import pg from 'pg';
import { uuidv7 } from '@lythaus/security';
import { fixtureHost, localFixtureDns } from '../../packages/db/tests/transaction-socket-fixture.mjs';
import { loadJobsModule } from '../../apps/lythaus-jobs/tests/helpers/load-jobs-module.mjs';

test('resuming real terminal balance cleanup needs the Jobs subject lock on the recorded baseline', async () => {
  const url = new URL(process.env.PLANETSCALE_PG17_TEST_DATABASE_URL);
  assert.equal(url.hostname, '127.0.0.1');
  assert.equal(url.pathname, '/lythaus_auth_test_erasure');
  const root = new pg.Client({ connectionString: url.href });
  await root.connect();
  const restoreDns = localFixtureDns();
  try {
    const {rows:[target]} = await root.query("SELECT current_setting('cluster_name') AS marker, to_regprocedure('trust.lock_reputation_subject(uuid)')::text AS helper");
    assert.deepEqual(target, {marker:'disposable-erasure', helper:null});
    const subjectId = uuidv7(), requestId = uuidv7();
    await root.query("INSERT INTO identity.users(id,status) VALUES ($1,'deleted')", [subjectId]);
    await root.query("INSERT INTO privacy.requests(id,subject_id,request_type) VALUES ($1,$2,'delete')", [requestId,subjectId]);
    await root.query("INSERT INTO trust.reputation_balances(user_id,points) VALUES ($1,31)", [subjectId]);
    const logins = JSON.parse(process.env.ERASURE_FIXTURE_LOGINS);
    function binding(group) {
      const target = new URL(url);
      target.hostname = fixtureHost;
      target.username = logins[group].user;
      target.password = logins[group].password;
      target.searchParams.set('sslmode', 'disable');
      return {connectionString:target.href};
    }
    const {AccountDeleteWorkflow} = await loadJobsModule();
    const workflow = new AccountDeleteWorkflow({}, { DB_JOBS_FRESH:binding('lythaus_jobs'), DB_PRIVACY_FRESH:binding('lythaus_privacy') });
    let reached = false;
    const steps = {
      async do(name, action) {
        if (name === 'resolve-request') return requestId;
        if (name === 'evaluate-legal-holds') return {state:'proceed'};
        if (name === 'check-retained-export-originals') return action();
        if (name === 'check-private-beta') return action();
        if (name === 'purge-terminal-reputation-balance') {
          reached = true;
          return action();
        }
        assert.equal(reached, false, 'no step after the missing dependency may run');
        return true; // Previously committed workflow step.
      },
    };
    await assert.rejects(workflow.run({payload:{subjectId,requestId}}, steps),
      error => error.code === '42883' && error.message.includes('trust.lock_reputation_subject'));
    assert.equal(reached, true);
    const {rows:[balance]} = await root.query('SELECT points::int AS points FROM trust.reputation_balances WHERE user_id=$1', [subjectId]);
    assert.equal(balance.points, 31);
  } finally {
    restoreDns();
    await root.end();
  }
});
