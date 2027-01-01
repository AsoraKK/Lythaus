import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { SCHEMA_SHA } from '../ci/lythaus-new-core-secret-preflight.mjs';
import { destinationReceipt, gate, sourceMetadata } from '../ci/retirement-readback.mjs';
import { reader } from '../ci/new-core-recovery-authority.mjs';

const workflow = '.github/workflows/retirement-readback.yml';
const repository = 'AsoraKK/Lythaus';
const user = { id: 211295889 };
const id = 18972418184;
const sha = 'a'.repeat(40);
const env = {
  CONFIRM_READ_ONLY: 'true', GITHUB_REPOSITORY: repository, GITHUB_REPOSITORY_ID: '1010752912',
  GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REF: 'refs/heads/main',
  GITHUB_REF_PROTECTED: 'true', GITHUB_ACTOR: repository.split('/')[0], GITHUB_ACTOR_ID: String(user.id),
  GITHUB_TRIGGERING_ACTOR: repository.split('/')[0], GITHUB_RUN_ID: '456', GITHUB_RUN_ATTEMPT: '1',
  GITHUB_WORKFLOW_SHA: sha, GITHUB_SHA: sha, REQUESTED_CONTROL_SHA: sha, GH_TOKEN: 'fixture',
  GITHUB_WORKFLOW_REF: repository + '/' + workflow + '@refs/heads/main',
  REQUESTED_SCHEMA_SHA: SCHEMA_SHA, REQUESTED_TARGET: 'lythaus/lythaus-new-core/main',
};
const github = ({ approval = true, head = sha } = {}) => async (url, options) => {
  assert.equal(options.method, 'GET');
  const reply = {
    '/environments/production': { name: 'production', id, protection_rules: [
      { type: 'branch_policy' }, { type: 'required_reviewers', prevent_self_review: false, reviewers: [{ type: 'User', reviewer: user }] },
    ], deployment_branch_policy: { protected_branches: false, custom_branch_policies: true } },
    '/environments/production/deployment-branch-policies?per_page=100': { total_count: 1, branch_policies: [{ name: 'main', type: 'branch' }] },
    '/actions/runs/456/approvals': approval ? [{ state: 'approved', user, environments: [{ id }] }] : [],
    '/git/ref/heads/main': { ref: 'refs/heads/main', object: { sha: head } },
  }[url.slice(('https://api.github.com/repos/' + repository).length)];
  assert.ok(reply);
  return Response.json(reply);
};

test('only a founder-approved first attempt from the current controller may read', async () => {
  await gate(env, github());
  for (const change of [{ GITHUB_RUN_ATTEMPT: '2' }, { GITHUB_WORKFLOW_REF: '' }, { GITHUB_REF_PROTECTED: 'false' },
    { GITHUB_TRIGGERING_ACTOR: 'other' }, { CONFIRM_READ_ONLY: 'false' }, { RUNNER_DEBUG: '1' }]) {
    await assert.rejects(gate({ ...env, ...change }, github()));
  }
  await assert.rejects(gate(env, github({ approval: false })), /owner_review_not_recorded/);
  await assert.rejects(gate(env, github({ head: 'b'.repeat(40) })), /retirement_main/);
});

const db = { name: 'lythaus-core', id: 'hzhe0cbn6rxi', kind: 'postgresql', branches_count: 1,
  production_branch_web_console: false, deletion_protected: false };
const main = { name: 'main', id: 'vqa2g2xc9wsl', kind: 'postgresql', production: true, deleted_at: null, deletion_protected: true };
const rule = { schema: '', role: null, deleted_at: null, cidrs: ['192.0.2.1/32'] };
const metadata = (database = db, branch = main, isolation = { total_count: 1, data: [rule] }) => {
  const urls = ['', '/branches/main', '/cidrs?page=1&per_page=100'];
  const rows = [database, branch, isolation];
  return sourceMetadata(reader('fixture:fixture', async (url, options) => {
    assert.equal(url, 'https://api.planetscale.com/v1/organizations/lythaus/databases/lythaus-core' + urls.shift());
    assert.equal(options.method, 'GET');
    assert.equal(options.redirect, 'error');
    return Response.json(rows.shift());
  }));
};

