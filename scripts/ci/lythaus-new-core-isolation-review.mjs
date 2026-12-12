import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { inspectControlRouting } from './control-host-routing.mjs';
import { managedAdminUsername } from './isolated-managed-admin-role.mjs';
import { verifyExistingGate } from './lythaus-new-core-secret-preflight.mjs';

export const TARGET = Object.freeze({
  account: 'e5b7ae46e04698f507b7e4b3d4ef1af0', zone: '7bc572c8b7cd3c00be9c655176c29382',
  hostname: 'admin-new-core-test.lythaus.co', worker: 'lythaus-admin-api-new-core-test',
  hyperdrive: '7e39fc4a286147988ed12df7a6322616', branch: 'xwkb9quljkzd',
  origin: '30458dae9a257fc30c567ae95f44975fc766233fb11fc15d2542399bbdcd3558',
  candidate: '3fbaea846f67fe5ad452d53c456b5355069757ca',
});
const API = 'https://api.cloudflare.com/client/v4';
const ACCOUNT = `/accounts/${TARGET.account}`;
const ZONE = `/zones/${TARGET.zone}`;
const REPOSITORY = new URL('https://github.com/AsoraKK/Lythaus/').pathname.slice(1, -1);
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const fail = code => { throw new Error(code); };
const domains = app => [...new Set([app.domain, app.destination, ...(app.domains ?? []),
  ...(app.self_hosted_domains ?? [])].filter(v => typeof v === 'string').map(v => v.toLowerCase()))];
