import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { expect } from 'playwright/test';
import { harness, newPage, enterText, screenshot, evidence } from './content-journey-browser-runtime.mjs';

const runtime = await harness();
const reports = [];
const button = (page, name) => page.getByRole('button', { name, exact: true });
const text = (page, value) => page.getByText(value, { exact: false })
  .or(page.getByLabel(new RegExp(value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))).first();
async function run(name, options, task) {
  const { page, context, result } = await newPage(runtime, options);
  result.name = name;
  try {
    await task(page, context, result);
    assert.deepEqual(result.writes, []);
    assert.deepEqual(result.errors, []);
    assert.deepEqual(result.blocked, []);
    result.status = 'passed';
  } catch (error) {
    result.status = 'failed';
    result.failure = error.stack;
    await screenshot(page, result, name + '-failure');
  } finally {
    reports.push(result);
    console.log(JSON.stringify({ name, width: result.width, theme: result.theme, status: result.status, failure: result.failure }));
    await context.close();
  }
}

try {
  for (const width of [320, 390, 1280]) for (const theme of ['light', 'dark']) {
    await run('member-feed', { width, theme }, async (page, _, result) => {
      await button(page, 'Open Discover').click();
      await button(page, 'Kai Rivers').waitFor();
      await page.getByRole('group', { name: /View Kai Rivers profile.*Synthetic published post/ }).waitFor();
      await screenshot(page, result, 'member-feed');
      await button(page, 'Post actions').click();
      for (const diagnostic of ['Created: complete', 'Media checked: none', 'Moderation: none', 'No extra signals']) {
        assert.equal(await page.getByText(diagnostic, { exact: true }).count(), 0);
      }
      await screenshot(page, result, 'member-feed-details');
      await page.getByRole('menuitem', { name: 'Post details', exact: true }).click();
      await page.getByRole('group', { name: 'Post Receipt', exact: true }).waitFor();
      await text(page, 'Submission recorded').waitFor();
      await text(page, 'A declaration does not verify authorship.').waitFor();
      await screenshot(page, result, 'member-content-history');
      await button(page, 'Close receipt').click();
      result.checks.push('Published post identifies its author', 'Post actions contain no internal states',
        'Receipt shows the recorded submission and the limits of its authorship evidence');
    });
    await run('member-composer', { width, theme }, async (page, _, result) => {
      await button(page, 'Open composer').click();
      await text(page, 'You can keep a private draft on this device.').waitFor();
      await text(page, 'Photos are not available yet').waitFor();
      await screenshot(page, result, 'member-composer');
      for (const diagnostic of ['Capture metadata hash', 'Edit history hash', 'Source attestation', 'Add media']) {
        assert.equal(await page.getByText(diagnostic, { exact: true }).count(), 0);
      }
      assert.equal(await button(page, 'Post').isEnabled(), false);
      await button(page, 'Posting policy').click();
      const policy = page.getByRole('alertdialog');
      for (const rule of ['AI-generated or AI-edited media are not permitted.',
        'Disclose AI-written text. The limit is 249 characters.', 'Ordinary text may contain up to 5,000 characters.',
        'Posting remains unavailable while publication checks are being validated.']) {
        await policy.getByText(rule, { exact: false }).or(policy.getByLabel(rule, { exact: false })).first().waitFor();
      }
      await screenshot(page, result, 'member-posting-policy');
      await button(page, 'Done').click();
      const draft = 'A quiet morning in the neighbourhood.';
      const input = page.getByRole('textbox', { name: 'Your post', exact: true });
      await enterText(page, input, draft);
      await text(page, 'Draft saved on this device.').waitFor();
      assert.equal(await input.inputValue(), draft);
      assert.equal(await button(page, 'Post').isEnabled(), false);
      assert.equal(await page.getByRole('checkbox', { name: /Human-authored|AI-assisted/ }).count(), 0);
      await screenshot(page, result, 'member-private-draft');
      await button(page, 'Close composer').click();
      await button(page, 'Open composer').waitFor();
      result.checks.push('Media availability and current posting rules', 'Local draft saved while Post stays disabled');
    });
  }
  for (const theme of ['light', 'dark']) {
    await run('member-post-history', { width: 390, theme, scenario: 'appeal' }, async (page, _, result) => {
      await button(page,'Open post').click();
      await text(page,'Synthetic published post').waitFor();
      await button(page, 'Kai Rivers').waitFor();
      const appealDetails = page.getByRole('group', { name: /Appeal in progress.*Supporting evidence supplied/ });
      await appealDetails.getByRole('button', { name: 'Trust details' }).click();
      assert.equal(await page.getByRole('checkbox', { name: 'Appeal open', exact: true }).count(), 1);
      await button(page,'View content history').click();
      await page.getByRole('group', { name: 'Post Receipt', exact: true }).waitFor();
      await text(page,'Submission recorded').waitFor();
      await text(page, 'A declaration does not verify authorship.').waitFor();
      await screenshot(page,result,'member-post-history');
      result.checks.push('Author, open appeal and supporting evidence shown on the post',
        'Trust details opens the recorded history without an appeal or publication request');
    });
  }
  await run('offline-private-draft', { width: 390, theme: 'dark' }, async (page, context, result) => {
    await button(page, 'Open composer').click();
    const body = 'A saved update while offline.';
    const input = page.getByRole('textbox', { name: /Your post/ });
    await context.setOffline(true);
    await page.waitForFunction(() => !navigator.onLine);
    await enterText(page, input, body);
    await text(page, 'Draft saved on this device.').waitFor();
    assert.equal(await input.inputValue(), body);
    assert.equal(await button(page, 'Post').isEnabled(), false);
    assert.equal(await button(page, 'Retry submission').count(), 0);
    await screenshot(page, result, 'member-offline-draft');
    await context.setOffline(false);
    await page.waitForFunction(() => navigator.onLine);
    await button(page, 'Close composer').click();
    await button(page, 'Open composer').click();
    await text(page, 'Draft restored on this device.').waitFor();
    await input.click();
    await expect(input).toHaveValue(body);
    assert.equal(await button(page, 'Post').isEnabled(), false);
    const stats = await page.evaluate(async id => (await fetch('/api/fixture/stats', {
      headers: { 'X-Synthetic-Case': id },
    })).json(), result.caseId);
    assert.deepEqual(stats.requests, []);
    assert.deepEqual(stats.posts.map(post => post.id), ['p1']);
    result.checks.push('Offline typing persists locally', 'Reopening after reconnect restores the same draft',
      'Reconnect and reopening produce no submission or retry');
  });
} finally {
  await runtime.close();
  await writeFile(evidence + '/member-experience-results.json', JSON.stringify({
    commit: process.env.QA_COMMIT ?? 'local-working-tree', syntheticFixture: true, reports,
  }, null, 2));
  process.exitCode = reports.some(result => result.status !== 'passed') ? 1 : 0;
}
