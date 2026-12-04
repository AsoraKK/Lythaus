import { createHash } from 'node:crypto';
import { TARGET } from './lythaus-new-core-isolation-review.mjs';

export const name = 'lythaus-new-core-production-admin';
export const login = 'pscale_api_llz7lfnin3rf';
export const caId = 'a8f4efa8-595d-4a9b-ac9d-2e05f3c60d96';
const isolatedLogin = 'pscale_api_1rggg2c6gwtc';
export const expectedOrigin = {scheme:'postgres', host:'aws-eu-central-1-2.pg.psdb.cloud', port:5432, database:'postgres'};
const accountUrl = 'https://api.cloudflare.com/client/v4/accounts/' + TARGET.account;
const serving = {
  'lythaus-admin-api-development':['14f1b832-5f0e-45a3-a031-7fe775d53109','6bfbb0eab42642e8ad294dbf59294ed3'],
  'lythaus-auth-acceptance-coordinator-development':['53692f33-6de6-45cc-8b72-08e14c6998a6','6bfbb0eab42642e8ad294dbf59294ed3'],
  'lythaus-admin-api-new-core-test':['260d15e3-dd61-47db-bbf4-5dd3839141a5',TARGET.hyperdrive],
};
export class CheckFailure extends Error {}
export function check(value, code) { if (!value) throw new CheckFailure(code); }
const validId = value => /^[a-f0-9]{32}$/.test(value);
const digest = value => createHash('sha256').update(JSON.stringify(value,(_key,item) =>
  item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map(key => [key,item[key]])) : item)).digest('hex');
const sorted = rows => rows.sort((a,b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));

export function cloudflare(token, fetchImpl = fetch) {
  check(typeof token === 'string' && token.length > 0, 'missing_writer');
  const headers = {authorization:'Bearer ' + token, accept:'application/json'};
  async function request(path, init) {
    const response = await fetchImpl(accountUrl + path, {redirect:'error', cache:'no-store',
      signal:AbortSignal.timeout(20000), headers, ...init});
    const data = await response.json();
    if (path === '/workers/dispatch/namespaces' && response.status === 403 && data.errors?.length === 1
      && data.errors[0].code === 10121 && data.errors[0].message?.includes('do not have access to dispatch namespaces')) {
      return {result:[], disabled:true};
    }
    check(response.ok && !response.redirected && data.success === true, 'cloudflare_request_failed_' + response.status);
    return data;
  }
  let attempted = false;
  return {
    get:path => request(path,{method:'GET'}),
    create(password) {
      check(!attempted && typeof password === 'string' && password.length > 0, 'create_not_permitted');
      attempted = true;
      return request('/hyperdrive/configs',{method:'POST',headers:{...headers,'content-type':'application/json'},
        body:JSON.stringify({name, origin:{...expectedOrigin,user:login + '.' + TARGET.branch,password},
          mtls:{sslmode:'verify-full',ca_certificate_id:caId}, caching:{disabled:true}, origin_connection_limit:5})});
    },
  };
}

async function list(api, path, perPage) {
  const rows = [];
  let total;
  for (let page = 1; ; page++) {
    const {result,result_info:info} = await api.get(path+'?per_page='+perPage+'&page='+page);
    check(Array.isArray(result) && info?.page === page && Number.isSafeInteger(info.total_count)
      && info.total_count >= 0 && (total === undefined || info.total_count === total)
      && info.count === result.length, 'incomplete_inventory');
    total = info.total_count;
    rows.push(...result);
    if (rows.length === total) break;
    check(result.length > 0 && rows.length < total, 'inventory_page_changed');
  }
  check(rows.every(row => typeof row.id === 'string' && row.id.length > 0)
    && new Set(rows.map(row => row.id)).size === total,'duplicate_inventory_id');
  return rows;
}

function sameOrigin(row) {
  return Object.entries(expectedOrigin).every(([key,value]) => row.origin?.[key] === value);
}
function exactConfig(row,role,limit) {
  return sameOrigin(row) && row.origin.user === role+'.'+TARGET.branch
    && row.caching?.disabled === true && row.mtls?.sslmode === 'verify-full'
    && row.mtls.ca_certificate_id === caId && !row.mtls.mtls_certificate_id && row.origin_connection_limit === limit;
}
export function verifyInventory(rows, createdId) {
  const ids = rows.map(row => row.id);
  check(ids.every(validId) && new Set(ids).size === ids.length, 'ambiguous_connectors');
  const isolated = rows.find(row => row.id === TARGET.hyperdrive);
  check(isolated && exactConfig(isolated,isolatedLogin,10),'isolated_commitment_changed');
  if (createdId) check(validId(createdId) && ids.includes(createdId),'missing_created_connector');
  for (const row of rows) {
    check(typeof row.name === 'string' && typeof row.origin?.user === 'string' && row.origin.user.length > 0
      && typeof row.origin.host === 'string' && row.origin.host.length > 0,'unclassified_connector');
    if (createdId && row.id === createdId) {
      check(row.name === name && exactConfig(row,login,5),'created_configuration_mismatch');
    } else {
      check(row.name.toLowerCase() !== name && row.origin.user.split('.')[0] !== login,'existing_name_or_login');
      check(row.id === TARGET.hyperdrive || !(row.origin.user.endsWith('.'+TARGET.branch)
        || row.integration_database_name === 'lythaus-new-core'
        || (sameOrigin(row) && !row.origin.user.includes('.'))),'unbudgeted_connector');
    }
  }
  return ids.sort();
}
export const connectorInventory = api => list(api,'/hyperdrive/configs',100);
export function verifyReadback(detail, listed, before) {
  const id = detail?.id;
  check(validId(id) && detail.name === name && exactConfig(detail,login,5),'connector_readback_mismatch');
  const ids = verifyInventory(listed,id).filter(item => item !== id);
  check(!before.includes(id) && JSON.stringify(ids) === JSON.stringify(before),'connector_inventory_drift');
}