test('only three metadata GETs and no address, reader, custody or deletion claims', async () => {
  assert.deepEqual(await metadata(), { sourceIdentity: true, isolationRuleMatched: true,
    databaseProtected: false, branchProtected: true, retentionChecked: false, removalAuthorized: false });
  await assert.rejects(metadata({ ...db, id: '87dbkhprjh30' }), /retirement_source/);
  await assert.rejects(metadata({ ...db, branches_count: 2 }), /retirement_source/);
  await assert.rejects(metadata({ ...db, production_branch_web_console: true }), /retirement_source/);
  await assert.rejects(metadata(db, { ...main, id: 'xwkb9quljkzd' }), /retirement_branch/);
  for (const change of [{ role: 'other' }, { schema: 'postgres' }, { cidrs: ['192.0.2.2/32'] }, { deleted_at: 'yesterday' }]) {
    await assert.rejects(metadata(db, main, { total_count: 1, data: [{ ...rule, ...change }] }), /retirement_isolation/);
  }
  await assert.rejects(metadata(db, main, { total_count: 2, data: [rule] }), /retirement_isolation/);
  await assert.rejects(metadata(db, main, { total_count: 0, data: [] }), /retirement_isolation/);
});

const hash = '1'.repeat(64);
const facts = { entries: 4619, matrix: hash, migrations: hash, schema: hash, acl: hash, effects: { ambiguous: 0, queued: 2 } };
const sample = { branch: 'xwkb9quljkzd', snapshotAt: '2027-01-01T09:00:00Z', tables: 102, inventorySha256: hash, facts };
const verify = (changes = {}) => async (e, request, administrator, capture) => {
  assert.equal(administrator, undefined);
  await capture('fixture');
  return { branch: sample.branch, observed: sample.snapshotAt, completed: '2027-01-01T08:02:00Z',
    expires: '2027-01-03T08:00:00Z', backup: 'abc123abc123', restoreClaimed: false, permissions: 4619, matrix: hash, ...changes };
};
test('bind destination receipt to the current read, never credit restoration or print raw effects', async () => {
  const receipt = await destinationReceipt(env, fetch, verify(), async () => sample);
  assert.equal(receipt.restoreClaimed, false);
  assert.equal(receipt.uncertainDelivery, false);
  assert.equal(receipt.inventory, sample.inventorySha256);
  assert.equal(receipt.checkpointContentsCompared, false);
  assert.equal(receipt.removalAuthorized, false);
  assert.doesNotMatch(JSON.stringify(receipt), /queued|ambiguous|fixture/);
  for (const change of [{ restoreClaimed: true }, { expires: sample.snapshotAt }, { completed: 'invalid' },
    { branch: main.id }, { observed: 'different' }, { permissions: 0 }]) {
    await assert.rejects(destinationReceipt(env, fetch, verify(change), async () => sample), /retirement_destination/);
  }
  for (const change of [{ tables: 101 }, { facts: { ...facts, effects: { ambiguous: 1 } } }, { inventorySha256: '' }]) {
    await assert.rejects(destinationReceipt(env, fetch, verify(), async () => ({ ...sample, ...change })), /retirement_destination/);
  }
});

test('only the destination step receives New-Core SQL credentials', () => {
  const config = parse(readFileSync(workflow, 'utf8'));
  assert.deepEqual(Object.keys(config.on), ['workflow_dispatch']);
  assert.ok(Object.values(config.permissions).every(value => value === 'read'));
  const { readback } = config.jobs;
  assert.equal(readback.environment, 'production');
  const names = readback.steps.filter(step => step.env?.ADMIN_DATABASE_URL || step.env?.LEDGER_DATABASE_URL);
  assert.equal(names.length, 1);
  assert.match(names[0].run, /retirement-readback\.mjs destination$/);
  assert.deepEqual(Object.keys(readback.steps.at(-1).env).sort(), ['GH_TOKEN', 'PLANETSCALE_API_TOKEN']);
});
