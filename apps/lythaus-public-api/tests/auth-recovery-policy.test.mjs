import assert from 'node:assert/strict';
import test from 'node:test';
import { recoveryPlan, recoverySupportReason, recoveryAddressReason, lockRecoveryAccount, findRecoveryUser, claimRegistrationAddress, establishVerifiedCredential, persistRecoveryIntake, waitlistInviteSchemaInstalled, hasWaitlistInviteForVerification } from '../src/auth-recovery-policy.ts';

const account = { id: 'synthetic', status: 'active', protected_identity: false, contact_ciphertext: 'encrypted', contact_key_version: 'v1', contact_lookup: 'synthetic-digest', contact_verified: true, credential_lookup: 'synthetic-digest', credential_verified: true };

function waitlistClient(rows, checkQuery = () => {}) {
  return {
    async query(sql, values) {
      checkQuery(sql, values);
      return { rows, rowCount: rows.length };
    },
  };
}

test('waitlist recovery accepts a complete schema and permits absence only when optional', async () => {
  const installed = waitlistClient([{ invites_present: true, verifier_present: true }], sql => {
    assert.match(sql, /to_regclass\('marketing\.waitlist_invites'\)/);
    assert.match(sql, /to_regprocedure\('marketing\.lock_waitlist_invite_for_verification\(uuid,uuid,bytea\)'\)/);
  });
  assert.equal(await waitlistInviteSchemaInstalled(installed, true), true);
  assert.equal(await waitlistInviteSchemaInstalled(installed, false), true);
  const absent = waitlistClient([{ invites_present: false, verifier_present: false }]);
  assert.equal(await waitlistInviteSchemaInstalled(absent, false), false);
  await assert.rejects(waitlistInviteSchemaInstalled(absent, true), { message: 'waitlist_invite_state_unavailable' });
});

test('even optional waitlist recovery rejects partial installations and ambiguous schema results', async () => {
  const present = { invites_present: true, verifier_present: true };
  for (const rows of [
    [], [present, present],
    [{ ...present, invites_present: false }],
    [{ ...present, verifier_present: false }],
    [{ ...present, invites_present: 'true' }],
    [{ invites_present: true }],
  ]) {
    await assert.rejects(waitlistInviteSchemaInstalled(waitlistClient(rows), false), { message: 'waitlist_invite_state_unavailable' });
  }
});

test('verification checks the requested owner and distinguishes invite presence from validity', async () => {
  for (const [found, valid] of [[false, false], [true, false], [true, true]]) {
    const client = waitlistClient([{ found, valid }], (sql, values) => {
      assert.match(sql, /marketing\.lock_waitlist_invite_for_verification\(\$1, NULL, decode\('', 'base64'\)\)/);
      assert.deepEqual(values, [account.id]);
    });
    assert.equal(await hasWaitlistInviteForVerification(client, account.id), found);
  }
});

test('verification rejects missing, duplicate, malformed and contradictory invite states', async () => {
  const present = { found: true, valid: true };
  for (const rows of [
    [], [present, present],
    [{ found: false, valid: true }],
    [{ found: null, valid: false }],
    [{ found: true, valid: 'false' }],
    [{ found: false }],
  ]) {
    await assert.rejects(hasWaitlistInviteForVerification(waitlistClient(rows), account.id), { message: 'waitlist_invite_state_unavailable' });
  }
});

test('waitlist query failures are never mistaken for an absent schema or invite', async () => {
  const failure = new Error('synthetic query failure');
  const client = { async query() { throw failure; } };
  await assert.rejects(waitlistInviteSchemaInstalled(client, false), error => error === failure);
  await assert.rejects(hasWaitlistInviteForVerification(client, account.id), error => error === failure);
});

test('failed recovery is rolled back and durably diagnosed without identifying the account publicly',async()=>{
  const calls=[];
  const client={query:async(sql,values)=>{calls.push({sql,values});return {rows:[],rowCount:1};}};
  assert.equal(await persistRecoveryIntake(client,'synthetic-correlation',async()=>{throw new Error('sensitive provider detail');}),'failed');
  assert.match(calls[1].sql,/ROLLBACK TO SAVEPOINT/);
  assert.deepEqual(calls.at(-1).values.slice(1),['failed','synthetic-correlation']);
  assert.ok(!JSON.stringify(calls).includes('sensitive provider detail'));
  assert.equal(await persistRecoveryIntake(client,'synthetic-correlation',async()=>'queued'),'queued');
  await assert.rejects(persistRecoveryIntake({query:async(sql)=>{if(sql.includes('INSERT'))throw new Error('storage unavailable');}},'synthetic',async()=>'suppressed'),/storage unavailable/);
});
test('recovery keeps credential and account state distinct', () => {
  assert.equal(recoveryPlan(account), 'reset_password');
  assert.equal(recoveryPlan({ ...account, credential_verified: false, contact_verified: false }), 'credential_setup');
  assert.equal(recoveryPlan({ ...account, credential_lookup: null, credential_verified: false, status: 'relink_required' }), 'credential_setup');
  assert.equal(recoveryPlan(undefined), 'suppressed');
  for (const status of ['locked', 'suspended', 'deletion_pending', 'deleted', 'unknown']) assert.equal(recoveryPlan({ ...account, status }), 'suppressed');
});