function coversTarget(value) {
  const hostname = value.split('/')[0];
  return hostname === TARGET.hostname || hostname.startsWith('*.') && TARGET.hostname.endsWith(hostname.slice(1));
}
function emailSelector(value) {
  if (!value || Object.keys(value).length !== 1 || !Object.hasOwn(value, 'email')) return null;
  const email = value.email;
  return typeof email === 'string' ? email : email && Object.keys(email).length === 1 && typeof email.email === 'string' ? email.email : null;
}
export function accessEvidence(apps, policies, expectedOwner) {
  const covering = apps.filter(a => domains(a).some(coversTarget));
  const exact = covering.filter(a => domains(a).length === 1 && domains(a)[0] === TARGET.hostname && a.type === 'self_hosted');
  const app = exact.length === 1 ? exact[0] : null;
  const allow = policies.filter(p => (p.decision ?? p.action) === 'allow');
  const deny = policies.filter(p => ['deny', 'block'].includes(p.decision ?? p.action));
  const owner = allow.length === 1 && allow[0].include?.length === 1 ? emailSelector(allow[0].include[0]) : null;
  const noExtras = p => (p.exclude?.length ?? 0) === 0 && (p.require?.length ?? 0) === 0 && p.enabled !== false;
  const soleHumanPolicy = Boolean(app && covering.length === 1 && policies.length === 2 && owner
    && allow.every(noExtras) && deny.length === 1 && noExtras(deny[0]) && deny[0].include?.length === 1
    && Number.isInteger(allow[0].precedence) && Number.isInteger(deny[0].precedence) && allow[0].precedence < deny[0].precedence
    && Object.keys(deny[0].include[0]).length === 1 && (deny[0].include[0].everyone === true
      || deny[0].include[0].everyone && Object.keys(deny[0].include[0].everyone).length === 0));
  const expectedPresent = typeof expectedOwner === 'string' && /^[^@\s]+@[^@\s]+$/.test(expectedOwner);
  return { exactApplicationCount: exact.length, overlappingApplicationCount: covering.length,
    applicationId: app?.id ?? null, audienceSha256: typeof app?.aud === 'string' ? hash(app.aud) : null,
    soleHumanPolicy, privateOwnerExpectationPresent: expectedPresent,
    intendedOwnerVerified: expectedPresent ? soleHumanPolicy && owner.toLowerCase() === expectedOwner.toLowerCase() : null,
    humanAllowCount: allow.length, denyCount: deny.length,
    bypassOrServicePolicyCount: policies.filter(p => ['bypass','service_auth'].includes(p.decision ?? p.action)).length };
}
export function hyperdriveEvidence(config, managedAdmin, target = TARGET) {
  const o = config?.origin ?? {}, user = o.user ?? o.username ?? '';
  const branchMatch = typeof user === 'string' && user.endsWith(`.${target.branch}`);
  const canonical = ['lythaus_migrations','lythaus_admin','lythaus_runtime','lythaus_jobs','lythaus_privacy','lythaus_verifier'];
  const ambiguousUser = o.user !== undefined && o.username !== undefined && o.user !== o.username;
  const role = ambiguousUser ? null : managedAdmin
    ? (target === TARGET && user === managedAdminUsername(managedAdmin) + '.' + TARGET.branch ? 'lythaus_admin' : null)
    : canonical.find(r => user === `${r}.${target.branch}`) ?? null;
  const fingerprint = typeof o.host === 'string' && Number(o.port) === 5432 && o.scheme === 'postgres' && o.database === 'postgres'
    ? hash(JSON.stringify({ scheme:'postgres', host:o.host.toLowerCase(), port:5432, database:'postgres' })) : null;
  return { exists:Boolean(config), idMatches:config?.id === target.hyperdrive, branchMatches:branchMatch,
    originMatches:fingerprint === target.origin, logicalDatabaseMatches:o.database === 'postgres', scopedRole:role,
    scopedAdminLogin:role === 'lythaus_admin', cacheDisabled:config?.caching?.disabled === true,
    verifyFullAndCaConfigured:config?.mtls?.sslmode === 'verify-full' && typeof config.mtls.ca_certificate_id === 'string' && config.mtls.ca_certificate_id.length > 0 };
}
export function databaseBindings(settings) {
  return (settings?.bindings ?? []).filter(b => b.type === 'hyperdrive').map(b => ({ name:b.name, id:b.id }))
    .sort((a,b) => a.name.localeCompare(b.name));
}
function allowedPath(path) {
  if ([`${ACCOUNT}/hyperdrive/configs/${TARGET.hyperdrive}`,`${ACCOUNT}/access/organizations`,
    `${ZONE}`,`${ZONE}/workers/routes`].includes(path)) return true;
  if (new RegExp(`^${ACCOUNT}/access/apps(?:/[a-zA-Z0-9_-]+/policies)?\\?per_page=100&page=[1-9][0-9]?$`).test(path)) return true;
  if (new RegExp(`^${ACCOUNT}/workers/scripts\\?per_page=100&page=[1-9][0-9]?$`).test(path)) return true;
  if (new RegExp(`^${ACCOUNT}/workers/scripts/[a-zA-Z0-9_-]+/(?:settings|deployments|subdomain|versions/[a-f0-9-]+)$`).test(path)) return true;
  return path === `${ZONE}/dns_records?name=${TARGET.hostname}&per_page=100&page=1`;
}
export function createReadOnlyClient(token, fetchImpl = fetch, connectorDiscovery = false, onlyPaths) {
  const reads = [];
  const get = async (path, optional = false) => {
    const connectorPath = connectorDiscovery && (new RegExp('^' + ACCOUNT + '/hyperdrive/configs/[a-f0-9]{32}$').test(path)
      || new RegExp('^' + ACCOUNT + '/hyperdrive/configs\\?per_page=100&page=[1-9][0-9]?$').test(path));
    const permitted = onlyPaths ? onlyPaths.has(path) : allowedPath(path) || connectorPath;
    if (!token || !permitted || reads.length >= 160) fail('isolation_read_scope_blocked');
    reads.push(path);
    const stage = path.includes('/hyperdrive/') ? 'hyperdrive' : path.includes('/policies?') ? 'access_policies'
      : path.includes('/access/apps') ? 'access_apps' : path.includes('/access/service_tokens?') ? 'access_service_tokens'
        : path.endsWith('/access/organizations') ? 'access_organization'
        : path.endsWith('/settings') ? 'worker_settings' : path.endsWith('/deployments') ? 'worker_deployments'
          : path.endsWith('/subdomain') ? 'worker_subdomain' : path.includes('/versions/') ? 'worker_version'
            : path.includes('/workers/workers/') ? 'worker_details'
            : path.includes('/workers/scripts?') ? 'worker_inventory' : path.includes('/dns_records?') ? 'dns'
              : path.endsWith('/workers/routes') ? 'routes' : 'zone';
    let response;
    try { response = await fetchImpl(API + path, { method:'GET', redirect:'error', cache:'no-store',
      headers:{ authorization:`Bearer ${token}`, accept:'application/json' }, signal:AbortSignal.timeout(15000) }); }
    catch { fail(`isolation_provider_${stage}_read_unavailable`); }
    if (optional && response.status === 404) { await response.body?.cancel(); return null; }
    if (response.status !== 200 || response.redirected || response.url && response.url !== API + path) {
      await response.body?.cancel(); fail(`isolation_provider_${stage}_http_${Number(response.status)}`);
    }
    if (!response.body) fail('isolation_provider_body_missing');
    const parts = []; let size = 0;
    for await (const part of response.body) { size += part.byteLength; if (size > 1048576) { await response.body.cancel().catch(()=>{}); fail('isolation_provider_body_oversized'); } parts.push(part); }
    let payload; try { payload = JSON.parse(Buffer.concat(parts).toString('utf8')); } catch { fail('isolation_provider_json_invalid'); }
    if (payload?.success !== true || !Object.hasOwn(payload,'result')) fail('isolation_provider_result_invalid');
    return payload;
  };
  const list = async path => {
    const all = [], seen = new Set();
    for (let page=1;page<=10;page++) {
      const payload = await get(`${path}?per_page=100&page=${page}`);
      if (!Array.isArray(payload.result)) fail('isolation_inventory_invalid');
      for (const row of payload.result) { const id = row.id ?? row.name; if (!id || seen.has(id)) fail('isolation_inventory_ambiguous'); seen.add(id); all.push(row); }
      const pages = payload.result_info?.total_pages;
      if (Number.isInteger(pages) && page >= pages || pages === undefined && payload.result.length < 100) return all;
    }
    fail('isolation_inventory_incomplete');
  };
  return { get, list, reads };
}

