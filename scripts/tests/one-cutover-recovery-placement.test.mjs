import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {pins} from '../ci/new-core-candidates.mjs';
import {deployment} from '../ci/new-core-owner-placement.mjs';

test('exact deployed versions and weights are distinct from staged module identities',async()=>{
  for(const pin of pins){
    const version=randomUUID(),id=randomUUID();
    const worker={id:pin.id,name:pin.name,subdomain:{enabled:false,previews_enabled:false}};
    const live={id,versions:[{version_id:version,percentage:100}]};
    const mock=(state=live,override={})=>async(stage,path)=>{
      if(stage==='identity') {
        assert.ok(path.endsWith('/workers/workers/'+pin.id));
        return {...worker,...override};
      }
      assert.ok(path.endsWith('/workers/scripts/'+pin.name+'/deployments'));
      return {deployments:[state,live]};
    };
    assert.equal(await deployment(mock(),pin,version,false),id);
    const before={id:pin.deploy,versions:[{version_id:pin.version,percentage:100}]};
    assert.equal(await deployment(mock(before),pin,pin.version,true),pin.deploy);
    await assert.rejects(deployment(mock(before),pin,version,false));
    await assert.rejects(deployment(mock(),pin,pin.version,true));
    for(const x of [{id:pin.deploy},{versions:[]},{versions:[{version_id:version,percentage:99}]},
      {versions:[...live.versions,{version_id:pin.version,percentage:0}]},
      {versions:[{version_id:randomUUID(),percentage:100}]}])
      await assert.rejects(deployment(mock({...live,...x}),pin,version,false));
    for(const x of [{name:'wrong'},{id:'other'},{subdomain:{enabled:true,previews_enabled:false}},
      {subdomain:{enabled:false,previews_enabled:true}},{subdomain:{}}])
      await assert.rejects(deployment(mock(live,x),pin,version,false));
  }
});
