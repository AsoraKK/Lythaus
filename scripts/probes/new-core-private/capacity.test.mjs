import test from 'node:test';
import assert from 'node:assert/strict';
import { batch, cleanBatch, qualify } from './capacity.mjs';
import { pools } from './control.mjs';

function samples() {
  const now=Date.now();
  return Array.from({length:6},(_,i)=>{
    const roles=i===5?Array(5).fill('ISOLATED'):Object.keys(pools);
    return {status:'POOL_CAPACITY_SAMPLE',roles:roles.length,distinctBackends:roles.length,
      windowStartMs:now-15000+i*100,windowEndMs:now-3000+i*100,overlapMs:12000,
      backendHashes:roles.map((_,j)=>(1+i*6+j).toString(16).padStart(64,'0')),
      timings:roles.map((role,j)=>({role,connectMs:1+i*6+j,totalMs:12500})),maxConnections:50,reservedConnections:3};
  });
}

test('full proof requires simultaneous unique backends across the exact pool assignment',()=>{
  const result=qualify(samples());
  assert.equal(result.sessions,35);
  assert.equal(result.overlapMs,11500);
  assert.equal(result.connectP95Ms,34);
  assert.deepEqual(result.byRole.map(r=>r.count),[5,5,5,5,5,10]);
  assert.doesNotMatch(JSON.stringify(result),/backendHashes/);
  for (const mutate of [s=>s.pop(),s=>s[0].backendHashes[0]=s[1].backendHashes[0],
    s=>s[0].timings[0].role='ADMIN',s=>s[1].maxConnections=25,s=>s[3].timings[0].connectMs=-1,
    s=>{s[3].windowStartMs-=9000;s[3].windowEndMs-=9000;}]) {
    const changed=samples();mutate(changed);assert.throws(()=>qualify(changed));
  }
});

test('one batch, exact identities, and owned cleanup on partial and failed results',async()=>{
  for (const mode of ['pass','partial','error','version','unknown']) {
    const outputs=samples();
    let writes=0, rows=[];
    const api=async(path,method,body)=>{
      if (method==='POST') {
        writes++;
        assert.equal(path,'/probe/instances/batch');
        rows=body.map(b=>({id:b.instance_id,version_id:'v',workflow_id:'w',status:'complete'}));
        if (mode==='partial') rows.pop();
        if (mode==='unknown') throw Error('ambiguous');
        return [...rows].reverse();
      }
      if (path==='/probe/instances') return rows;
      const id=path.split('/').pop();
      if (method==='DELETE') { rows=rows.filter(r=>r.id!==id);return; }
      return {versionId:mode==='version'?'other':'v',status:'complete',success:mode!=='error',output:outputs[+id.at(-1)]};
    };
    const options={api,flow:'/probe',flowId:'w',id:'x',version:'v',wait:async()=>{},report:()=>{}};
    if (mode==='pass') assert.equal((await batch(options)).sessions,35);
    else await assert.rejects(batch(options));
    await cleanBatch(options);
    assert.equal(writes,1);
    assert.equal(rows.length,0);
  }
});

test('cleanup does not touch unexpected instances',async()=>{
  let reads=0;
  await assert.rejects(cleanBatch({id:'x',flow:'/probe',flowId:'w',api:async()=>{
    reads++;return [{id:'foreign',workflow_id:'w'}];
  }}));
  assert.equal(reads,1);
});
