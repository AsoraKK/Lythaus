import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { before, after, test } from 'node:test';
import { chromium, firefox, webkit } from 'playwright';
import sharp from 'sharp';
import { artworkFidelity } from '../../../scripts/tests/brand-artwork-pixels.mjs';
import {approvedStaticSource,staticBrandReference} from './static-brand-reference.mjs';

const dist = path.resolve(import.meta.dirname, '../dist');
const startupSource = path.resolve(import.meta.dirname, '../../../web');
const derivedBrand = JSON.parse(await readFile(path.resolve(import.meta.dirname, '../../../docs/brand/four-colour/manifest.json'), 'utf8'));
const evidence = process.env.HOMEPAGE_QA_DIR;
const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json', '.ttf': 'font/ttf', '.woff2': 'font/woff2' };
let server;
let origin;
let iconRedirects;

before(async () => {
  await readFile(path.join(dist, 'index.html'));
  iconRedirects = new Map((await readFile(path.join(dist, '_redirects'), 'utf8')).split('\n')
    .map(line => line.trim().split(/\s+/)).filter(([, , status]) => status === '302').map(([from, to]) => [from, to]));
  if (evidence) await mkdir(evidence, { recursive: true });
  server = createServer(async (request, response) => {
    try {
      const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
      if (iconRedirects.has(pathname)) {
        response.writeHead(302, { location: iconRedirects.get(pathname) }).end();
        return;
      }
      const startup = pathname.startsWith('/__startup/');
      const root = startup ? startupSource : dist;
      let file = path.resolve(root, '.' + (startup ? pathname.slice('/__startup'.length) : pathname));
      if (file !== root && !file.startsWith(root + path.sep)) {
        response.writeHead(403).end();
        return;
      }
      if (!path.extname(file)) file = path.join(file, 'index.html');
      let content = await readFile(file);
      if (startup && file.endsWith('/index.html')) content = content.toString().replace('$FLUTTER_BASE_HREF', '/__startup/');
      response.writeHead(200, { 'content-type': types[path.extname(file)] ?? 'application/octet-stream' }).end(content);
    } catch {
      response.writeHead(404).end();
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
});

// Use the local build even when a production site key is embedded in the HTML.
// Neither Turnstile nor the live API is needed for these rendering checks.
const localOnly = context => context.route('https://**', route => route.abort());

async function frame(page, time) {
  await page.waitForFunction(() => document.documentElement.dataset.opening === 'playing');
  await page.evaluate((currentTime) => {
    for (const animation of document.getAnimations()) {
      animation.pause();
      animation.currentTime = currentTime;
    }
  }, time);
}

async function finished(page) {
  const state = await page.evaluate(() => {
    const selectors = ['.pitch-intro-statement', '.pitch-intro-support .pitch-lede', '.pitch-intro-support .button', '.site-header'];
    return {
      visible: selectors.every((selector) => {
        const style = getComputedStyle(document.querySelector(selector));
        return style.opacity === '1' && style.visibility === 'visible' && style.display !== 'none';
      }),
      mask: getComputedStyle(document.querySelector('.wordmark-settled')).maskImage,
      sourceHidden: getComputedStyle(document.querySelector('.wordmark-optics')).visibility === 'hidden' ||
        getComputedStyle(document.querySelector('.wordmark-optics')).display === 'none',
      fallbackVisible: getComputedStyle(document.querySelector('.wordmark-fallback')).visibility === 'visible',
      moving: document.getAnimations().filter((animation) => !(animation instanceof CSSTransition) && animation.playState !== 'finished').length,
      overflow: document.documentElement.scrollWidth > window.innerWidth,
    };
  });
  assert.equal(state.visible, true, 'All hero information and navigation is readable');
  assert.match(state.mask, /wordmark-contours/, 'The complete approved outlines stay visible');
  assert.equal(state.sourceHidden, true, 'No residual light is visible');
  assert.equal(state.fallbackVisible, true, 'The complete approved wordmark is visible after playback or in fallback mode');
  assert.equal(state.moving, 0, 'The final page is still');
  assert.equal(state.overflow, false, 'No horizontal overflow');
}

async function openingPixels(page, selector = '.pitch-wordmark') {
  const box = await page.locator(selector).boundingBox();
  const png = await page.screenshot({ clip: box });
  const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  let left = 0;
  let right = 0;
  let amber = 0;
  for (let y = 0; y < info.height; y++) {
    for (let x = 0; x < info.width; x++) {
      const i = (y * info.width + x) * info.channels;
      const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
      if (r > 180 && g > 180 && b > 180) {
        if (x < info.width / 2) left++;
        else right++;
      }
      if (r > 65 && r - g >= 8 && g - b >= 8) amber++;
    }
  }
  return { png, left, right, amber };
}

for (const [engineName, engine] of Object.entries({ chromium, firefox, webkit })) {
  test(`${engineName} app opening repeats only while loading and yields immediately to Flutter`, async () => {
    const browser = await engine.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
      await localOnly(page.context());
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.route('**/__startup/{flutter_bootstrap,release-update}.js', route =>
        route.fulfill({ contentType: 'text/javascript', body: '' }));
      const logo = page.locator('.startup-wordmark');
      // The existing app embeds its own scene. The shared scene uses the same
      // wordmark slot and timeline when the app is released independently.
      const scene = logo.locator(':scope > :is(.startup-wordmark-scene, .wordmark-scene)');
      const start = async () => {
        await page.goto(origin + '/__startup/');
        await scene.waitFor({ state: 'visible', timeout: 5000 });
      };
      const sample = async time => {
        await scene.evaluate((element, currentTime) => {
          for (const animation of element.getAnimations({ subtree: true })) {
            animation.pause();
            animation.currentTime = currentTime;
          }
        }, time);
        return openingPixels(page, '.startup-wordmark');
      };
      await start();
      const bounds = await logo.boundingBox();
      const middle = await sample(660);
      assert.ok(middle.left > 20 && middle.amber > 20, 'The light reaches the letters');
      assert.equal(await page.getByRole('status').textContent(), 'Loading Lythaus');
      const settled = await sample(1600);
      assert.ok(settled.right > middle.right && settled.amber === 0, 'The whole wordmark stays visible between passes');
      assert.ok((await sample(3660)).amber > 20, 'The beam returns during a long wait');
      assert.deepEqual(await logo.boundingBox(), bounds);
      await page.evaluate(() => window.lythausStartupReady());
      assert.equal(await page.locator('#lythaus-startup').count(), 0, 'Flutter never waits for a paused beam');

      await start();
      await page.evaluate(() => window.lythausStartupFailed());
      assert.ok(await page.getByRole('button', { name: 'Try again' }).isVisible());
      await scene.waitFor({ state: 'hidden', timeout: 3000 });
      await start();
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await scene.waitFor({ state: 'hidden', timeout: 3000 });
      await page.reload();
      assert.equal(await scene.isVisible(), false);
      assert.equal(await logo.locator(':scope > .approved-brand-art').isVisible(), true);
      assert.deepEqual(await logo.boundingBox(), bounds);
      assert.deepEqual(errors, []);
    } finally { await browser.close(); }
  });

  // Isolate the responsive, interaction and frame checks so browser startup
  // across dozens of contexts cannot consume the next group's timeout.
  const openingGroup = run => async t => {
    const launchOptions = engineName === 'chromium' && process.env.CHROMIUM_PATH
      ? { executablePath: process.env.CHROMIUM_PATH, args: ['--no-sandbox'] }
      : {};
    const browser = await engine.launch(launchOptions);
    const open = async (options = {}, setup) => {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, ...options });
      await localOnly(context);
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.addInitScript(() => {
        window.openingTimes = {};
        new MutationObserver(() => {
          const state = document.documentElement.dataset.opening;
          if (state) window.openingTimes[state] = performance.now();
        }).observe(document, { subtree: true, attributes: true, attributeFilter: ['data-opening'] });
      });
      if (setup) await setup(page);
      await page.goto(origin, { waitUntil: 'load' });
      return { context, page, errors };
    };
    try { await run(t, open, browser); }
    finally { await browser.close(); }
  };

  test(engineName + ' homepage opening: layout and fallbacks', { timeout: 120000 },
    openingGroup(async (t, open) => {
      for (const [width, height] of [[1440, 900], [1280, 800], [768, 1024], [390, 844], [320, 720]]) {
        await t.test(`readable, stable completion at ${width}px`, async () => {
          const { context, page, errors } = await open({ viewport: { width, height } });
          try {
            assert.equal(await page.getByRole('heading', { level: 1, name: 'Lythaus', exact: true }).count(), 1);
            assert.equal(await page.locator('.wordmark-scene').getAttribute('aria-hidden'), 'true');
            const wordmarkGeometry = await page.evaluate(() => {
              const wordmark = document.querySelector('.pitch-wordmark');
              const bounds = wordmark.getBoundingClientRect();
              const parent = wordmark.parentElement.getBoundingClientRect();
              const clip = document.querySelector('#wordmark-space rect');
              return {
                width: bounds.width,
                expectedWidth: Math.min(parent.width, 980),
                centerDelta: Math.abs(bounds.x + bounds.width / 2 - (parent.x + parent.width / 2)),
                clip: ['x', 'y', 'width', 'height'].map((attribute) => Number(clip.getAttribute(attribute))),
              };
            });
            assert.ok(Math.abs(wordmarkGeometry.width - wordmarkGeometry.expectedWidth) < 0.1,
              'The hero wordmark doubles in size without exceeding its responsive container');
            assert.ok(wordmarkGeometry.centerDelta < 0.1, 'The hero wordmark stays centered');
            assert.deepEqual(wordmarkGeometry.clip, [-600, -500, 2300, 1150],
              'The SVG clip contains the full moving beam and its glow');
            const story = await page.locator('main').evaluate(main => {
              const typography = element => {
                const style = getComputedStyle(element);
                return [style.fontFamily, style.fontSize, style.fontWeight, style.lineHeight];
              };
              const sections = [...main.querySelectorAll('.pitch-section')];
              return {
                order: [...main.querySelectorAll('section')].map(s => s.id),
                tagline: typography(main.querySelector('.pitch-intro-statement')),
                intro: typography(main.querySelector('.pitch-lede p')),
                invitation: typography(main.querySelector('#waitlist-title')),
                body: typography(main.querySelector('.home-waitlist-copy p')),
                chapters: sections.map(section => {
                  const title = section.querySelector('h2'), body = section.querySelector('p');
                  const a = title.getBoundingClientRect(), b = body.getBoundingClientRect();
                  return { title: typography(title), body: typography(body), gap: b.top - a.bottom, inset: b.left - a.left };
                }),
              };
            });
            assert.deepEqual(story.order, ['top', 'platform', 'discovery', 'reputation', 'waitlist']);
            assert.equal(story.chapters.length, 3);
            assert.ok(parseFloat(story.tagline[1]) > parseFloat(story.invitation[1]));
            const [family, size, weight] = story.intro;
            assert.equal(family, story.body[0]);
            assert.equal(weight, story.body[2]);
            assert.ok(Math.abs(parseFloat(size) - parseFloat(story.body[1]) - 1) < 0.01,
              'The hero introduction is one pixel larger than body copy at the default text size');
            for (const chapter of story.chapters) {
              assert.deepEqual(chapter.title, story.invitation);
              assert.deepEqual(chapter.body, story.body);
              if (width <= 900) {
                assert.ok(Math.abs(chapter.inset) < 1, 'Mobile headings and paragraphs share a left edge');
                assert.ok(chapter.gap >= 8 && chapter.gap <= 20, 'Keep mobile headings close to the copy');
              }
            }
            assert.equal(await page.locator('.pitch-section-meta, .home-eyebrow').count(), 0);
            await page.waitForFunction(() => document.documentElement.dataset.opening === 'resolved');
            const elapsed = await page.evaluate(() => window.openingTimes.resolved - window.openingTimes.playing);
            assert.ok(elapsed >= 1250, 'Document loading must not consume the opening timeline');
            await finished(page);
            const outsideViewport = await page.evaluate(() => {
              const selectors = ['.brand', '.header-actions', '.header-cta', '.mobile-nav-toggle',
                '.pitch-wordmark', '.pitch-intro-statement', '.pitch-intro-support .button', '#reputation-title',
                '#platform-title', '#discovery-title', '#waitlist-title'];
              return selectors.flatMap(selector => {
                const element = document.querySelector(selector);
                if (!element || getComputedStyle(element).display === 'none') return [];
                const bounds = element.getBoundingClientRect();
                return bounds.left < -0.5 || bounds.right > innerWidth + 0.5 ? [{ selector, left: bounds.left, right: bounds.right }] : [];
              });
            });
            assert.deepEqual(outsideViewport, [], 'Visible header, wordmark, CTA and section heading fit the viewport');
            assert.deepEqual(errors, []);
            if (evidence) await page.screenshot({ path: path.join(evidence, `${engineName}-${width}-final.png`) });
          } finally { await context.close(); }
        });
      }

      await t.test('the member benefits and waitlist link work without scripts', async (navigation) => {
        const { context, page, errors } = await open({
          viewport: { width: 320, height: 720 },
          javaScriptEnabled: false,
          reducedMotion: 'reduce',
        });
        try {
          const requests = [];
          page.on('request', request => {
            if (request.method() !== 'GET' || request.url().includes('/api/')) requests.push(request.url());
          });
          assert.equal(await page.locator('.reading img').count(), 0);
          assert.equal(await page.locator('#reputation-title').textContent(), 'Membership that gives back.');
          assert.equal(await page.locator('#discovery-title').textContent(), 'Your attention belongs to you.');
          assert.equal(await page.locator('#platform-title').textContent(), 'A sanctuary for human expression.');
          assert.equal(await page.locator('#waitlist-title').textContent(), 'Join Lythaus.');
          assert.equal(await page.locator('.post-example, input[type="radio"]').count(), 0);
          const join = page.locator('.pitch-intro-support .button');
          assert.equal(await join.getAttribute('href'), '#waitlist');
          await join.press('Enter');
          await page.waitForURL('**/#waitlist');
          // Native fragment navigation can publish the URL before the next layout.
          // Poll from the test runner because page scripts are disabled here.
          await navigation.waitFor(async () => {
            const email = await page.locator('#waitlist-email').boundingBox();
            assert.ok(email && email.y >= 0 && email.y + email.height <= page.viewportSize().height,
              'The jump brings the email field into view');
          }, { timeout: 3000, interval: 50 });
          const invite = page.locator('.home-waitlist-copy a');
          assert.equal(await invite.getAttribute('href'), 'https://app.lythaus.co/invite');
          assert.equal(await invite.evaluate(link => getComputedStyle(link).textDecorationLine), 'underline');
          assert.equal(await page.locator('.discovery-mix, .share-bar').count(), 0);
          assert.doesNotMatch(await page.locator('main').innerText(), /target share|%|exposure by level/i);
          assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
          assert.deepEqual(requests, []);
          assert.deepEqual(errors, []);
        } finally { await context.close(); }
      });

      for (const [name, options, setup] of [
        ['no JavaScript', { javaScriptEnabled: false }],
        ['reduced motion', { reducedMotion: 'reduce' }],
        ['unsupported SVG masks', {}, (page) => page.addInitScript(() => { window.SVGMaskElement = undefined; })],
        ['unsupported glow colour mixing', {}, (page) => page.addInitScript(() => {
          const supports = CSS.supports.bind(CSS);
          CSS.supports = (...args) => args[0] === 'color' ? false : supports(...args);
        })],
        ['unavailable animation API', {}, (page) => page.addInitScript(() => { Element.prototype.animate = undefined; })],
        ['animation initialization failure', {}, (page) => page.addInitScript(() => {
          Element.prototype.animate = () => { throw new Error('Initialization failed'); };
        })],
        ['artwork load failure', {}, (page) => page.route('**/brand/lythaus-v1/lythaus-wordmark-white.5ba0451347e2.svg', route => route.abort())],
        ['artwork load timeout', {}, (page) => page.addInitScript(() => {
          window.Image = class { set src(value) { this.requested = value; } };
        })],
      ]) {
        await t.test(name + ' gives immediate complete content', async () => {
          const { context, page, errors } = await open(options, setup);
          try {
            if (['animation initialization failure', 'artwork load failure', 'artwork load timeout'].includes(name)) {
              await page.waitForFunction(() => document.documentElement.dataset.opening === 'resolved');
            }
            await finished(page);
            assert.deepEqual(errors, []);
            assert.equal(await page.getByRole('heading', { level: 1, name: 'Lythaus', exact: true }).count(), 1);
          } finally { await context.close(); }
        });
      }

      await t.test('optional CSS filters can be unavailable without suppressing the opening', async () => {
        const { context, page } = await open({}, (page) => page.addInitScript(() => {
          const supports = CSS.supports.bind(CSS);
          CSS.supports = (...args) => args[0] === 'filter' ? false : supports(...args);
        }));
        try {
          await frame(page, 660);
          assert.equal(await page.evaluate(() => document.documentElement.dataset.opening), 'playing');
          assert.equal(await page.locator('.wordmark-bloom').evaluate(element => getComputedStyle(element).filter), 'none');
        } finally { await context.close(); }
      });
    }));

  test(engineName + ' homepage opening: reader interactions', { timeout: 120000 },
    openingGroup(async (t, open, browser) => {
      for (const event of ['pointerdown', 'keydown', 'scroll', 'touchstart', 'focusin']) {
        for (const at of [180, 680, 1180]) {
          await t.test(`${event} resolves at ${at}ms`, async () => {
            const { context, page } = await open();
            try {
              await frame(page, at);
              if (event === 'keydown') await page.keyboard.press('Tab');
              else if (event === 'focusin') await page.locator('.brand').focus();
              else if (event === 'scroll') await page.mouse.wheel(0, 100);
              else await page.evaluate((name) => window.dispatchEvent(new Event(name)), event);
              await page.waitForFunction(() => document.documentElement.dataset.opening === 'resolved');
              await finished(page);
              await page.evaluate((name) => window.dispatchEvent(new Event(name)), event);
              await finished(page);
            } finally { await context.close(); }
          });
        }
      }

      await t.test('reduced-motion changes and viewport changes resolve playback', async () => {
        for (const change of ['motion', 'viewport']) {
          const { context, page } = await open();
          try {
            await frame(page, 600);
            if (change === 'motion') await page.emulateMedia({ reducedMotion: 'reduce' });
            else await page.setViewportSize({ width: 390, height: 844 });
            await page.waitForFunction(() => document.documentElement.dataset.opening === 'resolved');
            await finished(page);
          } finally { await context.close(); }
        }
      });

      await t.test('refresh replays; route return stays static; anchors remain usable', async () => {
        const { context, page } = await open();
        try {
          await page.waitForFunction(() => document.documentElement.dataset.opening === 'resolved');
          await finished(page);

          await page.reload({ waitUntil: 'domcontentloaded' });
          await page.waitForFunction(() => document.documentElement.dataset.opening === 'playing');
          assert.equal(await page.evaluate(() => performance.getEntriesByType('navigation')[0]?.type), 'reload');
          await page.waitForFunction(() => document.documentElement.dataset.opening === 'resolved');
          await finished(page);

          await page.goto(origin + '/privacy');
          await page.goBack({ waitUntil: 'domcontentloaded' });
          await finished(page);
          await page.locator('.pitch-intro-support').getByRole('link', { name: 'Join the waitlist', exact: true }).click();
          assert.equal(new URL(page.url()).hash, '#waitlist');
          assert.ok(await page.locator('#waitlist').isVisible());
        } finally { await context.close(); }
        const anchor = await browser.newContext();
        try {
          await localOnly(anchor);
          const page = await anchor.newPage();
          await page.goto(origin + '/#problem', { waitUntil: 'domcontentloaded' });
          await finished(page);
        } finally { await anchor.close(); }
      });

      await t.test('mobile keyboard navigation opens, closes and restores focus', async () => {
        const { context, page } = await open({ viewport: { width: 390, height: 844 } });
        try {
          await page.getByRole('button', { name: 'Menu', exact: true }).click();
          await finished(page);
          assert.equal(await page.getByRole('button', { name: 'Menu', exact: true }).getAttribute('aria-expanded'), 'true');
          await page.keyboard.press('Escape');
          assert.equal(await page.getByRole('button', { name: 'Menu', exact: true }).getAttribute('aria-expanded'), 'false');
          assert.equal(await page.locator('[data-mobile-nav-toggle]').evaluate((element) => element === document.activeElement), true);
        } finally { await context.close(); }
      });
    }));

  test(engineName + ' homepage opening: animation frames and recovery', { timeout: 120000 },
    openingGroup(async (t, open) => {
      await t.test('normal motion progressively reveals the approved wordmark with an intense amber beam', async () => {
        for (const width of [1440, 390]) {
          const frames = [];
          let lit;
          for (const time of [0, 660, 1250]) {
            const { context, page, errors } = await open({ viewport: { width, height: width === 390 ? 844 : 900 } });
            try {
              await frame(page, time);
              if (time === 660) {
                const motion = await page.evaluate(() => {
                  const scene = document.querySelector('.wordmark-scene');
                  const bloom = document.querySelector('.wordmark-bloom');
                  return {
                    state: document.documentElement.dataset.opening,
                    scene: getComputedStyle(scene).visibility,
                    fallback: getComputedStyle(document.querySelector('.wordmark-fallback')).visibility,
                    exposure: document.querySelector('.wordmark-reveal').getAttribute('mask'),
                    intensity: Number.parseFloat(getComputedStyle(scene).getPropertyValue('--light-intensity')),
                    bloomWidth: Number.parseFloat(getComputedStyle(scene).getPropertyValue('--light-bloom-width')),
                    filter: getComputedStyle(bloom).filter,
                    energy: Number(getComputedStyle(document.querySelector('[data-light-energy]')).opacity),
                  };
                });
                assert.equal(motion.state, 'playing');
                assert.equal(motion.scene, 'visible');
                assert.equal(motion.fallback, 'hidden');
                assert.equal(motion.exposure, 'url(#wordmark-exposure)');
                assert.ok(motion.intensity >= 1 && motion.energy >= .9, 'The beam reaches full energy');
                assert.ok(motion.bloomWidth >= 76 && motion.filter === 'none', 'The broad amber bloom uses unclipped SVG gradients');
                lit = await openingPixels(page);
              }
              await page.locator('.wordmark-optics').evaluate(element => element.style.setProperty('visibility', 'hidden', 'important'));
              frames.push(await openingPixels(page));
              assert.deepEqual(errors, []);
            } finally { await context.close(); }
          }
          const [before, middle, after] = frames;
          assert.ok(after.left > 30 && after.right > 30, 'The approved wordmark appears on both sides after the sweep');
          assert.ok(before.left + before.right < Math.max(12, (after.left + after.right) * .02), 'Before the sweep the wordmark is not already exposed');
          assert.ok(middle.left > after.left * .3, 'The sweep has revealed the left side midway');
          assert.ok(middle.right < Math.max(12, after.right * .12), 'The unswept right side is still hidden midway');
          assert.ok(lit.amber > middle.amber + (width === 390 ? 20 : 100), 'The visible beam adds a real amber-lit area');
          if (evidence) {
            await writeFile(path.join(evidence, `${engineName}-${width}-beam-mid.png`), lit.png);
            for (const [index, label] of ['before', 'middle', 'after'].entries()) {
              await writeFile(path.join(evidence, `${engineName}-${width}-reveal-${label}.png`), frames[index].png);
            }
          }
        }
      });

      await t.test('the amber glow fades smoothly without a rectangular clipping edge', async () => {
        const sample = async (legacyFilter = false) => {
          const { context, page, errors } = await open();
          try {
            await frame(page, 660);
            if (legacyFilter) {
              await page.locator('.wordmark-bloom, .wordmark-core').evaluateAll(elements => {
                for (const element of elements) element.style.filter = 'drop-shadow(0 0 10px var(--ds-text)) drop-shadow(0 0 32px var(--ds-accent)) drop-shadow(0 0 64px color-mix(in srgb, var(--ds-accent) 55%, transparent))';
              });
            }
            const box = await page.locator('.pitch-wordmark').boundingBox();
            const png = await page.screenshot();
            const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
            const scale = box.width / 1000;
            const centre = box.x + box.width / 2;
            const y = Math.round(box.y - 20);
            const start = Math.round(centre - 260 * scale);
            const end = Math.round(centre - 50 * scale);
            assert.ok(y > 0 && start > 0 && end < info.width, 'The glow sample is inside the viewport');
            const red = x => data[(y * info.width + x) * info.channels];
            let maximumJump = 0;
            for (let x = start + 1; x <= end; x++) maximumJump = Math.max(maximumJump, Math.abs(red(x) - red(x - 1)));
            assert.deepEqual(errors, []);
            if (evidence) await writeFile(path.join(evidence, `${engineName}-1440-beam-${legacyFilter ? 'legacy-filter' : 'edge'}.png`), png);
            return { maximumJump, glowRise: red(end) - red(start) };
          } finally { await context.close(); }
        };
        const actual = await sample();
        if (engineName === 'chromium') {
          const legacy = await sample(true);
          console.log('Chromium beam edge diagnostics:', JSON.stringify({ actual, legacy }));
        }
        assert.ok(actual.glowRise > 15, 'The sampled region contains the visible amber glow');
        assert.ok(actual.maximumJump < 20, `The glow must not have a rectangular edge; maximum adjacent jump was ${actual.maximumJump}`);
      });

      await t.test('source stays central while one beam passes over readable content', async () => {
        for (const width of [1440, 390]) {
          let previousX = -Infinity;
          for (const at of [0, 200, 390, 660, 930, 1180, 1380, 1700]) {
            const { context, page } = await open({ viewport: { width, height: width === 390 ? 844 : 900 } });
            try {
              await frame(page, at);
              const state = await page.evaluate(() => ({
                positions: Array.from(document.querySelectorAll('[data-light-position]'), (element) => new DOMMatrix(getComputedStyle(element).transform).m41),
                source: (() => {
                  const core = document.querySelector('.wordmark-core').getBoundingClientRect();
                  const scene = document.querySelector('.wordmark-scene').getBoundingClientRect();
                  return { x: core.x + core.width / 2, centre: scene.x + scene.width / 2 };
                })(),
                projection: (() => {
                  const matrix = new DOMMatrix(getComputedStyle(document.querySelector('[data-light-projection]')).transform);
                  return { origin: matrix.m41, extent: matrix.m11 };
                })(),
                copy: Number(getComputedStyle(document.querySelector('.pitch-intro-statement')).opacity),
                supportCopy: [...document.querySelectorAll('.pitch-intro-support p, .pitch-intro-support .button')].map(element => {
                  let opacity = 1;
                  for (let ancestor = element; ancestor; ancestor = ancestor.parentElement) opacity *= Number(getComputedStyle(ancestor).opacity);
                  return opacity;
                }),
                energy: Number(getComputedStyle(document.querySelector('[data-light-energy]')).opacity),
                overflow: document.documentElement.scrollWidth > innerWidth,
              }));
              assert.ok(state.positions.every((x) => Math.abs(x - state.positions[0]) < 0.01));
              assert.ok(Math.abs(state.source.x - state.source.centre) < 0.1, 'The point remains at the centre throughout');
              assert.ok(Math.abs(state.projection.origin + state.projection.extent - state.positions[0]) < 0.1, 'The beam reaches from its fixed origin to the illumination front');
              assert.ok(state.positions[0] >= previousX, 'The beam never reverses');
              previousX = state.positions[0];
              assert.equal(state.copy, 1, 'Reading content stays visible throughout the opening');
              assert.equal(state.supportCopy.length, 2);
              assert.deepEqual(state.supportCopy, [1, 1], 'Supporting text and waitlist link are always readable');
              if (at >= 1380) assert.equal(state.energy, 0);
              if (at === 1180) assert.ok(state.positions[0] > 1000, 'Beam continues beyond S');
              assert.equal(state.overflow, false);
              if (evidence) await page.screenshot({ path: path.join(evidence, `${engineName}-${width}-${at}.png`) });
            } finally { await context.close(); }
          }
        }
      });

      await t.test('pre-paint interruption cannot be undone by initialization', async () => {
        const { context, page } = await open({}, (page) => page.addInitScript(() => {
          const observer = new MutationObserver(() => {
            if (document.documentElement.dataset.opening === 'armed') {
              window.dispatchEvent(new Event('pointerdown'));
              observer.disconnect();
            }
          });
          observer.observe(document, { subtree: true, attributes: true, attributeFilter: ['data-opening'] });
        }));
        try { await finished(page); }
        finally { await context.close(); }
      });

      await t.test('pending fonts cannot indefinitely delay the opening', async () => {
        const { context, page } = await open({}, (page) => page.addInitScript(() => {
          Object.defineProperty(document.fonts, 'ready', { get: () => new Promise(() => {}) });
        }));
        try {
          await page.waitForFunction(() => document.documentElement.dataset.opening === 'playing');
          await page.keyboard.press('Tab');
          await finished(page);
        } finally { await context.close(); }
      });

      await t.test('missing initialization resolves through the watchdog', async () => {
        const { context, page } = await open({}, (page) => page.addInitScript(() => {
          const listen = document.addEventListener.bind(document);
          document.addEventListener = (name, ...args) => {
            if (name !== 'DOMContentLoaded') listen(name, ...args);
          };
        }));
        try {
          await page.waitForFunction(() => document.documentElement.dataset.opening === 'resolved');
          await finished(page);
        } finally { await context.close(); }
      });

      await t.test('late copy metrics do not move the wordmark', async () => {
        const { context, page } = await open();
        try {
          await frame(page, 300);
          const before = await page.locator('h1').boundingBox();
          await page.locator('.pitch-intro-support .pitch-lede').evaluate((element) => {
            element.style.fontSize = '23px';
          });
          const after = await page.locator('h1').boundingBox();
          assert.equal(after.y, before.y);
          assert.equal(after.width, before.width);
        } finally { await context.close(); }
      });
    }));
}

