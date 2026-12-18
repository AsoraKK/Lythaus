import test from 'node:test';
import assert from 'node:assert/strict';
import { expectedOrigin } from '../../ci/new-core-admin-hyperdrive-inventory.mjs';
import { capacityLogins, poolLimits } from '../../ci/new-core-physical-capacity-budget.mjs';
import { pools } from './control.mjs';
import { execute } from './run.mjs';

function fixture(mode) {
  let bindings, name, launched=0, checks=0;
  const removed=[];
  const api=async(path,method='GET',body,absent)=>{
    if (absent) return;
    if (path.startsWith('/hyperdrive/')) {
      const id=path.split('/').pop();
      const role=Object.keys(pools).find(k=>pools[k]===id).toLowerCase();
      return {id,origin:{...expectedOrigin,user:capacityLogins()[role]+'.xwkb9quljkzd'},
        mtls:{sslmode:'verify-full',ca_certificate_id:'a8f4efa8-595d-4a9b-ac9d-2e05f3c60d96'},
        caching:{disabled:true},origin_connection_limit:poolLimits[role]};
    }
    if (mode==='double' && method==='DELETE') throw Error('secondary');
    if (mode==='double' && path.includes('/instances/') && method==='GET') throw Error('primary');
    if (method==='DELETE') return removed.push(path);
    if (path==='/workers/workers') return [{name,id:'a'.repeat(32)}];
    if (path.endsWith('?include=modules')) return {id:'a',main_module:'worker.js',
      modules:[{name:'worker.js',content_type:'application/javascript+module',
        content_base64:Buffer.from(mode==='swapped'?'other':'export { PoolCheck };').toString('base64')}]};
    if (path.startsWith('/workers/')) {
      if (method==='PUT') {
        name=path.split('/').pop();
        bindings=JSON.parse(body.get('metadata')).bindings;
        if (mode==='lost-worker') throw Error('timeout');
        return;
      }
      if (path.endsWith('/deployments')) return {deployments:[{versions:[{version_id:'a',percentage:100}]}]};
      if (path.endsWith('/versions/a')) return {id:'a',resources:{bindings:launched && mode==='drift'?[]:bindings}};
      if (path.endsWith('/subdomain')) return {enabled:mode==='public',previews_enabled:false};
      if (path.endsWith('/schedules')) return {schedules:[]};
    }
    if (path==='/workflows/'+name && mode==='lost-flow' && method==='PUT') throw Error('timeout');
    if (path==='/workflows/'+name) return {id:'flow',script_name:name,class_name:'PoolCheck',version_id:'v'};
    if (path.endsWith('/instances') && method==='GET') return [];
    if (path.endsWith('/versions')) return [{id:'v',workflow_id:'flow',class_name:'PoolCheck'}];
    if (method==='POST' && path.endsWith('/instances')) {
      launched++;
      return {id:body.instance_id,workflow_id:'flow',version_id:'v'};
    }
    if (path.includes('/instances/')) return {status:mode==='error'?'errored':'complete',versionId:'v',success:true,
      output:{status:'POOL_SMOKE_VERIFIED',roles:6,distinctBackends:6,maxConnections:50,reservedConnections:3,
        overlapMs:100,timings:Object.keys(pools).map(role=>({role,connectMs:20,totalMs:1100}))}};
    throw Error('unhandled');
  };
  const run=()=>execute({GITHUB_JOB:'probe',GITHUB_RUN_ID:'123',CLOUDFLARE_API_TOKEN:'fixture'},api,
    async()=>{checks++;},Buffer.from('export { PoolCheck };'),async()=>{},async()=>{
      if (mode==='tls') throw Error('proxy_tls_unverified');
    });
  return {run,removed,counts:()=>[checks,launched]};
}

test('one invocation and cleanup after success or SQL failure',async()=>{
  for (const mode of ['success','error']) {
    const f=fixture(mode);
    if (mode==='success') assert.equal((await f.run()).status,'POOL_SMOKE_VERIFIED');
    else await assert.rejects(f.run());
    assert.deepEqual(f.counts(),[2,1]);
    assert.equal(f.removed.length,3);
    assert.match(f.removed[0],/instances/);
    assert.match(f.removed[2],/workers\/scripts/);
  }
});

test('a failed proxy handshake blocks upload and invocation',async()=>{
  const f=fixture('tls');
  await assert.rejects(f.run(),/proxy_tls_unverified/);
  assert.deepEqual(f.counts(),[0,0]);
  assert.deepEqual(f.removed,[]);
});

test('module substitution prevents SQL even with matching configuration',async()=>{
  const f=fixture('swapped');
  await assert.rejects(f.run());
  assert.deepEqual(f.counts(),[1,0]);
  assert.equal(f.removed.length,2);
});

test('lost upload responses are reconciled without a second write',async()=>{
  for (const mode of ['lost-worker','lost-flow']) {
    const f=fixture(mode);
    await assert.rejects(f.run());
    assert.deepEqual(f.counts(),[1,0]);
    assert.equal(f.removed.length,mode==='lost-worker'?1:2);
  }
});

test('public ingress blocks invocation and changed ownership blocks deletion',async()=>{
  for (const mode of ['public','drift']) {
    const f=fixture(mode);
    await assert.rejects(f.run());
    assert.deepEqual(f.counts(),mode==='public'?[1,0]:[2,1]);
    assert.equal(f.removed.length,mode==='public'?1:0);
  }
});

test('cleanup failure never replaces initial read failure',async()=>{
  await assert.rejects(fixture('double').run(),/primary/);
});
