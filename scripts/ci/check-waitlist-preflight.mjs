#!/usr/bin/env node

import { pathToFileURL } from 'node:url';

const origin = 'https://lythaus.co';
const endpoint = 'https://api.lythaus.co/api/waitlist';

// The homepage submits JSON across origins. An HTTP client can POST directly
// even when a browser would stop at OPTIONS. Never submit the form here.
export async function checkWaitlistPreflight(request = fetch) {
  const response = await request(endpoint, {
    method: 'OPTIONS',
    redirect: 'manual',
    credentials: 'omit',
    headers: {
      origin,
      'access-control-request-method': 'POST',
      'access-control-request-headers': 'content-type',
    },
    signal: AbortSignal.timeout(15_000),
  });
  const tokens = name => (response.headers.get(name) ?? '').split(',').map(value => value.trim());
  const exactOrigin = response.headers.get('access-control-allow-origin') === origin;
  const allowsPost = tokens('access-control-allow-methods').includes('POST');
  const allowsContentType = tokens('access-control-allow-headers').some(name => name.toLowerCase() === 'content-type');
  return {
    status: response.status, exactOrigin, allowsPost, allowsContentType,
    passed: response.ok && exactOrigin && allowsPost && allowsContentType,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const result = await checkWaitlistPreflight();
    console.log(JSON.stringify({ check: 'waitlist_preflight', ...result }));
    if (!result.passed) process.exitCode = 1;
  } catch {
    console.error('Waitlist preflight response unavailable.');
    process.exitCode = 1;
  }
}