export async function inspectMachineAccess({token, expectedClientId, fetchImpl = fetch}) {
  if (!/^[a-f0-9]{32}\.access$/.test(expectedClientId ?? '')) fail('machine_client_id_unavailable');
  const appId = 'fa6906cc-3daf-4beb-82b5-143e708eca0d';
  const host = 'admin-api.lythaus.co';
  const appPath = ACCOUNT + '/access/apps/' + appId;
  const allowed = new Set([appPath]);
  const api = createReadOnlyClient(token,fetchImpl,false,allowed);
  async function inventory(path) {
    const rows = [], ids = new Set();
    let total, pageCount;
    for (let page = 1; page <= 10; page++) {
      const url = path + '?per_page=100&page=' + page;
      allowed.add(url);
      const {result,result_info:info} = await api.get(url);
      if (!Array.isArray(result) || result.length > 100 || info?.page !== page ||
        !Number.isSafeInteger(info.total_count) || info.total_count < 0 ||
        (info.count !== undefined && info.count !== result.length) || (info.per_page !== undefined && info.per_page !== 100) ||
        (info.total_pages !== undefined && (!Number.isSafeInteger(info.total_pages) || info.total_pages < 0)) ||
        (page > 1 && (info.total_count !== total || info.total_pages !== pageCount))) fail('machine_inventory_unverified');
      total = info.total_count;
      pageCount = info.total_pages;
      for (const row of result) {
        if (!UUID.test(row?.id ?? '') || ids.has(row.id)) fail('machine_inventory_ambiguous');
        ids.add(row.id);
        rows.push(row);
      }
      if (rows.length === total) {
        if (pageCount !== undefined && page !== Math.max(1,pageCount)) fail('machine_inventory_unverified');
        return rows;
      }
      if (!result.length || rows.length > total || (pageCount !== undefined && page >= pageCount)) break;
    }
    fail('machine_inventory_incomplete');
  }
  function checkApp(app) {
    if (app?.id !== appId || app.type !== 'self_hosted' || app.domain !== host ||
      (app.account_id !== undefined && app.account_id !== TARGET.account) ||
      domains(app).some(value => value !== host) || !/^[a-f0-9]{64}$/.test(app.aud ?? '') ||
      !Array.isArray(app.destinations) || app.destinations.length !== 1 ||
      app.destinations[0]?.type !== 'public' || app.destinations[0].uri !== host) fail('machine_application_unverified');
  }
  const app = (await api.get(appPath)).result;
  checkApp(app);
  const policies = await inventory(appPath + '/policies');
  function policySelector(all) {
    if (!Array.isArray(all) || all.length !== 3 ||
      all.some(p => !UUID.test(p?.id ?? '') || p.enabled === false || !Array.isArray(p.include) || p.include.length !== 1 ||
        ![p.require,p.exclude].every(rules => rules == null || (Array.isArray(rules) && rules.length === 0)))) {
      fail('machine_policy_unverified');
    }
    const human = all.find(p => p.decision === 'allow');
    const deny = all.find(p => p.decision === 'deny');
    const machine = all.find(p => p.decision === 'non_identity');
    const rule = machine?.include[0];
    const everyone = deny?.include[0];
    const allUsers = everyone?.everyone;
    if (!emailSelector(human?.include[0]) || !everyone || Object.keys(everyone).length !== 1 ||
      !(allUsers === true || (allUsers && Object.getPrototypeOf(allUsers) === Object.prototype && Object.keys(allUsers).length === 0)) ||
      !rule || Object.keys(rule).length !== 1) {
      fail('machine_policy_unverified');
    }
    const selector = rule.service_token;
    if (!selector || Object.keys(selector).length !== 1) fail('machine_selector_unverified');
    const id = selector.token_id ?? selector.id;
    if (!UUID.test(id ?? '')) fail('machine_selector_unverified');
    return {policyId:machine.id, tokenId:id};
  }
  const {policyId,tokenId} = policySelector(policies);
  function checkAttachedPolicies(snapshot, details) {
    const selector = policySelector(details);
    const attached = snapshot.policies;
    if (snapshot.aud !== app.aud || selector.policyId !== policyId || selector.tokenId !== tokenId ||
      !Array.isArray(attached) || attached.length !== details.length ||
      !details.every(policy => policies.some(initial => initial.id === policy.id) &&
        attached.some(item => item?.id === policy.id && (item.decision === undefined || item.decision === policy.decision)))) {
      fail('machine_application_changed');
    }
    const serviceSummary = attached.find(item => item.id === policyId);
    if (serviceSummary.include !== undefined &&
      policySelector(details.map(item => item.id === policyId ? {...item,...serviceSummary} : item)).tokenId !== tokenId) {
      fail('machine_application_changed');
    }
  }
  checkAttachedPolicies(app,policies);
  const tokens = await inventory(ACCOUNT + '/access/service_tokens');
  const matches = tokens.filter(row => row.client_id === expectedClientId);
  if (matches.length !== 1 || matches[0].id !== tokenId ||
    !(Date.parse(matches[0].expires_at) > Date.now())) fail('machine_service_token_unverified');
  const current = (await api.get(appPath)).result;
  checkApp(current);
  checkAttachedPolicies(current,await inventory(appPath + '/policies'));
  return {machineApplicationTargetVerified:true, servicePolicyVerified:true, protectedClientIdMatches:true,
    audienceSha256:hash(app.aud), servicePolicyIdSha256:hash(policyId), serviceTokenIdSha256:hash(tokenId),
    serviceClientIdSha256:hash(expectedClientId)};
}
function hasConnectorIdentity(origin) {
  const nonempty = value => typeof value === 'string' && value.trim().length > 0;
  const login = origin?.user ?? origin?.username;
  if (nonempty(login) && (origin.user === undefined || origin.username === undefined || origin.user === origin.username)) return true;
  const port = typeof origin?.port === 'string' && /^\d+$/.test(origin.port) ? Number(origin.port) : origin?.port;
  return [origin?.host,origin?.scheme,origin?.database].every(nonempty) && Number.isInteger(port) && port >= 1 && port <= 65535;
}

