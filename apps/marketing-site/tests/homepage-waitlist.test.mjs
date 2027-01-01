import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const root = path.resolve(import.meta.dirname, '..');
const homepage = fs.readFileSync(path.join(root, 'src/pages/index.astro'), 'utf8');
const layout = fs.readFileSync(path.join(root, 'src/layouts/BaseLayout.astro'), 'utf8');
const privacy = fs.readFileSync(path.join(root, 'src/pages/privacy/index.astro'), 'utf8');
const styles = fs.readFileSync(path.join(root, 'src/styles/global.css'), 'utf8');
const homePitchStyles = fs.readFileSync(path.join(root, 'src/styles/home-pitch.css'), 'utf8');
const wordmark = fs.readFileSync(path.join(root, 'src/components/OpeningWordmark.astro'), 'utf8')
  + fs.readFileSync(path.join(root, '../../web/wordmark-scene.svg'), 'utf8');
const openingStyles = fs.readFileSync(path.join(root, 'src/styles/home-opening.css'), 'utf8');
const openingScript = fs.readFileSync(path.join(root, 'src/scripts/home-opening.js'), 'utf8');
const homePitchCompactStyles = fs.readFileSync(path.join(root, 'src/styles/home-pitch-compact.css'), 'utf8');
const homeFormStyles = fs.readFileSync(path.join(root, 'src/styles/home-polish.css'), 'utf8');
const headers = fs.readFileSync(path.join(root, 'public/_headers'), 'utf8');
const manifest = fs.readFileSync(path.join(root, 'public/site.webmanifest'), 'utf8');

