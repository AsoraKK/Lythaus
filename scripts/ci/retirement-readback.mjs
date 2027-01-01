import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { verifyProductionReviewGate } from './lythaus-new-core-secret-preflight.mjs';
import { githubRead } from './planetscale-native-restore-evidence.mjs';
import { reader } from './new-core-recovery-authority.mjs';
import { verifyAdminPrimary } from './new-core-admin-release.mjs';
import { measureWrittenPrimary } from '../recovery/native-integrity.mjs';

const workflow = '.github/workflows/retirement-readback.yml';
const source = '/organizations/lythaus/databases/lythaus-core';
const hash = value => createHash('sha256').update(value).digest('hex');
const fail = code => { throw new Error('retirement_' + code); };

export async function gate(env, request = fetch) {
  if (env.CONFIRM_READ_ONLY !== 'true' || env.GITHUB_WORKFLOW_SHA !== env.GITHUB_SHA
    || env.GITHUB_WORKFLOW_REF !== env.GITHUB_REPOSITORY + '/' + workflow + '@refs/heads/main') fail('context');
  await verifyProductionReviewGate({ env, fetchImpl: request, requireApproval: true, environmentId: 18972418184 });
  const main = await githubRead(env, '/git/ref/heads/main', request);
  if (main.ref !== 'refs/heads/main' || main.object?.sha !== env.GITHUB_SHA) fail('main');
}

export async function sourceMetadata(read) {
  const db = await read(source, 'source_database');
  if (db?.id !== 'hzhe0cbn6rxi' || db.name !== 'lythaus-core' || db.kind !== 'postgresql'
    || db.branches_count !== 1 || db.production_branch_web_console !== false
    || typeof db.deletion_protected !== 'boolean') fail('source');
  const branch = await read(source + '/branches/main', 'source_branch');
  if (branch?.id !== 'vqa2g2xc9wsl' || branch.name !== 'main' || branch.kind !== 'postgresql'
    || branch.production !== true || branch.deleted_at !== null || typeof branch.deletion_protected !== 'boolean') fail('branch');
  const rules = await read(source + '/cidrs?page=1&per_page=100', 'source_isolation');
  const rule = rules?.data?.[0];
  if (!Array.isArray(rules?.data) || rules.total_count !== 1 || rules.data.length !== 1
    || ![null, ''].includes(rule?.schema) || ![null, ''].includes(rule.role) || rule.deleted_at !== null
    || !Array.isArray(rule.cidrs) || rule.cidrs.length !== 1 || typeof rule.cidrs[0] !== 'string'
    || hash(rule.cidrs[0]) !== '89f0a5bea85a9a9fc18559a3c6d397807f7f6458b18ff46427dae8a6b1286165') fail('isolation');
  return { sourceIdentity: true, isolationRuleMatched: true, databaseProtected: db.deletion_protected,
    branchProtected: branch.deletion_protected, retentionChecked: false, removalAuthorized: false };
}

export async function destinationReceipt(env, request = fetch, verify = verifyAdminPrimary, measure = measureWrittenPrimary) {
  let sample;
  const coverage = await verify(env, request, undefined, async raw => {
    sample = await measure(raw);
    return sample;
  });
  const facts = sample?.facts;
  if (!sample || sample.branch !== 'xwkb9quljkzd' || sample.tables !== 102 || !facts
    || coverage.branch !== sample.branch || coverage.restoreClaimed !== false || coverage.observed !== sample.snapshotAt
    || !(Date.parse(coverage.completed) <= Date.parse(sample.snapshotAt) && Date.parse(sample.snapshotAt) < Date.parse(coverage.expires))
    || !/^[a-z0-9]{12}$/.test(coverage.backup) || facts.effects?.ambiguous !== 0
    || !Number.isSafeInteger(facts.entries) || facts.entries < 1 || coverage.permissions !== facts.entries
    || coverage.matrix !== facts.matrix || !Number.isFinite(Date.parse(coverage.expires))
    || ![sample.inventorySha256, facts.migrations, facts.schema, facts.acl, facts.matrix]
      .every(value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value))) fail('destination');
  return { branch: sample.branch, backup: coverage.backup, completed: coverage.completed, expires: coverage.expires,
    observed: sample.snapshotAt, tables: sample.tables, permissions: facts.entries, matrix: facts.matrix,
    inventory: sample.inventorySha256, migrations: facts.migrations, schema: facts.schema, grants: facts.acl,
    uncertainDelivery: false, restoreClaimed: false,
    checkpointContentsCompared: false, removalAuthorized: false };
}

async function run(env, mode) {
  await gate(env);
  if (mode === 'gate') return;
  if (mode === 'destination') return console.log(JSON.stringify(await destinationReceipt(env)));
  if (mode === 'source') return console.log(JSON.stringify(await sourceMetadata(reader(env.PLANETSCALE_API_TOKEN))));
  fail('mode');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { await run(process.env, process.argv[2]); }
  catch (error) {
    const reason = error?.message;
    console.error(/^(?:retirement_[a-z_]+|recovery_authority_source_(?:database|branch|isolation)_http_[45]\d\d|native_[a-z_]+|admin_[a-z_]+)$/.test(reason)
      ? reason : 'retirement_readback_unavailable');
    process.exitCode = 1;
  }
}
