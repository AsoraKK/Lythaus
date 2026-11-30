import assert from 'node:assert/strict';
import test, { mock } from 'node:test';

const WAITLIST_ID = '01900000-0000-7000-8000-000000000001';
const SECOND_WAITLIST_ID = '01900000-0000-7000-8000-000000000002';
const state = { access: 'administrator', auditWrites: [], decryptions: [], queries: [], transactionCalls: 0, overflowSearch: false, legacyStatus: true };

function resetState() {
  state.access = 'administrator';
  state.auditWrites = [];
  state.decryptions = [];
  state.queries = [];
  state.transactionCalls = 0;
  state.overflowSearch = false;
  state.legacyStatus = true;
}

function result(rows = [], rowCount = rows.length) {
  return { rows, rowCount };
}

function row(id, createdAt, ciphertext) {
  return { id, email_ciphertext: ciphertext, encryption_key_version: 'v1', status: 'waiting', source: 'lythaus.co', created_at: createdAt, cursor_timestamp: createdAt.replace(/(\.\d{3})Z$/u, (_match, milliseconds) => `${milliseconds}000Z`), retention_hold: false, invite_delivery_state: 'not_invited' };
}

mock.module('@lythaus/db', { cache: true, namedExports: {
  databaseExpectationsFromEnv: () => ({}), databaseReadinessResponse: () => ({}),
  createSupportFeedbackRuntime: async () => null,
  handleSupportFeedbackRequest: async () => new Response(null, { status: 404 }),
  isSupportFeedbackPath: () => false,
  supportAuthentication: () => ({ member: async () => { throw new Error('not reached'); }, owner: async () => { throw new Error('not reached'); } }),
  enqueueTransactionalEmailIntent: async () => undefined,
  inspectDatabaseIdentity: async () => ({ readiness: 'pass', budgetLedgerApplied: true }), recordUserActivity: async () => undefined,
  transaction: async (_binding, work) => { state.transactionCalls += 1; return work({ query: async (sql, values = []) => {
    state.queries.push({ sql, values });
    if (sql.includes('FOR UPDATE') && sql.includes('FROM marketing.waitlist_signups')) {
      return result([{ status: 'waiting', source: 'keeper', retention_hold: true, legacy_status: state.legacyStatus }]);
    }
    if (/INSERT INTO system.idempotency_keys|UPDATE system.idempotency_keys|UPDATE marketing.waitlist_signups|INSERT INTO system.audit_events|SELECT marketing.unsubscribe_waitlist_entry/.test(sql)) return result([], 1);
    throw new Error(`unexpected_transaction_query:${sql}`);
  } }); },
  query: async (_binding, sql, values = []) => {
    state.queries.push({ sql, values });
    if (sql.includes('identity.admin_memberships')) return state.access === 'nonmember'
      ? result([], 0) : result([{ user_id: '01900000-0000-7000-8000-000000000099', role: state.access }], 1);
    if (sql.includes('system.rate_limit_windows')) return result([{ request_count: 1 }], 1);
    if (sql.includes('SELECT w.id, convert_from(w.email_ciphertext') && state.overflowSearch) {
      return result(Array.from({ length: 1001 }, (_, index) => row(`01900000-0000-7000-8000-${String(index + 1).padStart(12, '0')}`, '2026-08-14T10:00:00.000Z', `overflow-${index}`)));
    }
    if (sql.includes('SELECT w.id, convert_from(w.email_ciphertext')) return values.length > 1
      ? result([row(SECOND_WAITLIST_ID, '2026-08-13T10:00:00.000Z', 'ciphertext-2')])
      : result([row(WAITLIST_ID, '2026-08-14T10:00:00.000Z', 'ciphertext-1'), row(SECOND_WAITLIST_ID, '2026-08-13T10:00:00.000Z', 'ciphertext-2')]);
    if (sql.includes('count(id) FILTER')) return result([{ total_waiting: '2', last_7_days: '2', legacy_status: state.legacyStatus }], 1);
    if (sql.includes("'marketing.waitlist_viewed'")) { state.auditWrites.push({ sql, values }); return result([], 1); }
    throw new Error(`unexpected_query:${sql}`);
  },
} });

