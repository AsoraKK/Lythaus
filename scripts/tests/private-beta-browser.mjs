import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

// Render the real release on its expected origin, with no server or live DNS.
const origin = 'https://app.lythaus.co';
const root = path.resolve(process.argv[2] ?? 'build/private-beta');
const headers = Object.fromEntries(
  readFileSync('scripts/private-beta/headers', 'utf8').trim().split(/\r?\n/).slice(1).map(line => {
    const separator = line.indexOf(':');
    assert.ok(separator > 0);
    return [line.slice(0, separator).trim().toLowerCase(), line.slice(separator + 1).trim()];
  }),
);
assert.ok(headers['content-security-policy']?.includes("default-src 'self'"));
assert.ok(existsSync(path.join(root, 'main.dart.js')));

const session = '/api/beta/session';
const discovery = '/api/feed/discover?limit=25';
const logout = '/cdn-cgi/access/logout';
const body = 'An isolated browser test story.';
const calls = [];
const failures = [];
let admitted = false;
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || undefined,
  args: ['--host-resolver-rules=MAP * ~NOTFOUND', '--disable-background-networking'],
});

try {
  const context = await browser.newContext({
    serviceWorkers: 'block',
    viewport: { width: 390, height: 844 },
  });
  await context.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    const target = url.pathname + url.search;
    const block = reason => {
      failures.push(reason);
      return route.abort();
    };
    if (url.origin !== origin || request.method() !== 'GET') return block('unexpected request');
    if (url.pathname.startsWith('/api/')) {
      if (![session, discovery].includes(target) || request.headers().authorization) return block('unexpected API');
      calls.push(target);
      if (!admitted) return route.fulfill({ status: 403, body: '' });
      if (target === session) {
        return route.fulfill({ json: { active: true, expiresAt: new Date(Date.now() + 120_000).toISOString() } });
      }
      return route.fulfill({ json: {
        items: [{
          id: 'fixture', body, topic: 'Local', authorDisplayName: 'Test author',
          publicLabel: 'Human-authored', publishedAt: '2026-11-05T12:00:00.000Z',
        }],
        nextCursor: null,
      } });
    }
    if (target === logout) {
      return route.fulfill({ contentType: 'text/html', body: '<main>Signed out</main>', headers });
    }
    const file = path.resolve(root, '.' + (url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname)));
    if (!file.startsWith(root + path.sep) || !existsSync(file) || !statSync(file).isFile()) return block('unknown asset');
    return route.fulfill({ path: file, headers });
  });
  const page = await context.newPage();
  page.on('pageerror', () => failures.push('uncaught browser error'));
  page.setDefaultTimeout(30_000);
  const button = name => page.getByRole('button', { name });
  const closed = button('Check access again');
  const story = button(/Read story/);

  await page.goto(origin);
  await page.locator('flt-semantics-placeholder').evaluate(element => element.click());
  await closed.waitFor();
  assert.deepEqual(calls, [session]);
  assert.equal(await story.count(), 0);

  admitted = true;
  await closed.click();
  await story.waitFor();
  assert.ok((await page.locator('body').ariaSnapshot()).includes(body));
  assert.equal(calls.filter(call => call === discovery).length, 1);
  await story.click();
  await button('Back to Discovery').click();
  await button('Discovery settings').click();
  await page.getByRole('switch', { name: 'Human-authored only' }).waitFor();

  admitted = false;
  await button('Refresh stories').click();
  await closed.waitFor();
  assert.equal(await story.count(), 0);
  assert.ok(!(await page.locator('body').ariaSnapshot()).includes(body));
  assert.equal(calls.filter(call => call === discovery).length, 2);
  await button('Sign out').click();
  await page.getByRole('main').waitFor();
  assert.equal(page.url(), origin + logout);
  assert.deepEqual(failures, []);
  console.log('Private reader browser passed with local assets and intercepted GET requests only.');
} finally {
  await browser.close();
}
