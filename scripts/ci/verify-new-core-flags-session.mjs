import {pathToFileURL} from 'node:url';

const isolatedHostname = 'admin-new-core-test.lythaus.co';
const hosts = new Set([isolatedHostname, 'control.lythaus.co']);
const versionPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

function validateCandidate({hostname,versionId,sourceSha}) {
  if (!hosts.has(hostname) || !versionPattern.test(versionId) || !/^[a-f0-9]{40}$/.test(sourceSha)) {
    throw new Error('flags_candidate_identity_required');
  }
}

async function exactResponse(response, page, {versionId, sourceSha}, url, mediaType, status = 200) {
  if (!response || response.url() !== url || response.status() !== status || response.fromServiceWorker()
    || response.request().method() !== 'GET' || response.request().redirectedFrom() || response.request().frame() !== page.mainFrame()
    || (await response.headerValue('content-type'))?.split(';')[0].trim().toLowerCase() !== mediaType
    || await response.headerValue('x-lythaus-worker-version') !== versionId
    || await response.headerValue('x-lythaus-source-sha') !== sourceSha) {
    throw new Error('flags_serving_response_mismatch');
  }
}

export async function verifyFlagsSession(page, candidate) {
  validateCandidate(candidate);
  const {hostname,versionId,sourceSha} = candidate;
  const isolated = hostname === isolatedHostname;
  const origin = 'https://' + hostname;
  const pageUrl = origin + '/flags';
  const healthUrl = origin + '/api/admin/health';
  const apiUrl = origin + '/api/admin/moderation/cases';
  if (page.url() !== pageUrl) throw new Error('flags_owner_navigation_required');
  const waitForUiRead = url => page.waitForResponse(response => response.url() === url
    && response.request().method() === 'GET' && ['fetch','xhr'].includes(response.request().resourceType())
    && response.frame() === page.mainFrame(), {timeout:30000});
  const [health, api, document] = await Promise.all([
    waitForUiRead(healthUrl), waitForUiRead(apiUrl), page.reload({waitUntil:'domcontentloaded'}),
  ]);
  await exactResponse(document, page, candidate, pageUrl, 'text/html');
  await exactResponse(health, page, candidate, healthUrl, 'application/json');
  await exactResponse(api, page, candidate, apiUrl, 'application/json');
  let healthData, data;
  try { [healthData, data] = await Promise.all([health.json(), api.json()]); }
  catch { throw new Error('flags_invalid_json'); }
  const databaseTime = healthData?.database?.database_time;
  if (healthData?.status !== 'ok' || typeof databaseTime !== 'string'
    || !/^\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d/.test(databaseTime) || !Number.isFinite(Date.parse(databaseTime))) {
    throw new Error('flags_health_contract_mismatch');
  }
  if (!Array.isArray(data?.items) || !data.items.every(row =>
    typeof row?.id === 'string' && row.id.length > 0 && typeof row.state === 'string')) {
    throw new Error('flags_cases_contract_mismatch');
  }
  await page.getByRole('heading', {name:'Moderation cases', exact:true}).waitFor({state:'visible'});
  await page.getByRole('heading', {name:'Cases', exact:true}).waitFor({state:'visible'});
  if (page.url() !== pageUrl || await page.locator('.notice.error:visible').count()) throw new Error('flags_ui_failed');
  return {hostname, versionId, sourceSha, renderedFlags:true, sameOriginCasesJson:true, apiStatus:200,
    sameOriginHealthJson:true, healthStatus:200, ...(isolated ? {sameOriginDatabaseHealthJson:true} : {})};
}

export async function verifyNonmemberSession(page, candidate) {
  validateCandidate(candidate);
  const {hostname, versionId, sourceSha} = candidate;
  const origin = 'https://' + isolatedHostname;
  const flags = origin + '/flags';
  if (hostname !== isolatedHostname || page.url() !== flags) throw new Error('flags_isolated_session_required');
  await exactResponse(await page.reload({waitUntil:'domcontentloaded'}), page, candidate, flags, 'text/html');
  await page.getByText('This account has no active administrator membership.', {exact:true}).waitFor({state:'visible'});
  const api = origin + '/api/admin/moderation/cases';
  const response = await page.goto(api, {waitUntil:'domcontentloaded'});
  await exactResponse(response, page, candidate, api, 'application/json', 403);
  const data = await response.json();
  const workerCorrelationId = await response.headerValue('x-correlation-id');
  const date = await response.headerValue('date');
  if (data?.error !== 'admin_role_required' || !versionPattern.test(workerCorrelationId ?? '')
    || data.correlationId !== workerCorrelationId || !date || !Number.isFinite(Date.parse(date))
    || new Date(date).toUTCString() !== date
    || !(await response.headerValue('cache-control'))?.split(',').some(v => v.trim().toLowerCase() === 'no-store')) {
    throw new Error('flags_nonmember_read_unverified');
  }
  return {hostname, versionId, sourceSha, workerReadAt:new Date(date).toISOString(),
    workerCorrelationId, nonmemberDenied:true, apiStatus:403};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let browser;
  try {
    const [hostname,versionId,sourceSha,issuer,mode] = process.argv.slice(2);
    validateCandidate({hostname,versionId,sourceSha});
    if (!/^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.cloudflareaccess\.com$/.test(issuer ?? '')
      || !(process.argv.length === 6 || (process.argv.length === 7 && hostname === isolatedHostname
        && ['--verify-nonmember', '--keep-open'].includes(mode)))) {
      throw new Error('flags_reviewed_issuer_required');
    }
    const flags = 'https://' + hostname + '/flags';
    const {chromium} = await import('playwright');
    browser = await chromium.launch({headless:false});
    const context = await browser.newContext({serviceWorkers:'block',acceptDownloads:false});
    const page = await context.newPage();
    const challenged = page.waitForResponse(async response => {
      if (response.url() !== flags || ![302,303,307].includes(response.status())
        || !response.request().isNavigationRequest() || response.frame() !== page.mainFrame()) return false;
      try {
        const location = new URL(await response.headerValue('location'),flags);
        return location.origin === issuer && location.pathname.startsWith('/cdn-cgi/access/login/');
      } catch { return false; }
    });
    await Promise.all([challenged,page.goto(flags,{waitUntil:'commit'})]);
    console.log('Complete Cloudflare Access sign-in in the opened browser.');
    await page.waitForURL(flags,{timeout:300000});
    const nonmember = mode === '--verify-nonmember';
    if (!nonmember) await page.getByRole('heading',{name:'Moderation cases',exact:true}).waitFor({state:'visible',timeout:30000});
    const verify = nonmember ? verifyNonmemberSession : verifyFlagsSession;
    console.log(JSON.stringify({...await verify(page,{hostname,versionId,sourceSha}),freshAccessChallenge:true}));
    if (mode === '--keep-open' && !page.isClosed()) {
      console.log('The verified flags page is open. Close this window when you finish using the session.');
      await page.waitForEvent('close',{timeout:0});
    }
  } catch {
    console.error('Fresh owner flags acceptance was not verified.');
    process.exitCode = 1;
  } finally {
    await browser?.close();
  }
}