mock.module('@lythaus/observability', { cache: true, namedExports: {
  assertExpectedHostname: () => undefined, correlationId: () => 'test-correlation-id', logEvent: () => undefined,
  json: (body, options = {}) => new Response(JSON.stringify(body), { status: options.status, headers: { 'content-type': 'application/json', ...(options.headers ?? {}) } }),
} });

mock.module('@lythaus/security', { cache: true, namedExports: {
  constantTimeEqual: () => true,
  decryptField: async ({ ciphertext }) => { state.decryptions.push(ciphertext); return ciphertext === 'ciphertext-1' ? 'first@example.com' : 'second@example.com'; },
  encryptField: async (value) => ({ ciphertext: value, encryptionKeyVersion: 'v1' }),
  hashAuthToken: () => 'auth-token-hash', hashPassword: () => ({}),
  hmacLookup: () => 'access-subject-hmac', randomToken: () => 'opaque-token', uuidv7: () => '01900000-0000-7000-8000-000000000777',
} });

mock.module(new URL('../src/admin-access-runtime-policy.ts', import.meta.url), { cache: true, namedExports: {
  requireActiveAdminMembership: (membership) => membership,
  verifiedAccessSubject: async (request) => {
    const assertion = request.headers.get('cf-access-jwt-assertion');
    if (!assertion) throw new Error('access_required');
    if (assertion === 'invalid') throw new Error('access_assertion_invalid');
    return 'verified-access-subject';
  },
} });

const { default: worker } = await import('../src/index.ts');

function env() {
  return { ACCESS_SUBJECT_HMAC_KEY: 'subject-key', CORS_ALLOWED_ORIGINS: 'https://admin.lythaus.co', DB_ADMIN_FRESH: { connectionString: 'postgres://unused' }, DB_PRIVACY_FRESH: { connectionString: 'postgres://unused' }, EXPECTED_HOSTNAMES: 'admin.lythaus.co', PII_ENCRYPTION_KEY_V1: 'encryption-key' };
}

function request(path = '/api/admin/waitlist?limit=1', options = {}) {
  return new Request(`https://admin.lythaus.co${path}`, { ...options, headers: { 'cf-access-jwt-assertion': 'valid', ...(options.headers ?? {}) } });
}

test('waitlist handler returns 401 for missing or invalid Access assertions', async () => {
  resetState();
  const missing = await worker.fetch(new Request('https://admin.lythaus.co/api/admin/waitlist'), env());
  assert.equal(missing.status, 401);
  assert.equal((await missing.json()).error, 'access_required');
  const invalid = await worker.fetch(request('/api/admin/waitlist', { headers: { 'cf-access-jwt-assertion': 'invalid' } }), env());
  assert.equal(invalid.status, 401);
  assert.equal((await invalid.json()).error, 'access_assertion_invalid');
});

test('waitlist handler rejects nonmembers and non-waitlist roles', async () => {
  resetState(); state.access = 'nonmember';
  assert.equal((await worker.fetch(request(), env())).status, 403);
  resetState(); state.access = 'moderator';
  assert.equal((await worker.fetch(request(), env())).status, 403);
});

