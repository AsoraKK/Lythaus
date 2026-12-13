import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { planServiceConnectors } from '../ci/plan-new-core-service-connectors.mjs';
import { transition } from '../ci/new-core-unbound-source.mjs';
import { caId, expectedOrigin } from '../ci/new-core-admin-hyperdrive-inventory.mjs';
import { RESTORE } from '../ci/planetscale-native-restore-contract.mjs';

const {destination,rollback} = transition;
const manifest = JSON.parse(readFileSync(new URL('../../infrastructure/cloudflare/new-core-unbound-service-pins.json',import.meta.url)));
const at = '2026-12-08T20:04:14Z', now = Date.parse(at);
function pool(id,name,login,host,branch,limit) {
  return {id,name,origin:{...expectedOrigin,host,user:login+'.'+branch},tls:'verify-full',ca:caId,
    cachingDisabled:true,clientCertificate:false,limit,providerDatabase:null};
}
function fixture() {
  const configs = Object.entries(rollback.connectors).map(([group,id]) =>
    pool(id,group,RESTORE[group.slice(8)],'aws-eu-central-1-1.pg.psdb.cloud',rollback.branchId,20));
  configs.push(pool(destination.isolatedAdminConnector,'lythaus-new-core','pscale_api_1rggg2c6gwtc',expectedOrigin.host,destination.branchId,10),
    pool(destination.connectors.lythaus_admin,'lythaus-new-core-production-admin','pscale_api_llz7lfnin3rf',expectedOrigin.host,destination.branchId,5));
  const workers = Object.entries(rollback.servingVersionsAtInspection).map(([name,id]) => ({name,versions:[{id,percent:100,
    databases:manifest.bindings.filter(b=>b.worker===name).map(b=>({key:b.binding,id:b.hyperdriveId}))}]}));
  return {accountId:transition.accountId,capturedAt:at,servingCapturedAt:at,total:configs.length,configs,workers};
}

test('three absent production pools yield scoped plans and no mutation; previously created pool is reconciled', () => {
  const view = fixture();
  const run = () => planServiceConnectors(view,now);
  const plan = run();
  assert.equal(plan.sourceBindings,6);
  assert.equal(plan.servingWorkers,4);
  assert.equal(plan.proposals.length,3);
  assert.equal(plan.coordinatorPlan.status,'ABSENT');
  assert.equal(plan.coordinatorPlan.login,'pscale_api_'+destination.authAcceptanceCoordinator.managedRoleId+'.'+destination.branchId);
  assert.equal(plan.coordinatorPlan.originConnectionLimit,5);
  assert.equal(plan.coordinatorPlan.name,'lythaus-new-core-production-auth-acceptance');
  assert.ok(plan.proposals.every(p => p.status === 'ABSENT' && p.id === null && p.tls === 'verify-full' && p.originConnectionLimit === 5));
  const p = plan.proposals[0];
  const candidate = pool('a'.repeat(32),p.name,p.login.split('.')[0],expectedOrigin.host,destination.branchId,5);
  view.configs.push(candidate);
  view.total++;
  assert.equal(run().proposals[0].status,'RECONCILE_EXISTING_BEFORE_ANY_WRITE');
  assert.equal(run().proposals[0].id,candidate.id);
  candidate.name = 'different-name';
  assert.throws(run,/existing_name_or_login_mismatch/);
});

for (const [reason, change] of Object.entries({
  account: v=>v.accountId='another-account',
  missingPage: v=>v.total++,
  repeatedId: v=>v.configs[1].id=v.configs[0].id,
  staleServing: v=>v.servingCapturedAt='2026-12-08T18:59:00Z',
  futureSample: v=>v.capturedAt='2026-12-08T20:59:00Z',
  differentOrigin: v=>v.configs[0].origin.host='different.invalid',
  wrongSourceRole: v=>v.configs[0].origin.user=v.configs[1].origin.user,
  weakTls: v=>v.configs[0].tls='require',
  staleVersion: v=>v.workers[0].versions[0].id='unknown',
  coordinatorRebound: v=>v.workers.find(w=>w.name.includes('coordinator')).versions[0].databases[0].id='a'.repeat(32),
  splitTraffic: v=>v.workers[0].versions[0].percent=99,
  unbudgetedNewPool: v=>{v.configs.push({...v.configs.at(-1),id:'b'.repeat(32),name:'other'});v.total++;},
  duplicateLogin: v=>{const c=pool('a'.repeat(32),'lythaus-new-core-production-jobs','pscale_api_hmrt4jathnoj',expectedOrigin.host,destination.branchId,5);
    v.configs.push(c,{...c,id:'c'.repeat(32)});v.total+=2;},
  coordinatorNameAlreadyInUse: v=>{v.configs[0].name='lythaus-new-core-production-auth-acceptance';},
  wrongCandidateCa: v=>{const c=pool('a'.repeat(32),'lythaus-new-core-production-jobs','pscale_api_hmrt4jathnoj',expectedOrigin.host,destination.branchId,5);
    v.configs.push({...c,ca:null});v.total++;},
})) {
  test('blocks inventory drift: '+reason,()=>{const data=fixture();change(data);assert.throws(()=>planServiceConnectors(data,now));});
}
