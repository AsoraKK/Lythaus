import { TARGET } from './lythaus-new-core-isolation-review.mjs';
import { coordinatorServicePin } from './new-core-service-session-coordinator.mjs';
import { caId, check, CheckFailure, cloudflare, connectorInventory, expectedOrigin } from './new-core-admin-hyperdrive-inventory.mjs';

const roles = Object.freeze({runtime:'ewk14m4mlqyx',jobs:'hmrt4jathnoj',privacy:'vh7k6gc2ep8n'});
const validId = id => typeof id === 'string' && /^[a-f0-9]{32}$/.test(id);

export function servicePin(role) {
  if (role==='coordinator') {
    const pin=coordinatorServicePin();
    return {name:'lythaus-new-core-production-auth-acceptance',user:'pscale_api_'+pin.roleId+'.'+TARGET.branch};
  }
  check(Object.hasOwn(roles,role),'unknown_service_role');
  return {name:'lythaus-new-core-production-'+role, user:'pscale_api_'+roles[role]+'.'+TARGET.branch};
}

export function exactServiceConfig(row, role) {
  const pin = servicePin(role);
  return validId(row?.id) && row.name === pin.name && row.origin?.user === pin.user
    && Object.entries(expectedOrigin).every(([key,value]) => row.origin?.[key] === value)
    && row.caching?.disabled === true && row.mtls?.sslmode === 'verify-full'
    && row.mtls.ca_certificate_id === caId && !row.mtls.mtls_certificate_id && row.origin_connection_limit === 5;
}

export function serviceCloudflare(token, role, fetchImpl = fetch) {
  const pin = servicePin(role);
  const reader = cloudflare(token,fetchImpl);
  let attempted = false;
  return {get:reader.get, async create(requestedRole,password) {
    check(!attempted && requestedRole === role && typeof password === 'string' && password.length > 0,
      'service_create_not_permitted');
    attempted = true;
    const response = await fetchImpl('https://api.cloudflare.com/client/v4/accounts/'+TARGET.account+'/hyperdrive/configs', {
      method:'POST',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(20000),
      headers:{authorization:'Bearer '+token,accept:'application/json','content-type':'application/json'},
      body:JSON.stringify({name:pin.name,origin:{...expectedOrigin,user:pin.user,password},
        mtls:{sslmode:'verify-full',ca_certificate_id:caId},caching:{disabled:true},origin_connection_limit:5}),
    });
    const data = await response.json();
    check(response.ok && !response.redirected && data.success === true,'service_create_request_failed');
    return data;
  }};
}

// The protected caller must first establish complete classified inventories, approval,
// credential authority, exclusivity and a fresh attachment baseline. Never expose this
// kernel as a standalone command or accept a preflight assertion from workflow inputs.
export async function createServiceOnce({role,api,password,before,baseline,recheck,scan,report,onAttempt,stage}) {
  const pin = servicePin(role);
  check(typeof password === 'string' && password.length > 0 && Array.isArray(before)
    && before.every(validId) && new Set(before).size === before.length
    && typeof baseline?.hash === 'string' && typeof recheck === 'function'
    && typeof scan === 'function' && typeof report === 'function','invalid_creation_context');
  const sortedBefore = [...before].sort();
  const verify = (id,detail,rows) => {
    check(exactServiceConfig(detail,role) && detail.id === id && !before.includes(id),'service_readback_mismatch');
    check(rows.filter(row => row.id === id).length === 1 && exactServiceConfig(rows.find(row => row.id === id),role)
      && JSON.stringify(rows.filter(row => row.id !== id).map(row => row.id).sort()) === JSON.stringify(sortedBefore),
    'service_inventory_changed');
    check(rows.filter(row => row.name?.toLowerCase() === pin.name || row.origin?.user?.split('.')[0] === pin.user.split('.')[0]).length === 1,
      'service_duplicate_name_or_login');
  };
  await recheck();
  onAttempt?.();
  let id;
  try {
    id = (await api.create(role,password)).result?.id;
    check(validId(id),'invalid_acknowledgement');
  } catch {
    stage?.('unconfirmed_create_do_not_retry');
    const rows = await connectorInventory(api);
    const candidates = rows.filter(row => !before.includes(row.id)
      && (row.name?.toLowerCase() === pin.name || row.origin?.user?.split('.')[0] === pin.user.split('.')[0]));
    for (const candidate of candidates) {
      check(validId(candidate.id),'ambiguous_candidate_id');
      const detail = (await api.get('/hyperdrive/configs/'+candidate.id)).result;
      verify(candidate.id,detail,rows);
      report('Unacknowledged matching candidate observed by GET: '+candidate.id+'. Reconcile provider audit before retry.');
    }
    throw new CheckFailure('create_outcome_unconfirmed_do_not_retry');
  }
  stage?.('post_create_readback');
  const readback = async () => {
    const [detail,rows] = await Promise.all([api.get('/hyperdrive/configs/'+id),connectorInventory(api)]);
    verify(id,detail.result,rows);
  };
  await readback();
  const first = await scan(api,id);
  check(first.hash === baseline.hash,'attachment_inventory_changed_reconcile');
  await readback();
  const second = await scan(api,id);
  check(second.hash === first.hash,'closing_attachment_inventory_changed');
  return {id,name:pin.name,user:pin.user,origin:expectedOrigin,ca:caId,sslmode:'verify-full',
    cacheDisabled:true,originConnectionLimit:5,attachments:0,inventory:second};
}