test('authorized waitlist handler decrypts, paginates, audits and returns only approved fields', async () => {
  resetState();
  const first = await worker.fetch(request(), env());
  assert.equal(first.status, 200);
  assert.equal(first.headers.get('cache-control'), 'private, no-store');
  const firstBody = await first.json();
  assert.equal(firstBody.inviteFeatureEnabled, false);
  assert.equal(firstBody.manualStatusEnabled, true);
  assert.deepEqual(firstBody.items, [{ id: WAITLIST_ID, email: 'first@example.com', status: 'waiting', source: 'lythaus.co', createdAt: '2026-08-14T10:00:00.000Z', retentionHold: false, inviteDeliveryState: 'not_invited' }]);
  assert.ok(firstBody.nextCursor);
  assert.equal(JSON.stringify(firstBody).includes('ciphertext'), false);
  assert.equal(JSON.stringify(firstBody).includes('hmac'), false);
  assert.deepEqual(state.decryptions, ['ciphertext-1']);
  assert.equal(state.auditWrites.length, 1);
  assert.deepEqual(JSON.parse(state.auditWrites[0].values[3]), { returnedRowCount: 1, requestedLimit: 1, hasCursor: false, hasMore: true, hasSearch: false, statusFilter: null, sourceFilter: null });
  assert.equal(JSON.stringify(state.auditWrites[0]).includes('first@example.com'), false);
  const listQuery = state.queries.find(entry => entry.sql.includes('SELECT w.id, convert_from(w.email_ciphertext'));
  assert.doesNotMatch(listQuery.sql, /marketing\.waitlist_invites|transactional_email_outbox/,
    'The default-off path must not reference the invitation schema before it is installed');
  const second = await worker.fetch(request(`/api/admin/waitlist?limit=1&cursor=${encodeURIComponent(firstBody.nextCursor)}`), env());
  assert.equal(second.status, 200);
  const secondBody = await second.json();
  assert.equal(secondBody.items[0].id, SECOND_WAITLIST_ID);
  assert.equal(secondBody.nextCursor, null);
});

test('enabled invitation status query is opt-in and exposes the enabled capability', async () => {
  resetState();
  const enabled = { ...env(), WAITLIST_INVITE_SCHEMA_ENABLED: 'true' };
  const response = await worker.fetch(request(), enabled);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.inviteFeatureEnabled, true);
  assert.equal(body.manualStatusEnabled, false);
  const listQuery = state.queries.find(entry => entry.sql.includes('SELECT w.id, convert_from(w.email_ciphertext'));
  assert.match(listQuery.sql, /marketing\.waitlist_invites/);
  assert.match(listQuery.sql, /system\.transactional_email_outbox/);
});

test('exact email search scans a bounded filtered page and returns no identity relation', async () => {
  resetState();
  const response = await worker.fetch(request('/api/admin/waitlist?limit=50&q=first%40example.com'), env());
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(body.items.map(item => item.email), ['first@example.com']);
  assert.equal(body.nextCursor, null);
  assert.equal(state.decryptions.length, 2);
  const recordQuery = state.queries.find(entry => entry.sql.includes('SELECT w.id, convert_from(w.email_ciphertext'));
  assert.equal(recordQuery.values[0], 1001);
  assert.doesNotMatch(recordQuery.sql, /email_lookup_hmac|identity\.contact_emails|identity\.email_credentials/);
});

test('exact email search stops after 1,000 decrypted candidates and reports a narrowable limit', async () => {
  resetState(); state.overflowSearch = true;
  const response = await worker.fetch(request('/api/admin/waitlist?q=missing%40example.invalid'), env());
  assert.equal(response.status, 422);
  assert.equal((await response.json()).error, 'waitlist_search_limit_exceeded');
  assert.equal(state.decryptions.length, 1000);
  const recordQuery = state.queries.find(entry => entry.sql.includes('SELECT w.id, convert_from(w.email_ciphertext'));
  assert.equal(recordQuery.values[0], 1001);
});

test('waitlist mutation handler rejects cross-origin and non-JSON requests before a transaction', async () => {
  resetState();
  const path = `/api/admin/waitlist/${WAITLIST_ID}/status`;
  const crossOrigin = await worker.fetch(request(path, { method: 'POST', headers: { origin: 'https://evil.example', 'content-type': 'application/json' }, body: JSON.stringify({ status: 'invited' }) }), env());
  assert.equal(crossOrigin.status, 403);
  assert.equal((await crossOrigin.json()).error, 'admin_mutation_origin_invalid');
  assert.equal(state.transactionCalls, 0);
  const nonJson = await worker.fetch(request(path, { method: 'POST', headers: { origin: 'https://admin.lythaus.co', 'content-type': 'text/plain' }, body: JSON.stringify({ status: 'invited' }) }), env());
  assert.equal(nonJson.status, 415);
  assert.equal((await nonJson.json()).error, 'admin_mutation_content_type_invalid');
  assert.equal(state.transactionCalls, 0);
});

