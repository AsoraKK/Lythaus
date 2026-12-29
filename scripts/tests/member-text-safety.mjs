import assert from 'node:assert/strict';
import {POST_SAFETY_CATEGORIES} from '../../packages/authenticity/src/text-publication.ts';

// Only used by the local, disposable browser and workerd suites.
export async function textSafetyFixture(request, key, screened) {
  assert.equal(request.url,'https://api.openai.com/v1/moderations');
  assert.equal(request.method,'POST');
  assert.equal(request.headers.get('authorization')==='Bearer '+key,true);
  const {model,input,...extra}=await request.json();
  assert.equal(model,'omni-moderation-latest');
  assert.deepEqual(extra,{});
  assert.equal(typeof input,'string');
  screened.push(input);
  if(input.startsWith('offline')) return new Response(null,{status:503});
  const flagged=input.startsWith('unsafe');
  const map=fn=>Object.fromEntries(POST_SAFETY_CATEGORIES.map(key=>[key,fn(key)]));
  return Response.json({model,results:[{flagged,categories:map(key=>flagged && key==='violence'),
    category_scores:map(key=>flagged && key==='violence'?0.95:0.01),category_applied_input_types:map(()=>['text'])}]});
}