export async function inspectProductionConnectors({ token, fetchImpl = fetch }) {
  const api = createReadOnlyClient(token, fetchImpl, true);
  const ids = new Set();
  let inventoryComplete = false;
  let total, totalPages;
  for (let page = 1; page <= 10; page++) {
    const payload = await api.get(ACCOUNT + '/hyperdrive/configs?per_page=100&page=' + page);
    if (!Array.isArray(payload.result)) fail('connector_inventory_invalid');
    for (const item of payload.result) {
      if (!/^[a-f0-9]{32}$/.test(item?.id ?? '') || ids.has(item.id)) fail('connector_inventory_ambiguous');
      ids.add(item.id);
    }
    const info = payload.result_info;
    if (!info || !Number.isInteger(info.total_count)) break;
    if (info.page !== page || info.total_count < 0 || (total !== undefined && info.total_count !== total)
      || info.count !== undefined && info.count !== payload.result.length) fail('connector_inventory_pagination_changed');
    total = info.total_count;
    if (info.total_pages !== undefined) {
      if (!Number.isInteger(info.total_pages) || info.total_pages < 0 ||
          (totalPages !== undefined && info.total_pages !== totalPages) ||
          (ids.size === total ? info.total_pages !== page && !(total === 0 && info.total_pages === 0) : info.total_pages <= page)) {
        fail('connector_inventory_pagination_changed');
      }
      totalPages = info.total_pages;
    } else if (totalPages !== undefined) fail('connector_inventory_pagination_changed');
    if (ids.size === total) { inventoryComplete = true; break; }
    if (ids.size > total || !payload.result.length) fail('connector_inventory_count_mismatch');
  }
  const matches = [];
  let unclassifiedConnectorCount = 0;
  for (const id of ids) {
    const config = (await api.get(ACCOUNT + '/hyperdrive/configs/' + id)).result;
    if (config?.id !== id) fail('connector_detail_id_changed');
    if (!hasConnectorIdentity(config.origin)) {
      unclassifiedConnectorCount++;
      inventoryComplete = false;
    }
    const evidence = hyperdriveEvidence(config);
    if (!(evidence.originMatches || evidence.branchMatches || id === TARGET.hyperdrive)) continue;
    matches.push({ id, reservedForIsolation:id === TARGET.hyperdrive, exactOrigin:evidence.originMatches,
      exactBranch:evidence.branchMatches, role:evidence.scopedRole, cacheOff:evidence.cacheDisabled,
      verifyFullWithCa:evidence.verifyFullAndCaConfigured });
  }
  const monthlySettings = [], monthlySettingsErrors = [];
  for (const worker of ['lythaus-public-api-development','lythaus-jobs-development']) {
    try {
      monthlySettings.push(await readServingMonthlySettings(api, worker));
    } catch (error) {
      const code = connectorErrorCode(error);
      monthlySettingsErrors.push({worker, code});
      if (code.endsWith('_http_401') || code.endsWith('_http_429')) break;
    }
  }
  const status = inventoryComplete && !monthlySettingsErrors.length ? 'READ_ONLY_DISCOVERY' : 'READ_ONLY_DISCOVERY_INCOMPLETE';
  return {status, inventoryComplete, matches, monthlySettings,
    ...(unclassifiedConnectorCount ? {unclassifiedConnectorCount} : {}),
    ...(monthlySettingsErrors.length ? {monthlySettingsErrors} : {}), mutationCount:0};
}

