import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import YAML from 'yaml';

const source = fs.readFileSync('scripts/github/audit-repository-controls.mjs', 'utf8');

test('branch inventory reports to Actions without writing to the issue tracker', () => {
  const workflow = YAML.parse(fs.readFileSync('.github/workflows/branch-retirement.yml', 'utf8'));
  const job = workflow.jobs['inventory-and-retire'];
  assert.deepEqual(job.permissions, { contents: 'read', 'pull-requests': 'read' });
  const commands = job.steps.map(step => step.run).join('\n');
  assert.doesNotMatch(commands, /gh\s+issue\s+create/);
  assert.match(commands, />>\s*"\$GITHUB_STEP_SUMMARY"/);
  assert.ok(job.steps.some(step => step.uses?.startsWith('actions/upload-artifact@')
    && step.if === 'always()' && step.with.path === '.artifacts/branch-retirement'));
});

test('GitHub controls audit is read-only and never writes secret values', () => {
  for (const forbidden of ['method: \'POST\'', 'method: \'PUT\'', 'method: \'PATCH\'', 'method: \'DELETE\'', 'secrets.items.map(({ name, value })']) {
    if (source.includes(forbidden)) throw new Error(`unsafe controls audit source found: ${forbidden}`);
  }
  for (const required of ['repositorySecrets', 'repositoryVariables', 'deployKeys', 'hooks', 'installations', 'humanReviewRequired', 'mutationPerformed: false']) {
    if (!source.includes(required)) throw new Error(`missing controls audit field: ${required}`);
  }
});
