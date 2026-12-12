import assert from 'node:assert/strict';
import test from 'node:test';
import { acquireDisposablePostgres } from './disposable-postgres-image.mjs';

test('uses the same immutable image for the primary and gateway-failure paths', () => {
  const calls = [];
  const first = acquireDisposablePostgres(image => { calls.push(image); return {status:0}; });
  assert.deepEqual(calls,[first]);
  const cached = acquireDisposablePostgres(image => {
    calls.push(image);
    return image === first ? {status:1,stderr:'failed to fetch oauth token: 504 Gateway Timeout'} : {status:0};
  });
  assert.deepEqual(calls,[first,first,cached]);
  assert.match(first,/^docker\.io\/library\/postgres@sha256:[0-9a-f]{64}$/);
  assert.equal(cached,first.replace('docker.io/','mirror.gcr.io/'));
});

test('stops on a non-transient or ambiguous failure and limits the fallback to one pull', () => {
  for (const stderr of ['401 Unauthorized','403 denied','504 digest mismatch','connection refused','']) {
    let attempts = 0;
    assert.throws(() => acquireDisposablePostgres(() => { attempts++; return {status:1,stderr}; }),/Official/);
    assert.equal(attempts,1);
  }
  let attempts = 0;
  assert.throws(() => acquireDisposablePostgres(() => { attempts++; return {status:1,stderr:'503 Unavailable'}; }),/both/);
  assert.equal(attempts,2);
});