async function readServingMonthlySettings(api, worker) {
  const base = ACCOUNT + '/workers/scripts/' + worker;
  const deployments = (await api.get(base + '/deployments')).result;
  const rows = Array.isArray(deployments) ? deployments : deployments?.deployments;
  if (!Array.isArray(rows) || rows.length < 1 || rows.some(row => !Number.isFinite(Date.parse(row.created_on)))) fail('connector_deployments_invalid');
  const ordered = [...rows].sort((a,b) => Date.parse(b.created_on) - Date.parse(a.created_on));
  if (ordered.length > 1 && Date.parse(ordered[0].created_on) === Date.parse(ordered[1].created_on)) fail('connector_deployments_ambiguous');
  const versions = ordered[0].versions;
  if (!Array.isArray(versions) || versions.length !== 1 || versions[0].percentage !== 100
    || !UUID.test(versions[0].version_id)) fail('connector_serving_version_ambiguous');
  const id = versions[0].version_id;
  const detail = (await api.get(base + '/versions/' + id)).result;
  if (detail?.id !== id || !Array.isArray(detail.resources?.bindings) ||
      detail.resources.bindings.some(b => typeof b?.name !== 'string')) fail('connector_version_bindings_missing');
  const selectors = detail.resources.bindings.filter(binding => /^MONTHLY_REPUTATION_.*RULES$/.test(binding.name));
  return {worker, versionId:id, monthlyRuleBindingCount:selectors.length};
}

function connectorErrorCode(error) {
  const code = error?.message;
  return /^(?:connector_[a-z_]+|isolation_(?:provider_[a-z0-9_]+|read_scope_blocked))$/.test(code)
    ? code : 'connector_discovery_failed';
}

// The two inventories have separate Cloudflare permissions. Retain completed
// routing observations when a connector read is denied. An account-level
// authentication failure or rate limit stops further reads on this credential.
export async function discoverProductionMetadata({token, fetchImpl = fetch}) {
  const hostRouting = await inspectControlRouting({token, fetchImpl});
  const stop = hostRouting.incomplete.find(row => row.status === 401 || row.status === 429);
  let connectors;
  if (stop) {
    connectors = {inventoryComplete:false, code:'connector_reads_skipped_after_http_' + stop.status};
  } else {
    try {
      connectors = await inspectProductionConnectors({token, fetchImpl});
    } catch (error) {
      connectors = {inventoryComplete:false, code:connectorErrorCode(error)};
    }
  }
  const complete = connectors.inventoryComplete && !connectors.monthlySettingsErrors && hostRouting.incomplete.length === 0;
  return {...connectors, hostRouting, status:complete ? 'READ_ONLY_DISCOVERY' : 'READ_ONLY_DISCOVERY_INCOMPLETE', mutationCount:0};
}