test('marketing brand assets render responsively with correct theme and MIME', { timeout: 60000 }, async () => {
  const browser = await chromium.launch(process.env.CHROMIUM_PATH ? {
    executablePath: process.env.CHROMIUM_PATH,
    args: ['--no-sandbox'],
  } : {});
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await localOnly(context);
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  await context.route('https://api.lythaus.co/**', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ fixture: 'synthetic-brand-qa' }),
  }));
  await context.route('https://challenges.cloudflare.com/**', route => route.abort());

  try {
    await page.goto(origin, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.documentElement.dataset.opening === 'resolved', null, { timeout: 5000 });
    assert.match(await page.title(), /People and their stories/u);
    assert.equal(await page.locator('.site-header .approved-brand-art').getAttribute('aria-hidden'), 'true');
    assert.equal(await page.locator('.site-header .brand').getAttribute('aria-label'), 'Lythaus home');
    const logo = await page.locator('.site-header .brand-symbol-slot').evaluate(element => {
      const slot = element.getBoundingClientRect();
      const svg = element.querySelector('svg');
      const art = svg.getBoundingClientRect();
      return {
        paths: svg.querySelectorAll('path').length,
        viewBox: svg.getAttribute('viewBox'),
        slotWidth: slot.width,
        slotHeight: slot.height,
        width: art.width,
        height: art.height,
      };
    });
    assert.equal(logo.paths, 2);
    assert.equal(logo.viewBox, '23.99000000 23.99000000 106.02000000 98.02000000');
    assert.ok(logo.slotWidth >= 39 && logo.slotWidth <= 41);
    assert.ok(logo.slotHeight >= 36 && logo.slotHeight <= 38);
    assert.ok(logo.width >= 39 && logo.width <= 41);
    assert.ok(logo.height >= 36 && logo.height <= 38);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);

    const socialImage = await page.locator('meta[property="og:image"]').getAttribute('content');
    assert.equal(new URL(socialImage).pathname, derivedBrand.web['social.png']);
    const assetTypes = await page.evaluate(async (urls) => Promise.all(urls.map(async url => {
      const response = await fetch(url);
      return { url, status: response.status, type: response.headers.get('content-type')?.split(';')[0] };
    })), [
      '/brand/lythaus-v1/lythaus-wordmark-white.5ba0451347e2.svg',
      derivedBrand.web['social.png'],
      derivedBrand.web['favicon.svg'],
      derivedBrand.web['favicon-96x96.png'],
      derivedBrand.web['favicon.ico'],
    ]);
    assert.deepEqual(assetTypes.map(asset => [asset.status, asset.type]), [
      [200, 'image/svg+xml'],
      [200, 'image/png'],
      [200, 'image/svg+xml'],
      [200, 'image/png'],
      [200, 'image/x-icon'],
    ]);
    for (const [alias, target] of Object.entries(derivedBrand.aliases.marketing)) {
      const response = await context.request.get(origin + alias, { maxRedirects: 0 });
      assert.equal(response.status(), 302);
      assert.equal(response.headers().location, target);
      const followed = await context.request.get(origin + alias);
      assert.equal(followed.status(), 200);
      assert.equal(new URL(followed.url()).pathname, target);
      const expected = derivedBrand.entries.find(entry => entry.path === 'apps/marketing-site/public' + target);
      assert.equal(createHash('sha256').update(await followed.body()).digest('hex'), expected.sha256);
    }
    // A bare /favicon.ico fetch fails without a network event in the local
    // browser fixture. Use a fresh query for browser-follow coverage; the exact
    // bare paths, redirect locations, final URLs and bytes are verified above.
    const aliases = await page.evaluate(async entries => Promise.all(entries.map(async ([alias, target]) => {
      const response = await fetch(alias + '?brand-qa=1').catch(error => { throw new Error(`${alias}: ${error.message}`); });
      return [response.status, response.redirected, new URL(response.url).pathname, target];
    })), Object.entries(derivedBrand.aliases.marketing));
    for (const [status, redirected, actual, expected] of aliases) {
      assert.equal(status, 200); assert.equal(redirected, true); assert.equal(actual, expected);
    }

    if (evidence) await page.screenshot({ path: path.join(evidence, 'marketing-brand-home-desktop.png'), fullPage: false });
    await page.setViewportSize({ width: 390, height: 844 });
    const mobileHome = await page.locator('.site-header .brand-symbol-slot').boundingBox();
    assert.ok(mobileHome.width >= 39 && mobileHome.height >= 36);
    assert.ok(await page.locator('.site-header .approved-brand-art').evaluate(element => element.getBoundingClientRect().height >= 36));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
    if (evidence) await page.screenshot({ path: path.join(evidence, 'marketing-brand-home-mobile.png'), fullPage: false });
    await page.setViewportSize({ width: 320, height: 800 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);

    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto(`${origin}/about`, { waitUntil: 'domcontentloaded' });
    const secondaryLogo = page.locator('.secondary-header .brand-symbol-slot');
    await secondaryLogo.waitFor();
    assert.equal(await secondaryLogo.locator('path').first().evaluate(element => getComputedStyle(element).fill), 'rgb(245, 243, 238)');
    assert.equal(await page.locator('.secondary-header .secondary-brand').getAttribute('aria-label'), 'Lythaus home');
    const secondaryBounds = await secondaryLogo.boundingBox();
    assert.ok(Math.abs(secondaryBounds.width - 40) < 1);
    assert.ok(Math.abs(secondaryBounds.height - 40 * 98.02 / 106.02) < 1);
    assert.equal(await page.locator('body').evaluate(element => getComputedStyle(element).backgroundColor), 'rgb(36, 35, 33)');
    assert.equal(await page.locator('#secondary-appearance').count(), 0);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
    if (evidence) await page.screenshot({ path: path.join(evidence, 'marketing-brand-secondary-mobile.png'), fullPage: false });
    await page.emulateMedia({ colorScheme: 'dark' });
    assert.equal(await page.locator('body').evaluate(element => getComputedStyle(element).backgroundColor), 'rgb(36, 35, 33)');
    const footerLogo = page.locator('.secondary-footer .secondary-brand-wordmark');
    assert.equal(await footerLogo.count(), 1);
    const footerBounds = await footerLogo.boundingBox();
    assert.ok(footerBounds.width > 0 && footerBounds.height > 0);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
    await Promise.all([
      page.waitForURL(url => url.pathname === '/'),
      page.locator('.secondary-header .secondary-brand').click(),
    ]);
    assert.equal(await page.locator('.site-header .brand').getAttribute('aria-label'), 'Lythaus home');
    assert.equal(await page.getByRole('heading', { level: 1, name: 'Lythaus', exact: true }).count(), 1);
    assert.equal(pageErrors.length, 0, pageErrors.join('\n'));
  } finally {
    await context.close();
    await browser.close();
  }
});

