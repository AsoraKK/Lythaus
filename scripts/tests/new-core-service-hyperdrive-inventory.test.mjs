import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { observeServicePlan } from '../ci/new-core-service-hyperdrive-inventory.mjs';
import { caId, expectedOrigin } from '../ci/new-core-admin-hyperdrive-inventory.mjs';
import { transition } from '../ci/production-database-cutover.mjs';
import { RESTORE } from '../ci/planetscale-native-restore-contract.mjs';

const {destination,rollback} = transition;
const manifest = JSON.parse(readFileSync(new URL('../../infrastructure/cloudflare/native-hyperdrive-production.json',import.meta.url)));
const pool = (id,name,login,host,branch,limit) => ({id,name,origin:{...expectedOrigin,host,user:login+'.'+branch},
  mtls:{sslmode:'verify-full',ca_certificate_id:caId},caching:{disabled:true},origin_connection_limit:limit});
function fixture(change = {}) {
  const rows = Object.entries(rollback.connectors).map(([group,id]) =>
    pool(id,group,RESTORE[group.slice(8)],'aws-eu-central-1-1.pg.psdb.cloud',rollback.branchId,20));
  rows.push(pool(destination.isolatedAdminConnector,'isolated','pscale_api_1rggg2c6gwtc',expectedOrigin.host,destination.branchId,10),
    pool(destination.connectors.lythaus_admin,'lythaus-new-core-production-admin','pscale_api_llz7lfnin3rf',expectedOrigin.host,destination.branchId,5));
  for (const role of ['privacy','jobs','runtime']) {
    const key = 'lythaus_' + role;
    const id = destination.connectors[key];
    if (id !== null) rows.push(pool(id,'lythaus-new-core-production-'+role,
      'pscale_api_'+destination.managedProductionRoles[key].roleId,expectedOrigin.host,destination.branchId,5));
  }
  return {get:async path => {
    if (path.startsWith('/hyperdrive/configs?')) return {result:rows,result_info:{page:1,count:rows.length,total_count:rows.length+(change.partial ? 1 : 0)}};
    const name = decodeURIComponent(path.split('/')[3]);
    const id = rollback.servingVersionsAtInspection[name];
    if (path.endsWith('/deployments')) return {result:{deployments:[{id,versions:[{version_id:id,percentage:change.split ? 99 : 100}]}]}};
    if (path.endsWith('/subdomain')) return {result:{enabled:false,previews_enabled:change.missingSettings ? undefined : false}};
    if (path.endsWith('/previews?per_page=1&page=1')) return {result:change.previews ? [{id:'synthetic',urls:['private']}] : [],
      result_info:{page:1,count:change.previews ? 1 : 0,total_count:change.incomplete ? undefined : change.previews ?? 0}};
    return {result:{id,resources:{bindings:manifest.bindings.filter(b=>b.worker===name)
      .map(b=>({type:'hyperdrive',name:b.binding,id:b.hyperdriveId}))}}};
  }};
}
test('fresh provider projection feeds all six binding checks',async () => {
  const result = await observeServicePlan(fixture(),()=>Date.parse('2026-12-10T12:00:00Z'));
  assert.equal(result.plan.sourceBindings,6);
  assert.equal(result.plan.proposals.filter(p=>p.status==='ABSENT').length,
    Object.values(destination.connectors).filter(id=>id===null).length);
  assert.equal(result.plan.proposals.find(p=>p.name.endsWith('-privacy')).id,destination.connectors.lythaus_privacy);
  assert.equal(Object.keys(result.servingExposure).length,4);
  assert.ok(Object.values(result.servingExposure).every(x => x.namedPreviewCount===0));
});
test('exposure records every named Preview count without returning URLs and rejects missing evidence',async () => {
  const {servingExposure}=await observeServicePlan(fixture({previews:3}));
  for (const record of Object.values(servingExposure)) assert.equal(record.namedPreviewCount,3);
  assert.doesNotMatch(JSON.stringify(servingExposure),/private/);
  await assert.rejects(()=>observeServicePlan(fixture({incomplete:true})),/preview_inventory_incomplete/);
  await assert.rejects(()=>observeServicePlan(fixture({missingSettings:true})),/subdomain_unknown/);
});
test('partial inventory and split serving traffic stop the plan',async () => {
  await assert.rejects(()=>observeServicePlan(fixture({partial:true})));
  await assert.rejects(()=>observeServicePlan(fixture({split:true})));
});
