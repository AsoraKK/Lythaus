import assert from 'node:assert/strict';
import test from 'node:test';
import { MONTHLY_REPUTATION_POLICY_VERSION } from '@lythaus/contracts';
import { monthlyReputationShadowEnabled, MONTHLY_REPUTATION_SHADOW_FLAG } from '../../../packages/db/src/monthly-reputation.ts';
import { isMonthlyPermissionError } from '../src/monthly-reputation.ts';

function fixture(readable, installed, flag) {
  const queries = [];
  const client = { async query(sql, values) {
    if (sql.includes('has_column_privilege')) {
      queries.push('privileges');
      assert.match(sql, /'flag_key','enabled','policy_version'/);
      return { rows: [{ readable }] };
    }
    if (sql.includes('to_regclass')) {
      queries.push('schema');
      assert.match(sql, /trust\.monthly_reputation_sources/);
      return { rows: [{ installed }] };
    }
    queries.push('flag');
    assert.deepEqual(values, [MONTHLY_REPUTATION_SHADOW_FLAG]);
    if (flag instanceof Error) throw flag;
    return { rows: [flag] };
  } };
  return { client, queries };
}

test('missing optional schema with no flag grants pauses without reading the flag', async () => {
  const { client, queries } = fixture(false, false);
  assert.equal(await monthlyReputationShadowEnabled(client), false);
  assert.deepEqual(queries, ['privileges', 'schema']);
});

test('installed or unknown schema propagates a real PostgreSQL denial', async () => {
  const denied = Object.assign(new Error('denied'), { code: '42501' });
  for (const installed of [true, null]) {
    const { client, queries } = fixture(false, installed, denied);
    await assert.rejects(monthlyReputationShadowEnabled(client), error => error === denied && isMonthlyPermissionError(error));
    assert.deepEqual(queries, ['privileges', 'schema', 'flag']);
  }
  assert.equal(isMonthlyPermissionError(Object.assign(new Error(), { code: '40001' })), false);
});

test('readable policy retains exact version and enabled checks', async () => {
  for (const [enabled, policy_version, expected] of [
    [true, MONTHLY_REPUTATION_POLICY_VERSION, true],
    [false, MONTHLY_REPUTATION_POLICY_VERSION, false],
    [true, 'obsolete', false],
  ]) {
    const { client, queries } = fixture(true, false, { enabled, policy_version });
    assert.equal(await monthlyReputationShadowEnabled(client), expected);
    assert.deepEqual(queries, ['privileges', 'flag']);
  }
});
