import { TARGET } from './lythaus-new-core-isolation-review.mjs';
import { credentialCheck as check } from './isolated-credential-gate.mjs';
import { planetScaleServiceTokenAuthorizationHeader } from '../planetscale/service-token-auth.mjs';
import { managedAdminPin, managedAdminUsername } from './isolated-managed-admin-role.mjs';

const dbUrl = 'https://api.planetscale.com/v1/organizations/lythaus/databases/lythaus-new-core';
const branchUrl = dbUrl + '/branches/main';
const cf = 'https://api.cloudflare.com/client/v4';
async function readJson(response, url) {
  check(response.ok && !response.redirected && (!response.url || response.url === url), 'provider_read_failed');
  const chunks = []; let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    check(size <= 256 * 1024, 'provider_response_oversized');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
const opts = headers => ({redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15000),headers});

export async function readManagedRole({token,roleId,fetchImpl=fetch}) {
  check(roleId === undefined || /^[a-z0-9]{12}$/.test(roleId), 'provider_role_id_invalid');
  const headers = {authorization:planetScaleServiceTokenAuthorizationHeader(token),accept:'application/json'};
  const get = async url => readJson(await fetchImpl(url,{method:'GET',...opts(headers)}), url);
  const [db,branch] = await Promise.all([get(dbUrl),get(branchUrl)]);
  check(db.id === '87dbkhprjh30' && db.name === 'lythaus-new-core' && db.kind === 'postgresql' &&
    branch.id === TARGET.branch && branch.name === 'main' && branch.kind === 'postgresql' && branch.deleted_at === null,
  'provider_target_changed');
  if (roleId) return managedAdminPin(await get(branchUrl + '/roles/' + roleId), roleId);
  const page = await get(branchUrl + '/roles?page=1&per_page=100');
  check(Array.isArray(page.data) && page.data.length <= 100 && page.current_page === 1 && page.total_count === page.data.length && page.next_page === null &&
    page.data.every(row => typeof row.name === 'string' && row.name !== 'lythaus-isolated-admin'), 'existing_managed_role_or_incomplete_inventory');
}

export async function checkTokenPermission(token, fetchImpl=fetch, expectedWriter) {
  const headers = {authorization:'Bearer ' + token,accept:'application/json'};
  const get = async path => {
    const url = cf + path;
    const res = await fetchImpl(url,{method:'GET',...opts(headers)});
    if ([401,403,404].includes(res.status)) { await res.body?.cancel(); return null; }
    const data = await readJson(res,url);
    check(data.success === true,'token_metadata_unavailable');
    return data.result;
  };
  for (const path of ['/accounts/' + TARGET.account + '/tokens','/user/tokens']) {
    const verified = await get(path + '/verify');
    if (!verified) continue;
    const active = row => row.status === 'active' && (row.not_before == null || Date.parse(row.not_before) <= Date.now()) &&
      (row.expires_on == null || Date.parse(row.expires_on) > Date.now());
    check(active(verified) && /^[a-f0-9]{32}$/.test(verified.id),'token_inactive');
    if (expectedWriter) check(verified.id === expectedWriter.id, 'token_identity_changed');
    const details = await get(path + '/' + verified.id);
    if (!details) return 'owner_attested';
    check(details.id === verified.id && active(details) && Array.isArray(details.policies), 'token_metadata_unverified');
    const resources = ['com.cloudflare.api.account.' + TARGET.account,'com.cloudflare.api.account.*','*'];
    for (const policy of details.policies.filter(row => row.effect !== 'allow')) {
      const keys = Object.keys(policy.resources ?? {});
      const unrelated = keys.length > 0 && keys.every(key => /^com\.cloudflare\.api\.account\.[a-f0-9]{32}$/.test(key)
        && key !== resources[0]);
      const groups = policy.permission_groups;
      const otherPermissions = Array.isArray(groups) && groups.length > 0 && groups.every(group =>
        typeof group.name === 'string' && group.name.length > 0 && !['Hyperdrive Edit','Hyperdrive Write','*'].includes(group.name));
      check(policy.effect === 'deny' && (unrelated || otherPermissions),'token_policy_denies_or_ambiguous');
    }
    const allows = details.policies.filter(p => p.effect === 'allow' && p.permission_groups?.some(g =>
      ['Hyperdrive Write','Hyperdrive Edit'].includes(g.name) && (!expectedWriter || g.id === expectedWriter.permission))
      && resources.some(key => p.resources?.[key] === '*'));
    // An explicit complete policy inventory with no Hyperdrive permission contradicts approval.
    if (details.policies.every(p => Array.isArray(p.permission_groups) && p.permission_groups.every(g => typeof g.name === 'string')))
      check(allows.length > 0, 'token_hyperdrive_write_missing');
    if (allows.length && !(details.condition && Object.keys(details.condition).length)) return 'token_metadata';
    return 'owner_attested';
  }
  return 'owner_attested';
}

export function isolatedConnectorWriter({token,managedAdmin,fetchImpl=fetch}) {
  const username = managedAdminUsername(managedAdmin) + '.' + TARGET.branch;
  const url = cf + '/accounts/' + TARGET.account + '/hyperdrive/configs/' + TARGET.hyperdrive;
  const headers = {authorization:'Bearer ' + token,accept:'application/json','content-type':'application/json'};
  let phase = 'initial';
  async function send(endpoint,init) {
    const response = await fetchImpl(endpoint,{...opts(headers),...init});
    const payload = await readJson(response,endpoint);
    check(payload.success === true && payload.result?.id === TARGET.hyperdrive,'connector_acknowledgement_unverified');
    return payload.result;
  }
  return {
    async patch(password) {
      check(phase === 'initial' && typeof password === 'string' && password.length > 0,'switch_write_order');
      phase = 'patch_attempted';
      const result = await send(url,{method:'PATCH',body:JSON.stringify({origin:{user:username,password}})});
      phase = 'patched'; return result;
    },
    async restart() {
      check(phase === 'patched','switch_write_order'); phase = 'restart_attempted';
      return send(url + '/restart',{method:'POST'});
    },
  };
}