async function workerSnapshot(api, worker, forbidden) {
  const script = '/workers/scripts/'+encodeURIComponent(worker.name);
  const [deployments,versions,previews] = await Promise.all([
    api.get(script+'/deployments'), api.get(script+'/versions?deployable=true'),
    list(api,'/workers/workers/'+encodeURIComponent(worker.id)+'/previews',100),
  ]);
  const versionsList = versions.result?.items;
  check(Array.isArray(versionsList) && versionsList.length === versions.result_info?.total_count
    && versionsList.every(v => typeof v.id === 'string') && new Set(versionsList.map(v => v.id)).size === versionsList.length,
  'worker_versions_incomplete');
  const latest = deployments.result?.deployments?.[0];
  check(latest?.id && Array.isArray(latest.versions) && latest.versions.length > 0,'worker_deployment_unknown');
  const pin = serving[worker.name];
  if (pin) check(latest.versions.length === 1 && latest.versions[0].version_id === pin[0]
    && latest.versions[0].percentage === 100,'serving_version_changed');
  for (const release of latest.versions) {
    const {result} = await api.get(script+'/versions/'+encodeURIComponent(release.version_id));
    check(result?.id === release.version_id && Array.isArray(result.resources?.bindings),'serving_bindings_unknown');
    const bindings = result.resources.bindings.filter(b => b.type === 'hyperdrive');
    if (forbidden) check(bindings.every(b => b.id !== forbidden),'worker_attachment_found');
    if (pin) check(bindings.some(b => b.id === pin[1] && b.name === 'DB_ADMIN_FRESH'),'serving_binding_changed');
  }
  return [worker.name,worker.id,latest.id,sorted(latest.versions),versionsList.map(v => v.id).sort(),
    sorted(previews.map(p => [p.id,digest(p)]))];
}

async function pagesSnapshot(api, project, forbidden) {
  const configs = project.deployment_configs;
  check(configs?.production && configs.preview,'pages_settings_unknown');
  if (forbidden) check(!JSON.stringify(configs).includes(forbidden),'pages_attachment_found');
  // Deployment IDs are immutable. Compare the newest-first head and total across creation,
  // alongside both mutable configurations, to detect a deployment during the operation.
  const {result,result_info:info} = await api.get('/pages/projects/'+encodeURIComponent(project.name)+'/deployments?per_page=5&page=1');
  check(Array.isArray(result) && info?.page === 1 && Number.isSafeInteger(info.total_count) && info.total_count >= 0
    && result.length === Math.min(5,info.total_count) && result.every(row => row.id && row.project_id === project.id),
  'pages_deployments_unknown');
  if (forbidden) check(!JSON.stringify(result).includes(forbidden),'pages_deployment_attachment_found');
  return [project.id,project.name,digest(configs),project.canonical_deployment?.id,project.latest_deployment?.id,
    info.total_count,result.map(row => row.id)];
}

export async function attachments(api, forbidden) {
  const [workers,projects,dispatch] = await Promise.all([
    list(api,'/workers/workers',100),list(api,'/pages/projects',10),api.get('/workers/dispatch/namespaces'),
  ]);
  check(dispatch.disabled === true || (dispatch.result_info?.total_count === 0
    && Array.isArray(dispatch.result) && dispatch.result.length === 0),'dispatch_inventory_changed');
  check(Object.keys(serving).every(name => workers.some(w => w.name === name)),'missing_pinned_worker');
  const scripts = [];
  for (const worker of workers) scripts.push(await workerSnapshot(api,worker,forbidden));
  const pages = await Promise.all(projects.map(project => pagesSnapshot(api,project,forbidden)));
  return {hash:digest([sorted(scripts),sorted(pages)]),workers:scripts.length,pages:pages.length,
    deployableVersions:scripts.reduce((sum,w) => sum + w[4].length,0)};
}
