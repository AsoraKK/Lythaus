import assert from 'node:assert/strict';
import pg from 'pg';
import { createRecoveryService } from '../../../apps/lythaus-erasure-recovery/src/service.ts';

export function recoveryTestServices(sources, vault) {
  const target = new URL(process.env.ERASURE_COORDINATOR_TEST_URL);
  assert.equal(target.hostname, '127.0.0.1');
  assert.equal(target.pathname, '/lythaus_auth_test_erasure');
  assert.equal(target.username, 'fixture_recovery');
  const transaction = async callback => {
    const client = new pg.Client({ connectionString: target.href });
    await client.connect();
    try {
      await client.query('BEGIN');
      const result = await callback(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      await client.end();
    }
  };
  const deps = { sources, vault, transaction };
  return { public: createRecoveryService('public', deps), jobs: createRecoveryService('jobs', deps), maintenance: deps };
}