test('waitlist invite send is closed while its schema flag is off and writes no invitation state', async () => {
  resetState();
  const path = `/api/admin/waitlist/${WAITLIST_ID}/invite`;
  const response = await worker.fetch(request(path, {
    method: 'POST',
    headers: { origin: 'https://admin.lythaus.co', 'content-type': 'application/json', 'idempotency-key': 'waitlist-invite-test-001' },
    body: JSON.stringify({ reasonCode: 'ALPHA_INVITE', confirmation: `SEND WAITLIST INVITE ${WAITLIST_ID}` }),
  }), env());
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error, 'waitlist_invites_disabled');
  assert.equal(state.transactionCalls, 0);
  assert.equal(state.queries.some(entry => /waitlist_invites|transactional_email_outbox/.test(entry.sql)), false);
});

test('waitlist unsubscribe cannot bypass the retention-aware purge-request route', async () => {
  resetState();
  const path = `/api/admin/waitlist/${WAITLIST_ID}/status`;
  const response = await worker.fetch(request(path, {
    method: 'POST',
    headers: { origin: 'https://admin.lythaus.co', 'content-type': 'application/json' },
    body: JSON.stringify({ status: 'unsubscribed', reasonCode: 'RETENTION_REVIEW', confirmation: `UNSUBSCRIBE AND REQUEST PURGE ${WAITLIST_ID}` }),
  }), env());
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error, 'invalid_waitlist_status');
  assert.equal(state.transactionCalls, 0);
});

test('manual status changes use the legacy schema only and never enqueue invitations', async () => {
  for (const method of ['POST', 'PATCH']) {
    for (const [flag, legacy, expected] of [[false, true, 200], [true, true, 409], [false, false, 409], [true, false, 409]]) {
      resetState();
      state.legacyStatus = legacy;
      const path = `/api/admin/waitlist/${WAITLIST_ID}${method === 'POST' ? '/status' : ''}`;
      const confirmation = method === 'POST' ? `UPDATE WAITLIST STATUS ${WAITLIST_ID} TO INVITED` : `UPDATE WAITLIST ${WAITLIST_ID}`;
      const input = { status: 'invited', reasonCode: 'LEGACY_REVIEW', confirmation };
      if (method === 'PATCH') input.source = 'keeper';
      const response = await worker.fetch(request(path, {
        method, headers: { origin: 'https://admin.lythaus.co', 'content-type': 'application/json' }, body: JSON.stringify(input),
      }), { ...env(), WAITLIST_INVITE_SCHEMA_ENABLED: String(flag) });
      assert.equal(response.status, expected, `${method} flag=${flag} legacy=${legacy}`);
      const body = await response.json();
      assert.equal(expected === 200 ? body.status : body.error, expected === 200 ? 'invited' : 'waitlist_status_managed');
      assert.equal(state.queries.some(({ sql }) => sql.includes('UPDATE marketing.waitlist_signups')), expected === 200);
      assert.equal(state.queries.some(({ sql }) => sql.includes('transactional_email_outbox')), false);
    }
  }
});

test('unsubscribe preserves the legacy hold or uses the installed invite-aware function, even while sends are paused', async () => {
  for (const [legacy, flag] of [[true, false], [false, false], [false, true]]) {
    resetState();
    state.legacyStatus = legacy;
    const response = await worker.fetch(request(`/api/admin/waitlist/${WAITLIST_ID}`, {
      method: 'DELETE',
      headers: { origin: 'https://admin.lythaus.co', 'content-type': 'application/json', 'idempotency-key': 'test-unsubscribe-key' },
      body: JSON.stringify({ reasonCode: 'RETENTION_REVIEW', confirmation: `UNSUBSCRIBE AND REQUEST PURGE ${WAITLIST_ID}` }),
    }), { ...env(), WAITLIST_INVITE_SCHEMA_ENABLED: String(flag) });
    assert.equal(response.status, 202);
    assert.equal((await response.json()).purgeBlockedByRetentionHold, true);
    assert.equal(state.queries.some(({ sql }) => sql.startsWith('SELECT marketing.unsubscribe_waitlist_entry')), !legacy);
    assert.equal(state.queries.some(({ sql }) => sql.includes('CASE WHEN retention_hold THEN purge_after')), legacy);
  }
});
