import test from 'node:test';
import assert from 'node:assert/strict';
import {TARGET} from '../ci/lythaus-new-core-isolation-review.mjs';
import {createPoolObserver} from '../ci/new-core-physical-pool-observer.mjs';
import {runPhysicalAdmission} from '../ci/new-core-physical-load-admission.mjs';

const destination = {isolatedAdminConnector:TARGET.hyperdrive,
  authAcceptanceCoordinator:{connectorId:'6'.repeat(32),managedRoleId:'c00000000001'},
  connectors:{lythaus_admin:'03fc521e96be4ec8a614745a48d09b0d',lythaus_runtime:'3'.repeat(32),
    lythaus_jobs:'4'.repeat(32),lythaus_privacy:'5'.repeat(32)}};
const epoch = Date.parse('2026-12-12T01:00:00Z');
function fixture(mutate=()=>{}) {
  const seen = new Set();
  let sql=0,clock=epoch;
  const args = {destination,token:'test-only',now:()=>clock,observer:{query:async(q,values)=>{
    sql++;
    if (!values) return;
    assert.match(q,/pg_stat_activity/);
    assert.equal(values[0],TARGET.branch);
    assert.equal(new Set(values[1]).size,6);
    return {rows:[{at:new Date(clock),maximum:46,super_reserved:3,reserved:0,ordinary_upper:5,
      other_clients:5,responders:[],load_transactions:0,counts:[0,0,0,0,0,0]}]};
  }},fetchImpl:async(url,init)=>{
    assert.equal(url,'https://api.cloudflare.com/client/v4/accounts/'+TARGET.account+'/analytics/sql');
    assert.equal(init.redirect,'error');
    assert.equal(init.method,'POST');
    const {query,params:{id},scope,time_range}=JSON.parse(init.body);
    assert.deepEqual(scope,{accountTag:TARGET.account});
    assert.deepEqual(time_range,{start:'2026-12-12T00:59:45Z',end:'2026-12-12T01:00:00Z'});
    assert.match(query,/WHERE configId = \$id ORDER BY timestamp DESC LIMIT 1025$/);
    const wait=query.includes('states.hyperdrivePoolSizes');
    if (!wait) assert.match(query,/events.hyperdriveEvents/);
    seen.add(id+':'+wait);
    const row={configId:id,sampleInterval:1,timestamp:wait?'2026-12-12 00:59:59':'2026-12-12 00:59:57',
      ...(wait?{waitingClients:0}:{eventStatus:'complete'})};
    const body={rows:1,data:[row]};
    const response={url,status:200,redirected:false,json:async()=>body};
    if (id===destination.connectors.lythaus_privacy) mutate({wait,row,body,response,delay:ms=>{clock+=ms;}});
    return response;
  }};
  return {args,seen,sql:()=>sql,observe:createPoolObserver(args)};
}
test('both streams on each pin precede SQL and use the older evidence time',async()=>{
  const f=fixture();
  const sample=await f.observe(new AbortController().signal);
  assert.equal(f.seen.size,12);
  assert.equal(f.sql(),2);
  assert.equal(sample.pools.length,6);
  assert.ok(sample.pools.every(p=>p.at==='2026-12-12T00:59:57Z' && !p.waiters && !p.errors));
  assert.ok(!JSON.stringify(sample).includes('test-only'));
});
test('missing, stale, sampled or wrong-pool readings block admission before launch',async()=>{
  for (const mutate of [
    ({body})=>{body.data=[];body.rows=0;},
    ({body})=>{body.rows=2;},
    ({body,row})=>{body.data=Array(1025).fill(row);body.rows=1025;},
    ({row})=>{row.sampleInterval=2;},
    ({row})=>{row.configId=TARGET.hyperdrive;},
    ({row})=>{row.timestamp='2026-12-12 00:59:44';},
    ({row})=>{row.timestamp='2026-12-12 01:00:01';},
    ({wait,row})=>{if (wait) delete row.waitingClients;},
    ({wait,body,row})=>{if (wait) {body.data.push({...row,timestamp:'2026-12-12 00:59:56',waitingClients:1});body.rows++;}},
    ({wait,row})=>{if (!wait) row.eventStatus='error';},
    ({response})=>{response.status=403;},
    ({response})=>{response.redirected=true;},
    ({wait,delay})=>{if (wait) delay(13000);},
  ]) {
    let launches=0;
    const {observe,args}=fixture(mutate);
    await assert.rejects(runPhysicalAdmission({destination,observe,now:args.now,sleep:async()=>{},launch:()=>{launches++;}}),
      /analytics_|waiter_or_unknown|checkout_error_or_unknown|capacity_monitor_stop/);
    assert.equal(launches,0);
  }
});
test('missing destination pins and cancellation cannot fetch or observe',async()=>{
  const {args,seen,sql,observe}=fixture();
  assert.throws(()=>createPoolObserver({...args,destination:{...destination,
    connectors:{...destination.connectors,lythaus_privacy:null}}}),/capacity_connectors_unpinned/);
  await assert.rejects(observe(AbortSignal.abort()),{name:'AbortError'});
  assert.equal(seen.size+sql(),0);
});
