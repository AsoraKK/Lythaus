import assert from 'node:assert/strict';
import test from 'node:test';
import { poolObservation } from './fixtures/admin-window/pool-observation.mjs';

const dimensions = { coloCode:'TEST', configId:'disposable', datetimeMinute:'2026-12-01T12:00:00Z' };
const row = n => ({ dimensions, max:{ waitingClients:n } });
const activity = [{ dimensions, count:1 }];
const input = { attemptedAt:'2026-12-01T12:00:00Z', through:'2026-12-01T12:00:01Z',
  receivedAt:'2026-12-01T12:00:02Z', colo:'TEST', configId:'disposable', expectedId:'disposable' };
const observe = (pool, activityRows = activity, extra = {}) => poolObservation({ ...input,
  response:{ data:{ viewer:{ accounts:[{ pool, activity:activityRows }] } } }, ...extra });
test('only fresh explicit observed zeros with matched activity qualify for the fixture', () => {
  assert.equal(observe([row(0)]), 'ZERO_IN_RETURNED_OBSERVATIONS');
  assert.equal(observe([row(0),row(1)]), 'WAIT_OBSERVED');
  for (const pool of [[],[{}],[row(null)],[row('0')],[row(-1)],
    [{ ...row(0), dimensions:{ ...dimensions, datetimeMinute:'2026-12-01T11:59:00Z' } }],
    [{ ...row(0), dimensions:{ ...dimensions, configId:'other' } }]]) assert.equal(observe(pool), 'UNKNOWN');
  for (const rows of [[],[{ count:1,dimensions:{ coloCode:'ELSEWHERE' } }]]) assert.equal(observe([row(0)], rows), 'UNKNOWN');
  for (const extra of [{configId:'other'}, {receivedAt:'2026-12-01T12:00:06Z'},
    {response:{errors:[{}]}}, {through:'invalid'}]) assert.equal(observe([row(0)], activity, extra), 'UNKNOWN');
});