export async function inspectIsolation({ token, expectedOwner, expectedVersionId = '', fetchImpl = fetch }) {
  const api = createReadOnlyClient(token, fetchImpl);
  const config = await api.get(`${ACCOUNT}/hyperdrive/configs/${TARGET.hyperdrive}`,true);
  const apps = await api.list(`${ACCOUNT}/access/apps`);
  const matching = apps.filter(a => domains(a).length === 1 && domains(a)[0] === TARGET.hostname && a.type === 'self_hosted');
  const policies = matching.length === 1 ? await api.list(`${ACCOUNT}/access/apps/${encodeURIComponent(matching[0].id)}/policies`) : [];
  const organization = (await api.get(`${ACCOUNT}/access/organizations`)).result;
  const scripts = await api.list(`${ACCOUNT}/workers/scripts`);
  const names = scripts.map(s => s.id ?? s.name);
  if (names.some(n => typeof n !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(n))) fail('isolation_worker_inventory_invalid');
  if (names.length > 30) fail('isolation_worker_inventory_over_budget');
  const snapshots = [];
  let externalConsumers = 0;
  let externalBindingsComplete = true;
  for (const name of [...new Set([...names,TARGET.worker])].sort()) {
    const settings = await api.get(`${ACCOUNT}/workers/scripts/${name}/settings`, name === TARGET.worker);
    if (!settings) { snapshots.push({ name, exists:false }); continue; }
    const lythaus = name.startsWith('lythaus-');
    const deployment = (await api.get(`${ACCOUNT}/workers/scripts/${name}/deployments`)).result;
    const subdomain = lythaus ? (await api.get(`${ACCOUNT}/workers/scripts/${name}/subdomain`)).result : null;
    const latest = (Array.isArray(deployment) ? deployment : deployment?.deployments)?.[0];
    const serving = [];
    for (const v of latest?.versions ?? []) {
      if (!(v.percentage > 0)) continue;
      if (!UUID.test(v.version_id ?? '')) fail('isolation_serving_version_invalid');
      const metadata = (await api.get(`${ACCOUNT}/workers/scripts/${name}/versions/${v.version_id}`)).result;
      serving.push({ id:v.version_id, percentage:v.percentage,
        bindingsAvailable:Array.isArray(metadata?.resources?.bindings),
        bindings:databaseBindings(metadata?.resources),
        ...(name === TARGET.worker ? { sourceTag:metadata?.annotations?.['workers/tag'] ?? metadata?.metadata?.annotations?.['workers/tag'] ?? null } : {}) });
    }
    if (!lythaus) {
      if (databaseBindings(settings.result).some(b => b.id === TARGET.hyperdrive)
        || serving.some(v => v.bindings.some(b => b.id === TARGET.hyperdrive))) externalConsumers++;
      if (!serving.length || serving.some(v => !v.bindingsAvailable)) externalBindingsComplete = false;
      continue;
    }
    snapshots.push({ name, exists:true, bindings:databaseBindings(settings.result),
      versions:serving,
      workersDevEnabled:subdomain?.enabled, previewUrlsEnabled:subdomain?.previews_enabled,
      ...(name === TARGET.worker ? { settings:settings.result,
        undeployed:Array.isArray(deployment) ? deployment.length === 0 : Array.isArray(deployment?.deployments) && deployment.deployments.length === 0 } : {}) });
  }
  const test = snapshots.find(s => s.name === TARGET.worker);
  const active = test.versions?.filter(v => v.percentage > 0) ?? [];
  const id = active.length === 1 && active[0].percentage === 100 && UUID.test(active[0].id ?? '') ? active[0].id : null;
  const tag = id ? active[0].sourceTag : null;
  const vars = Object.fromEntries((test.settings?.bindings ?? []).filter(b => b.type === 'plain_text').map(b => [b.name,b.text]));
  const issuer = typeof organization?.auth_domain === 'string' ? `https://${organization.auth_domain}` : null;
  const aud = matching.length === 1 ? matching[0].aud : null;
  const accessVarsMatch = Boolean(issuer && aud && vars.ACCESS_TEAM_DOMAIN === organization.auth_domain
    && vars.ACCESS_JWKS_URL === `${issuer}/cdn-cgi/access/certs` && vars.ACCESS_AUDIENCES === aud
    && vars.NEW_CORE_ACCESS_ISSUER === issuer && vars.NEW_CORE_ACCESS_AUDIENCE_SHA256 === hash(aud));
  const zone = (await api.get(ZONE)).result;
  if (zone?.name !== 'lythaus.co' || zone?.account?.id !== TARGET.account) fail('isolation_zone_mismatch');
  const routes = (await api.get(`${ZONE}/workers/routes`)).result;
  const dns = (await api.get(`${ZONE}/dns_records?name=${TARGET.hostname}&per_page=100&page=1`)).result;
  if (!Array.isArray(routes) || !Array.isArray(dns)) fail('isolation_routes_or_dns_invalid');
  const testRoutes = routes.filter(r => r.pattern === `${TARGET.hostname}/*`);
  const access = accessEvidence(apps,policies,expectedOwner), hyperdrive = hyperdriveEvidence(config?.result);
  const expectedBindings = JSON.stringify([{name:'DB_ADMIN_FRESH',id:TARGET.hyperdrive}]);
  const exactBindings = JSON.stringify(test.bindings) === expectedBindings && active.length === 1
    && active[0].bindingsAvailable && JSON.stringify(active[0].bindings) === expectedBindings;
  const verifiedStandby = s => s.name === TARGET.worker && s.undeployed && !s.versions.length &&
    s.workersDevEnabled === false && s.previewUrlsEnabled === false && Array.isArray(s.settings?.bindings) &&
    (!s.bindings.length || JSON.stringify(s.bindings) === expectedBindings);
  const servingBindingsComplete = externalBindingsComplete && snapshots.filter(s => s.exists).every(s => verifiedStandby(s) ||
    s.versions.length > 0 && s.versions.every(v => v.bindingsAvailable));
  const consumers = snapshots.filter(s => s.exists && !verifiedStandby(s) && (s.bindings.some(b => b.id === TARGET.hyperdrive)
    || s.versions.some(v => v.bindings.some(b => b.id === TARGET.hyperdrive)))).map(s => s.name);
  const worker = { exists:test.exists, name:TARGET.worker, servingVersionId:id,
    servingSourceTag:/^[a-f0-9]{40}$/.test(tag ?? '') ? tag : null, sourceTagMatchesCandidate:tag === TARGET.candidate,
    expectedVersionProvided:UUID.test(expectedVersionId), exactVersionPinMatches:UUID.test(expectedVersionId) ? id === expectedVersionId : null,
    soleDatabaseBindingMatches:exactBindings, accessVariablesMatch:accessVarsMatch,
    hmacSecretBindingPresent:(test.settings?.bindings ?? []).some(b => b.type === 'secret_text' && b.name === 'ACCESS_SUBJECT_HMAC_KEY'),
    versionMetadataBindingPresent:(test.settings?.bindings ?? []).some(b => b.type === 'version_metadata' && b.name === 'WORKER_VERSION'),
    workersDevDisabled:test.workersDevEnabled === false, previewUrlsDisabled:test.previewUrlsEnabled === false,
    hostnameAndOriginVarsMatch:vars.EXPECTED_HOSTNAMES === TARGET.hostname && vars.CORS_ALLOWED_ORIGINS === `https://${TARGET.hostname}` };
  const checks = { accessOwner:access.intendedOwnerVerified === true, accessConfiguration:accessVarsMatch,
    workerVersion:worker.exactVersionPinMatches === true && worker.sourceTagMatchesCandidate,
    secretPresence:worker.hmacSecretBindingPresent && worker.versionMetadataBindingPresent,
    binding:exactBindings, origin:hyperdrive.originMatches && hyperdrive.branchMatches && hyperdrive.logicalDatabaseMatches,
    scopedLogin:hyperdrive.scopedAdminLogin, cacheOff:hyperdrive.cacheDisabled, tlsConfigured:hyperdrive.verifyFullAndCaConfigured,
    noPublicFallback:worker.workersDevDisabled && worker.previewUrlsDisabled && worker.hostnameAndOriginVarsMatch,
    exactRoute:testRoutes.length === 1 && testRoutes[0].script === TARGET.worker,
    dns:dns.some(r => r.name === TARGET.hostname && r.proxied === true),
    servingBindingsComplete, exclusiveHyperdrive:servingBindingsComplete && externalConsumers === 0 && consumers.every(name => name === TARGET.worker) };
  const production = snapshots.filter(s => s.name !== TARGET.worker).map(({settings:_settings,...s}) => s);
  const productionRoutes = routes.filter(r => r.pattern !== `${TARGET.hostname}/*`)
    .map(r => ({ id:r.id, pattern:r.pattern, script:r.script })).sort((a,b) => a.pattern.localeCompare(b.pattern));
  return { status:'READ_ONLY_ISOLATION_REVIEW_COMPLETE', readiness:Object.values(checks).every(Boolean) ? 'PINNED_METADATA_CHECKS_PASS' : 'BLOCKED',
    target:TARGET, access, worker, hyperdrive, checks, blockedChecks:Object.keys(checks).filter(k => !checks[k]),
    hyperdriveConsumers:consumers, nonLythausHyperdriveConsumerCount:externalConsumers,
    productionSnapshot:{ workers:production, routes:productionRoutes,
      sha256:hash(JSON.stringify({workers:production,routes:productionRoutes})) },
    mutationCount:0, sqlExecuted:false, bootstrapCalled:false, readCount:api.reads.length,
    caveat:'Metadata tags are source claims and TLS fields show configuration only; artifact provenance, origin TLS/session validation, separate deployment approval and fresh browser acceptance remain required.' };
}
export function isolationReviewPins(env, readFile = readFileSync) {
  const modes = [env.CONNECTOR_DISCOVERY_ONLY,env.PROMOTION_SOURCE_ONLY,env.MACHINE_ACCESS_ONLY];
  if (modes.filter(mode => mode === 'true').length > 1) fail('isolation_modes_conflict');
  if (env.PROMOTION_SOURCE_ONLY !== 'true') {
    if (env.EXPECTED_WORKER_SOURCE_SHA && env.EXPECTED_WORKER_SOURCE_SHA !== TARGET.candidate) fail('isolation_candidate_changed');
    return {sourceSha:TARGET.candidate};
  }
  const file = new URL('../../infrastructure/cloudflare/production-database-transition.json',import.meta.url);
  const {repairSourceSha,servingVersionId,repairIntent,activationIntent,servingDeploymentId} = JSON.parse(readFile(file,'utf8')).destination.isolatedAdminVersions;
  if (!/^[a-f0-9]{40}$/.test(repairSourceSha) || ![servingVersionId,repairIntent,activationIntent,servingDeploymentId].every(id => UUID.test(id))) {
    fail('isolation_receipt_invalid');
  }
  if (env.EXPECTED_WORKER_SOURCE_SHA && env.EXPECTED_WORKER_SOURCE_SHA !== repairSourceSha) fail('isolation_candidate_changed');
  if (env.EXPECTED_WORKER_VERSION_ID && env.EXPECTED_WORKER_VERSION_ID !== servingVersionId) fail('isolated_promotion_version_mismatch');
  return {sourceSha:repairSourceSha,versionId:servingVersionId};
}