test('recovery queries require exactly one canonical owner and serialize claims', async () => {
  const calls = [];
  let rows = [];
  const client = { query: async (sql, values) => { calls.push({sql,values}); return {rows,rowCount:rows.length}; } };
  assert.equal(await findRecoveryUser(client, 'fixture'), undefined);
  rows = [{user_id:'first'}, {user_id:'second'}];
  assert.equal(await findRecoveryUser(client, 'fixture'), undefined);
  rows = [{user_id:'first'}];
  assert.equal(await findRecoveryUser(client, 'fixture'), 'first');
  assert.equal(await claimRegistrationAddress(client, 'fixture'), false);
  rows = [];
  assert.equal(await claimRegistrationAddress(client, 'fixture'), true);
  assert.match(calls.at(-2).sql, /pg_advisory_xact_lock/);
  rows = [account];
  assert.deepEqual(await lockRecoveryAccount(client, account.id), account);
  assert.match(calls.at(-3).sql, /pg_advisory_xact_lock/);
  assert.match(calls.at(-2).sql, /FOR UPDATE/);
  rows = [];
  assert.equal(await lockRecoveryAccount(client, account.id), undefined);
});

test('credential establishment preserves the owner and revokes competing authorization', async () => {
  const calls = [];
  let rowCount = 1;
  const client = { query: async (sql, values) => { calls.push({sql,values}); return {rowCount}; } };
  const pending = {...account, credential_verified:false};
  await establishVerifiedCredential(client, pending, {synthetic:'hash'});
  assert.equal(calls.length, 5);
  assert.ok(calls.every(call=>call.values[0]===account.id));
  assert.match(calls[0].sql, /ON CONFLICT\(user_id\)/);
  assert.match(calls[2].sql, /token_version=token_version\+1/);
  assert.match(calls[3].sql, /auth_sessions SET revoked_at/);
  assert.match(calls[4].sql, /refresh_token_families SET revoked_at/);
  await assert.rejects(establishVerifiedCredential(client, account, {}), /verification_token_invalid/);
  rowCount = 0;
  await assert.rejects(establishVerifiedCredential(client, pending, {}), /verification_token_invalid/);
});
test('legacy setup requires trusted linkage and cannot claim protected/conflicting identities', () => {
  for (const override of [{ protected_identity: true }, { credential_lookup: 'conflicting-digest' }, { contact_ciphertext: null }, { contact_key_version: 'unknown' }, { contact_lookup: null }, { credential_lookup: null, contact_verified: false }]) {
    assert.equal(recoveryPlan({ ...account, ...override }), 'support_required');
  }
});

test('every support branch records its exact reason without account data', async () => {
  for (const [override, reason] of [
    [{ protected_identity: true }, 'protected_administrative_identity'],
    [{ contact_ciphertext: null }, 'missing_contact_data'],
    [{ contact_lookup: null }, 'missing_contact_data'],
    [{ contact_key_version: 'unsupported' }, 'unsupported_contact_key_version'],
    [{ credential_lookup: 'conflict' }, 'credential_contact_mismatch'],
    [{ credential_lookup: null, contact_verified: false }, 'missing_trusted_legacy_linkage'],
  ]) {
    const candidate = { ...account, ...override };
    assert.equal(recoverySupportReason(candidate), reason);
    assert.equal(recoveryPlan(candidate), 'support_required');
    const calls = [];
    const client = { query: async (sql, values) => { calls.push({sql,values}); return {rows:[],rowCount:1}; } };
    const outcome = `support_required:${recoverySupportReason(candidate)}`;
    assert.equal(await persistRecoveryIntake(client, 'synthetic-reference', async () => outcome), outcome);
    assert.deepEqual(calls.at(-1).values.slice(1), [outcome, 'synthetic-reference']);
    for (const privateValue of [account.id, account.contact_ciphertext, account.contact_lookup]) {
      assert.ok(!JSON.stringify(calls).includes(`"${privateValue}"`));
    }
    assert.ok(!calls.some(call => /INSERT INTO identity\.|transactional_email_outbox/.test(call.sql)));
  }
  assert.equal(recoverySupportReason({ ...account, protected_identity:true, contact_ciphertext:null }), 'protected_administrative_identity');
});

test('decrypted address and request lookup failures remain distinct and fail closed', () => {
  assert.equal(recoveryAddressReason(account, account.contact_lookup, 'conflicting-decryption'), 'decrypted_address_lookup_mismatch');
  assert.equal(recoveryAddressReason(account, 'conflicting-request', account.contact_lookup), 'request_contact_lookup_mismatch');
  assert.equal(recoveryAddressReason(account, account.contact_lookup, account.contact_lookup), undefined);
});

test('matching pending registrations can set credentials but protected or restricted ones cannot', async () => {
  const pending = {...account, credential_verified:false, contact_verified:false};
  assert.equal(recoverySupportReason(pending), undefined);
  assert.equal(recoveryPlan(pending), 'credential_setup');
  for (const override of [{protected_identity:true}, {status:'locked'}, {status:'suspended'}, {status:'deletion_pending'}, {credential_lookup:'conflicting'}]) {
    const calls = [];
    const client = {query:async sql => {calls.push(sql);return {rowCount:1};}};
    await assert.rejects(establishVerifiedCredential(client, {...pending,...override}, {}), /verification_token_invalid/);
    assert.deepEqual(calls, []);
  }
});