for (const [engineName, engine] of Object.entries({ chromium, firefox, webkit })) {
  test(`${engineName} static brand pixels survive unavailable JavaScript, masks and filters`, { timeout: 90000 }, async () => {
    const browser = await engine.launch();
    const dimensions = new Map();
    try {
      for (const [mode, javaScriptEnabled, disableEffects] of [
        ['normal', true, false],
        ['no-javascript', false, false],
        ['no-masks-or-filters', true, true],
        ['no-javascript-masks-or-filters', false, true],
      ]) {
        const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce', javaScriptEnabled });
        await localOnly(context);
        await context.route('**/__startup/flutter_bootstrap.js', route => route.fulfill({ contentType: 'text/javascript', body: '' }));
        await context.route('**/__startup/release-update.js', route => route.fulfill({ contentType: 'text/javascript', body: '' }));
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        if (disableEffects) await page.addInitScript(() => {
          window.SVGMaskElement = undefined;
          window.SVGFilterElement = undefined;
          const supports = CSS.supports.bind(CSS);
          CSS.supports = (...args) => args.some(value => /mask|filter/.test(value)) ? false : supports(...args);
        });
        try {
          for (const [route, selectors] of [
            ['/', [['.site-header .approved-brand-art','symbol'], ['.wordmark-fallback .approved-brand-art','wordmark']]],
            ['/about', [['.secondary-header .approved-brand-art','symbol'], ['.secondary-footer .approved-brand-art','wordmark']]],
            ['/__startup/', [[javaScriptEnabled ? '#lythaus-startup .approved-brand-art' : '.startup-noscript .approved-brand-art','wordmark']]],
          ]) {
            await page.goto(origin + route);
            if (disableEffects) await page.evaluate(() => {
              const style = document.createElement('style');
              style.textContent = '* { mask: none !important; -webkit-mask: none !important; filter: none !important; }';
              document.head.append(style);
            });
            assert.equal(await page.locator('body').evaluate(element => getComputedStyle(element).backgroundColor), 'rgb(36, 35, 33)');
            for (const [index, [selector,kind]] of selectors.entries()) {
              const art = page.locator(selector);
              await art.waitFor({ state: 'visible' });
              assert.deepEqual(await art.locator('path').evaluateAll(paths => [...new Set(paths.map(element => getComputedStyle(element).fill))]), ['rgb(245, 243, 238)']);
              await art.scrollIntoViewIfNeeded();
              const bounds = await art.boundingBox();
              const clip = { x: Math.floor(bounds.x) - 1, y: Math.floor(bounds.y) - 1, width: Math.ceil(bounds.width) + 2, height: Math.ceil(bounds.height) + 2 };
              const png = await page.screenshot({ clip, ...(evidence ? { path: path.join(evidence, `${engineName}-brand-${mode}-${route.replaceAll('/', '') || 'home'}-${index}.png`) } : {}) });
              const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
              let textPixels = 0, whitePixels = 0;
              for (let i = 0; i < data.length; i += 4) {
                if (data[i] === 245 && data[i + 1] === 243 && data[i + 2] === 238) textPixels++;
                if (data[i] === 255 && data[i + 1] === 255 && data[i + 2] === 255) whitePixels++;
              }
              assert.ok(textPixels > 8, `${mode} ${route} ${index} has visible nonblank approved text-colour artwork (${textPixels} text pixels, ${whitePixels} white pixels)`);
              assert.equal(whitePixels, 0, `${mode} ${route} cannot expose the original white asset fill`);
              const key = `${route}:${index}`;
              const pixels = { data, width: info.width, height: info.height };
              const detail={engineName,mode,route,index,kind,bounds,clip,normalDimensions:dimensions.get(key)};
              try{
                if(mode==='normal')dimensions.set(key,{width:bounds.width,height:bounds.height});
                else for(const axis of ['width','height'])assert.ok(Math.abs(bounds[axis]-dimensions.get(key)[axis])<0.01,`${axis} retains its normal layout size`);
                const expected=await staticBrandReference(page,kind,bounds,clip);
                if(evidence)await writeFile(path.join(evidence,`${engineName}-brand-${mode}-${route.replaceAll('/','')||'home'}-${index}-reference.png`),expected);
                const reference=await sharp(expected).ensureAlpha().raw().toBuffer({resolveWithObject:true});
                detail.fidelity=artworkFidelity(pixels,{data:reference.data,width:reference.info.width,height:reference.info.height},[36,35,33]);
              }catch(error){
                detail.error=error.message;
                throw new Error(`Static brand comparison ${JSON.stringify(detail)}: ${error.message}`,{cause:error});
              }finally{
                if(evidence)await writeFile(path.join(evidence,`${engineName}-brand-${mode}-${route.replaceAll('/','')||'home'}-${index}.json`),JSON.stringify(detail,null,2)+'\n');
              }
            }
            if (route === '/__startup/' && !javaScriptEnabled) {
              assert.equal(await page.locator('.startup-noscript').evaluate(element => getComputedStyle(element).color), 'rgb(245, 243, 238)');
              assert.equal(await page.getByText('Lythaus requires JavaScript to run. Please enable JavaScript in your browser.', { exact: true }).isVisible(), true);
            }
            if (evidence && mode === 'no-javascript-masks-or-filters') await page.screenshot({ path: path.join(evidence, `${engineName}-static-${route === '/' ? 'home' : route === '/about' ? 'about' : 'startup'}-no-js-masks-filters.png`) });
          }
          assert.deepEqual(errors, []);
        } finally { await context.close(); }
      }
    } finally { await browser.close(); }
  });

  test(`${engineName} static brand references preserve fractional geometry and reject changed artwork`, { timeout: 60000 }, async () => {
    const browser=await engine.launch(),context=await browser.newContext({viewport:{width:390,height:844}}),page=await context.newPage();
    const wordmark=await approvedStaticSource('wordmark'),symbol=await approvedStaticSource('symbol');
    const decode=async bytes=>{const {data,info}=await sharp(bytes).ensureAlpha().raw().toBuffer({resolveWithObject:true});return {data,width:info.width,height:info.height};};
    const capture=async(source,x,y,color='#F5F3EE',clipPath='none')=>{
      await page.setContent(`<style>body{margin:0;background:#242321}svg{position:absolute;left:${123+x}px;top:${354+y}px;width:144px;height:40px;clip-path:${clipPath}}svg,svg *{fill:${color}}</style>${source}`);
      const bounds=await page.locator('svg').boundingBox();
      const clip={x:Math.floor(bounds.x)-1,y:Math.floor(bounds.y)-1,width:Math.ceil(bounds.width)+2,height:Math.ceil(bounds.height)+2};
      const actual=await decode(await page.screenshot({clip}));
      const expected=await decode(await staticBrandReference(page,'wordmark',bounds,clip));
      return {actual,expected};
    };
    try{
      for(const [x,y] of [[0,0],[0,.5],[.5,0],[.5,.5]]){
        const {actual,expected}=await capture(wordmark,x,y);
        artworkFidelity(actual,expected,[36,35,33]);
      }
      for(const [name,source,color,clipPath] of [
        ['wrong symbol',symbol,'#F5F3EE','none'],
        ['wrong colour',wordmark,'#EFC58D','none'],
        ['blank','<svg xmlns="http://www.w3.org/2000/svg"></svg>','#F5F3EE','none'],
        ['clipped geometry',wordmark,'#F5F3EE','inset(0 35% 0 0)'],
      ]){
        const {actual,expected}=await capture(source,.5,.5,color,clipPath);
        assert.throws(()=>artworkFidelity(actual,expected,[36,35,33]),/Artwork fidelity/,name+' must not certify the approved wordmark');
      }
    }finally{await context.close();await browser.close();}
  });

  test(`${engineName} four-colour supporting pages and form states`, { timeout: 90000 }, async () => {
    const browser = await engine.launch();
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await localOnly(context);
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    try {
      for (const route of ['/about', '/features', '/pricing', '/privacy', '/terms', '/help', '/sign-in', '/signup', '/forgot-password']) {
        await page.goto(origin + route);
        assert.ok(await page.title());
        assert.equal(await page.locator('h1').count(), 1);
        assert.equal(await page.locator('body').evaluate(element => getComputedStyle(element).backgroundColor), 'rgb(36, 35, 33)');
        assert.equal(await page.locator('body').evaluate(element => getComputedStyle(element).color), 'rgb(245, 243, 238)');
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, route);
      }
      await page.goto(origin + '/sign-in');
      const password = page.locator('input[type="password"]');
      await password.fill('synthetic-only');
      await page.getByRole('button', { name: 'Show password', exact: true }).click();
      assert.equal(await page.locator('input[name="password"]').getAttribute('type'), 'text');
      await page.getByRole('button', { name: 'Hide password', exact: true }).click();
      await password.focus();
      assert.match(await password.evaluate(element => getComputedStyle(element).outlineColor), /239, 197, 141/);
      const submit = page.locator('button[type="submit"]');
      assert.equal(await submit.evaluate(element => getComputedStyle(element).color), 'rgb(36, 35, 33)');
      await submit.evaluate(element => { element.disabled = true; });
      assert.equal(await submit.evaluate(element => getComputedStyle(element).opacity), '1');
      await page.locator('.auth-status').evaluate(element => {
        element.dataset.state = 'error'; element.textContent = 'Unable to sign in. Check your email and password.';
      });
      assert.ok(await page.getByText('Unable to sign in. Check your email and password.', { exact: true }).isVisible());
      assert.deepEqual(errors, []);
      if (evidence) await page.screenshot({ path: path.join(evidence, `${engineName}-signin-states-mobile.png`) });
    } finally { await context.close(); await browser.close(); }
  });
}
