import { cpSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Only the app accepts invitations. Keep the same static Pages output for
// a full member release and a marketing-only release.
const accountLinks = new Map([
  ['signup', '/invite'], ['sign-in', '/login'], ['invite', '/invite'],
  ['verify-email', '/invite'], ['resend-verification', '/invite'], ['check-email', '/login'],
]);

export function packageMemberMarketing(source, site, siteKey) {
  const read = file => readFileSync(join(site, file), 'utf8');
  const write = (file, value) => writeFileSync(join(site, file), value);

  // Require a fresh directory. An old build could reintroduce a signup form.
  mkdirSync(site);
  for (const entry of readdirSync(source)) {
    if (!accountLinks.has(entry)) cpSync(join(source, entry), join(site, entry), { recursive: true });
  }

  const home = read('index.html');
  if (!/^[a-zA-Z0-9_-]{20,64}$/.test(siteKey) || !home.includes(`data-turnstile-site-key="${siteKey}"`)
    || !home.includes('data-api-base-url="https://app.lythaus.co"') || !home.includes('https://app.lythaus.co/invite')
    || home.includes('api.lythaus.co') || /private beta/i.test(home)) throw new Error('invalid_build_waitlist');
  if (/\b(?:alpha|beta|guest access)\b/i.test(read('terms/index.html').replace(/<[^>]*>/g, ' ')))
    throw new Error('invalid_build_terms');

  for (const page of ['forgot-password', 'reset-password']) {
    const file = `${page}/index.html`;
    const html = read(file);
    if (!html.includes('data-api-base-url="https://app.lythaus.co"')) throw new Error('invalid_build_recovery');
    write(file, html.replaceAll('href="/sign-in"', 'href="https://app.lythaus.co/login"'));
  }
  const redirects = read('_redirects').split('\n').filter(line => !line.startsWith('/invite/'));
  for (const [page, path] of accountLinks) {
    for (const suffix of ['', '/', '/index.html']) redirects.push(`/${page}${suffix} https://app.lythaus.co${path} 302`);
  }
  redirects.push('/invite/* https://app.lythaus.co/invite/:splat 302');
  write('_redirects', redirects.join('\n') + '\n');
  write('_headers', read('_headers').replaceAll(' https://api.lythaus.co', ''));
}