export async function verifyIsolationReviewGate(env, requireApproval) {
  const pins = isolationReviewPins(env);
  const result = await verifyExistingGate({env,requireApproval});
  let main,environment; try {
    main = JSON.parse(execFileSync('gh',['api','--method','GET',`repos/${REPOSITORY}/branches/main`],{encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:20000}));
    environment = JSON.parse(execFileSync('gh',['api','--method','GET',`repos/${REPOSITORY}/environments/production`],{encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:20000}));
  }
  catch { fail('isolation_main_metadata_unavailable'); }
  if (!main.protected || main.commit?.sha !== env.GITHUB_SHA) fail('isolation_main_changed');
  if (environment.id !== 18972418184) fail('isolation_environment_changed');
  return {...result,...pins};
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const action = process.argv[2];
    const selected = process.env.CONNECTOR_DISCOVERY_ONLY === 'true' ? '--discover-connectors'
      : process.env.MACHINE_ACCESS_ONLY === 'true' ? '--inspect-machine-access' : '--inspect';
    if (process.argv.length !== 3 || (action !== '--gate' && (process.env.PROMOTION_SOURCE_ONLY === 'true' || action !== selected))) fail('isolation_mode_blocked');
    const review = await verifyIsolationReviewGate(process.env, action !== '--gate');
    const result = action === '--gate' ? { status:'ISOLATION_OWNER_GATE_VERIFIED',providerSecretsAccessed:false,
      sourceSha:review.sourceSha,...(review.versionId ? {versionId:review.versionId} : {}) }
      : action === '--discover-connectors' ? await discoverProductionMetadata({token:process.env.CLOUDFLARE_API_TOKEN})
      : action === '--inspect-machine-access' ? await inspectMachineAccess({token:process.env.CLOUDFLARE_API_TOKEN,
        expectedClientId:process.env.CF_ACCESS_CLIENT_ID})
      : await inspectIsolation({token:process.env.CLOUDFLARE_API_TOKEN,expectedOwner:process.env.LYTHAUS_NEW_CORE_OWNER_EMAIL,
        expectedVersionId:process.env.EXPECTED_WORKER_VERSION_ID});
    console.log(JSON.stringify(result));
    if (result.status === 'READ_ONLY_DISCOVERY_INCOMPLETE') process.exitCode = 1;
  } catch(error) { console.error(JSON.stringify({status:'READ_ONLY_ISOLATION_REVIEW_BLOCKED',code:/^[a-z0-9_]+$/.test(error?.message ?? '') ? error.message : 'isolation_review_failed'})); process.exitCode=1; }
}