test('homepage uses the approved waitlist submission and accessible states', () => {
  assert.match(homepage, /aria-live="polite"/);
  assert.match(homepage, /const successMessage = "You're on the list\. If selected, you’ll receive a code at the email address you entered\."/);
  assert.match(homepage, /if \(success instanceof HTMLElement\) success\.hidden = false;\s*setStatus\(successMessage, 'success'\);/);
  assert.match(homepage, /button\.disabled = true/);
  assert.match(homepage, /Joining\.\.\./);
  assert.match(homepage, /fetch\(`\$\{apiBaseUrl\}\/api\/waitlist`/);
  assert.match(homepage, /consentVersion: 'waitlist-v1'/);
  assert.match(homepage, /action: 'waitlist_signup'/);
  assert.match(homepage, /appearance: 'interaction-only'/);
  assert.match(homepage, /execution: 'execute'/);
  assert.match(homepage, /'expired-callback': handleVerificationFailure/);
  assert.match(homepage, /'error-callback': handleVerificationFailure/);
  assert.match(homepage, /const handleVerificationFailure = \(\) => \{/);
  assert.match(homepage, /window\.turnstile\.reset\(widgetId\)/);
  assert.match(homepage, /form\.reset\(\)/);
  assert.match(homepage, /input\.reportValidity\(\)/);
  assert.match(homepage, /aria-describedby="waitlist-consent waitlist-status"/);
  assert.match(homepage, /role="status"/);
  assert.doesNotMatch(homepage, /You are on the list\. We will be in touch when a place opens\./);
});

test('homepage public copy leads with people and stays launch safe', () => {
  const publicSource = `${homepage}\n${layout}`;
  const visibleCopy = publicSource.replace(/<script[\s\S]*?<\/script>/giu, '');
  assert.doesNotMatch(visibleCopy, /\u2014/u);
  assert.doesNotMatch(visibleCopy, /lime|neon green|purple gradient|PlanetScale|Hyperdrive|Cloudflare|C2PA|stylometric|policy engine|appeal threshold|moderation weight/i);
  const content = homepage.slice(homepage.indexOf('<section class="pitch-intro"'), homepage.indexOf('<form'));
  let position = -1;
  for (const phrase of [
    'People and their stories.',
    'A new generation of social blogging for independent journalism, original creativity and shared knowledge.',
    'Join the waitlist',
    'A sanctuary for human expression.',
    'Read and share original work away from the growing tide of misinformation, artificial participation and AI-generated content.',
    'Your attention belongs to you.',
    'Choose what interests you, who you follow and what shapes your feed.',
    'Our ambition is complete transparency and personal control over your algorithm.',
    'Membership that gives back.',
    'Take part in our member rewards programme and earn both recognition and rewards for meaningful contributions on Lythaus.',
    'Join Lythaus.',
  ]) {
    const index = content.indexOf(phrase);
    assert.ok(index > position, `Expected homepage copy in order: ${phrase}`);
    assert.equal(index, content.lastIndexOf(phrase), `Duplicate homepage copy: ${phrase}`);
    position = index;
  }
  assert.ok(homepage.includes('description="A new generation of social blogging for independent journalism, original creativity and shared knowledge."'));
  assert.doesNotMatch(homepage, /The human internet is worth protecting\./);
  assert.doesNotMatch(homepage, /Not permitted as public content\. Blocked from public publication\./);
  assert.ok(layout.includes('href="https://app.lythaus.co/">Open app'));
  assert.ok(homepage.includes('href="https://app.lythaus.co/invite">Create your account'));
  assert.ok(homepage.includes('Lythaus is open by invitation.'));
  assert.doesNotMatch(visibleCopy, /private beta|Guest Preview|News Board/i);
  const retiredUserFacingNames = [String.fromCharCode(65, 115, 111, 114, 97), String.fromCharCode(65, 122, 117, 114, 101)];
  assert.doesNotMatch(visibleCopy, new RegExp(retiredUserFacingNames.join('|'), 'i'));
  assert.doesNotMatch(visibleCopy, /discovery-mix|share-bar|exposure|target share|\d%|\/art\//i);
  assert.match(styles, /--accent: var\(--ds-accent\)/);
});

test('homepage story sections keep their descriptive headings and anchors without decorative category labels', () => {
  for (const anchor of ['problem', 'human-first', 'platform', 'authorship', 'discovery', 'reputation', 'accountability', 'public-interest', 'editorial', 'why-lythaus', 'waitlist']) {
    assert.match(homepage, new RegExp(`id="${anchor}"`));
  }
  assert.doesNotMatch(homepage, /class="(?:pitch-section-meta|home-eyebrow)"/);
  assert.deepEqual([...homepage.matchAll(/class="pitch-section" id="([^"]+)"/g)].map(match => match[1]),
    ['platform', 'discovery', 'reputation']);
  assert.doesNotMatch(homepage, /story-section|story-section--tint/);
});

test('both homepage menus link to the benefits and the waitlist is the only form', () => {
  for (const [anchor, label] of [['platform', 'Why Lythaus'], ['discovery', 'Discovery'], ['reputation', 'Rewards']]) {
    assert.equal(layout.split(`href="#${anchor}" data-nav-link="${anchor}">${label}</a>`).length - 1, 2);
    assert.ok(homepage.includes(`id="${anchor}" aria-labelledby="${anchor}-title"`));
  }
  const homeMenus = [...layout.matchAll(/<nav[^>]*>\s*\{homePage \? \(\s*<>([\s\S]*?)<\/>/g)];
  assert.equal(homeMenus.length, 2);
  for (const [, menu] of homeMenus) {
    assert.deepEqual([...menu.matchAll(/data-nav-link="([^"]+)"/g)].map(match => match[1]),
      ['platform', 'discovery', 'reputation']);
    assert.ok(menu.includes('href="/features">Features'));
    assert.ok(menu.includes('href="/ai-moderation">Authorship'));
  }
  assert.match(homepage, /class="pitch-intro"/);
  assert.match(homepage, /href="#waitlist">Join the waitlist<\/a>/);
  assert.doesNotMatch(homepage, /post-example|sample-rating|sample-feeling|Illustrative post/);
  assert.equal((homepage.match(/<form\b/g) ?? []).length, 1);
  assert.doesNotMatch(homepage, /Experience Lythaus|Preview how Lythaus works|pitch-preview-shell|data-preview/);
  assert.deepEqual([...homepage.matchAll(/href="(https?:\/\/app\.lythaus\.co[^"]*)"/g)].map(m => m[1]),
    ['https://app.lythaus.co/invite']);
});

test('homepage story content remains visible without a JavaScript reveal dependency', () => {
  assert.match(homepage, /class="pitch-section/);
  assert.doesNotMatch(homepage + homePitchStyles, /pitch-reveal-pending|data-pitch-reveal/);
  assert.doesNotMatch(homePitchStyles, /\.story-section/);
});

test('shared layout provides an accessible mobile navigation fallback', () => {
  assert.match(layout, /data-mobile-nav-toggle/);
  assert.match(layout, /aria-controls="mobile-nav-panel"/);
  assert.match(layout, /data-mobile-nav-panel/);
  assert.match(layout, /aria-label="Mobile navigation"/);
  assert.match(layout, /event\.key === 'Escape'/);
  assert.match(layout, /mobile-nav-open/);
  assert.match(layout, /focusable\[focusable\.length - 1\]/);
  assert.match(layout, /const getLayoutTop = \(element\) =>/);
  assert.match(layout, /target\.classList\.add\('is-visible'\)/);
  assert.match(layout, /getLayoutTop\(target\) - headerOffset/);
  assert.match(layout, /window\.scrollTo\(\{ top, behavior \}/);
  assert.match(layout, /document\.fonts\?\.ready/);
  assert.match(layout, /window\.history\.pushState/);
  assert.match(layout, /event\.preventDefault\(\)/);
  assert.match(styles, /html:not\(\.js-enabled\) \.mobile-nav-panel/);
  assert.match(styles, /min-height: 44px/);
});

test('homepage hero has a single named heading and decorative vector lighting', () => {
  assert.match(homepage, /<div class="pitch-lede">\s*<p>A new generation of social blogging/);
  assert.equal((wordmark.match(/<h1\b/g) ?? []).length, 1);
  assert.match(wordmark, /aria-label="Lythaus"/);
  assert.match(wordmark, /<svg[^>]*aria-hidden="true"[^>]*focusable="false"/);
  assert.match(homepage, /<OpeningWordmark \/>/);
  assert.doesNotMatch(wordmark + openingScript, /pitch-letter|letter-index|letter-delay/);
  assert.doesNotMatch(homePitchStyles + openingStyles, /pitchSweep|pitch-presence|pitch-beam/);
  assert.equal((homepage.match(/class="pitch-intro-statement"/g) ?? []).length, 1);
  assert.doesNotMatch(homepage, /hero-card--signal|label-card|signal-mark/);
});

test('opening uses progressive enhancement without a new animation dependency', () => {
  assert.match(layout, /homePage && <script is:inline set:html=\{homeOpening\}/);
  assert.match(openingStyles, /prefers-reduced-motion: reduce/);
  assert.match(openingScript, /sessionStorage/);
  assert.doesNotMatch(openingScript, /setInterval|import\s|gsap|three|WebGL/);
  assert.equal((openingScript.match(/requestAnimationFrame/g) ?? []).length, 1);
  for (const event of ['pointerdown', 'keydown', 'scroll', 'touchstart', 'focusin']) {
    assert.ok(openingScript.includes("'" + event + "'"));
  }
});

test('homepage avoids blanket privacy and reward guarantees and wraps copy naturally', () => {
  assert.doesNotMatch(homepage, /we (?:never|don’t|don't) track|guaranteed rewards|100% transparent/i);
  assert.match(homepage, /class="home-waitlist-copy"[\s\S]*id="waitlist-title">Join Lythaus\./);
  assert.doesNotMatch(homePitchStyles, /\.label-card|\.hero-card--signal|--story-line/);
  assert.doesNotMatch(homepage, /<br\s*\/?\s*>/i);
});



test('homepage navigation has stable cross-browser hit areas', () => {
  assert.match(homePitchStyles, /grid-template-columns: minmax\(0, 1fr\) auto minmax\(0, 1fr\)/);
  assert.match(homePitchStyles, /\.home-page \.site-header::after[\s\S]*pointer-events: none/);
  assert.match(homePitchStyles, /\.home-page \.site-nav a[\s\S]*display: inline-flex[\s\S]*min-height: 44px/);
});

test('story and invitation share the heading scale and use one column on narrow screens', () => {
  assert.match(homePitchCompactStyles, /\.pitch-section h2,[\s\S]*\.pitch-waitlist h2,[\s\S]*var\(--pitch-title\)/);
  assert.match(homePitchCompactStyles, /@media \(max-width: 900px\) [\s\S]*grid-template-columns: minmax\(0, 1fr\)/);
  assert.match(homePitchStyles, /\.pitch-lede p,[\s\S]*\.pitch-section p,[\s\S]*var\(--pitch-body\)/);
  assert.doesNotMatch(homepage, /pitch-section--compact/);
});

test('shared layout declares Lythaus browser and home-screen assets', () => {
  assert.match(layout, /<link rel="icon" type="image\/svg\+xml" href="\/icons\/lythaus-four-colour\/favicon\.843c17f8b307\.svg" \/>/);
  assert.match(layout, /<link rel="icon" type="image\/png" href="\/icons\/lythaus-four-colour\/favicon-96x96\.de330b9cd99a\.png" sizes="96x96" \/>/);
  assert.match(layout, /<link rel="icon" type="image\/x-icon" href="\/icons\/lythaus-four-colour\/favicon\.b3b17204ae17\.ico" sizes="any" \/>/);
  assert.match(layout, /<link rel="manifest" href="\/site\.webmanifest" \/>/);
  assert.match(layout, /<link rel="apple-touch-icon" type="image\/png" href="\/icons\/lythaus-four-colour\/apple-touch-icon\.9a0cab560dae\.png" sizes="180x180" \/>/);
  assert.ok(fs.existsSync(path.join(root, 'public/favicon.ico')));
  assert.ok(fs.existsSync(path.join(root, 'public/favicon.png')));
  assert.ok(fs.existsSync(path.join(root, 'public/apple-touch-icon.png')));

  const appManifest = JSON.parse(manifest);
  assert.equal(appManifest.name, 'Lythaus');
  assert.equal(appManifest.short_name, 'Lythaus');
  assert.equal(appManifest.start_url, '/');
  assert.equal(appManifest.scope, '/');
  assert.equal(appManifest.display, 'standalone');
  assert.equal(appManifest.theme_color, '#242321');
  assert.equal(appManifest.background_color, '#242321');
  assert.deepEqual(appManifest.icons, [
    { src: '/icons/lythaus-four-colour/pwa-icon-192x192.3966427cb29f.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: '/icons/lythaus-four-colour/pwa-icon-512x512.7f0c22467699.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: '/icons/lythaus-four-colour/pwa-maskable-192x192.7105ec6fa742.png', sizes: '192x192', type: 'image/png', purpose: 'maskable' },
    { src: '/icons/lythaus-four-colour/pwa-maskable-512x512.f4fd2eb0b66a.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ]);
  for (const [file, size] of [
    ['public/icons/lythaus-192.png', 192],
    ['public/icons/lythaus-512.png', 512],
    ['public/icons/lythaus-512-maskable.png', 512],
  ]) {
    const png = fs.readFileSync(path.join(root, file));
    assert.equal(png.readUInt32BE(16), size);
    assert.equal(png.readUInt32BE(20), size);
  }
});

test('Turnstile CSP is narrowly allowlisted', () => {
  assert.match(headers, /script-src[^\n]+https:\/\/challenges\.cloudflare\.com/);
  assert.match(headers, /frame-src https:\/\/challenges\.cloudflare\.com/);
  assert.doesNotMatch(headers, /script-src[^\n]+\*/);
});

test('homepage layout remains bounded at desktop and 390 pixel widths', () => {
  assert.match(homePitchCompactStyles, /\.pitch-waitlist \{[\s\S]*grid-template-columns: minmax\(0, 4fr\) minmax\(0, 5fr\)/);
  assert.match(homeFormStyles, /\.pitch-waitlist \{[\s\S]*min-width: 0/);
  assert.match(homeFormStyles, /@media \(max-width: 700px\) \{[\s\S]*?\.pitch-waitlist \.home-waitlist-fields \{[\s\S]*?grid-template-columns: 1fr/);
  assert.match(homeFormStyles, /@media \(max-width: 700px\) \{[\s\S]*?\.pitch-waitlist \.home-waitlist-fields \.button \{[\s\S]*?width: 100%/);
  assert.match(homePitchCompactStyles, /padding-block: var\(--pitch-flow\)/);
  assert.doesNotMatch(homePitchStyles + homePitchCompactStyles + homeFormStyles, /font-size: 9px/);
});

test('Privacy Policy states the approved waitlist retention policy', () => {
  assert.match(privacy, /no more than 24 months while waiting or invited/i);
  assert.match(privacy, /within 30 days/i);
  assert.match(privacy, /legal requirement or active legal hold/i);
  assert.doesNotMatch(privacy, /\u2014/u);
});
