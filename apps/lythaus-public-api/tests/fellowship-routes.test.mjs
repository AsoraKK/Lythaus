import {test} from 'node:test';
import assert from 'node:assert/strict';
import {handleFellowship} from '../src/fellowship-routes.ts';
import {uuidv7} from '../../../packages/security/src/uuidv7.ts';

const request=(path,method='GET')=>new Request('https://api.example.invalid/api/fellowship/'+path,{method});
const actor=uuidv7();
function stub(overrides={}) {
  return {
    policy:'fellowship-v1', respond:(body,status)=>Response.json(body,{status}),
    authenticate:async()=>({userId:actor}),
    run:()=>{throw new Error('Unexpected SQL');},
    mutate:()=>{throw new Error('Unexpected mutation');},
    ...overrides,
  };
}
test('absent controls do not reach the schema or expose publication data',async()=>{
  for(const path of ['me','reports/'+uuidv7(),'applications']){
    const res=await handleFellowship(request(path),stub({policy:undefined}));
    assert.equal(res.status,404);
  }
  assert.equal((await handleFellowship(request('reports/'+uuidv7()),stub())).status,404);
  assert.equal((await handleFellowship(request('publish','POST'),stub())).status,404);
});
test('draft mutation uses actor-bound replay and refuses a client-chosen release',async()=>{
  const api=stub({
    read:async()=>({humanAuthored:true,released:true}),
    mutate:(id,work)=>{assert.equal(id,actor);return work();},
    run:work=>work({query:()=>assert.fail('Unexpected SQL')}),
  });
  const res=await handleFellowship(request('reports','POST'),api);
  assert.equal(res.status,400);
  assert.equal((await res.json()).error,'invalid_fellowship_fields');
});
test('public read is separately gated with anonymous and authenticated viewer checks',async()=>{
  const id=uuidv7();
  for (const viewer of [null,actor]) {
    const req=request('reports/'+id);
    if(viewer) req.headers.set('authorization','Bearer session');
    const api=stub({publicReports:'true',
      run:work=>work({query:async(_sql,args)=>{assert.deepEqual(args,[id,viewer,'fellowship-v1']);return {rows:[]};}}),
    });
    assert.equal((await handleFellowship(req,api)).status,404);
  }
});
