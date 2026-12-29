import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash} from 'node:crypto';
import {enforceContentDeclaration} from '../../contracts/src/content-policy.ts';
import {uuidv7} from '../src/uuid.ts';
import {createOpenAIModerationProvider} from '../src/openai-moderation.ts';
import {interpretTextScreen, textScreenInput} from '../src/text-authorship-screen.ts';
import {checkPublicText, POST_SAFETY_CATEGORIES, readTextVerdict} from '../src/text-publication.ts';

const sha=body=>createHash('sha256').update(body).digest('hex');
const fields=value=>Object.fromEntries(POST_SAFETY_CATEGORIES.map(key=>[key,value]));
const neutral=()=>({model:'omni-moderation-latest',results:[{
  flagged:false,categories:fields(false),category_scores:fields(0),category_applied_input_types:fields(['text']),
}]});
const check=async(body,{send=()=>Response.json(neutral()),mode='human',finding='clear',called=[]}={})=>{
  const sourceEventId=uuidv7();
  const declaration=enforceContentDeclaration({body,declaredCreationMode:mode},'text_submission');
  const provider=createOpenAIModerationProvider({apiKey:'fixture',timeoutMs:100,flaggedResult:'BLOCK',
    fetchImpl:async(url,init)=>{
      called.push('safety');
      assert.equal(url,'https://api.openai.com/v1/moderations');
      assert.equal(init.redirect,'manual');
      assert.deepEqual(JSON.parse(init.body),{input:declaration.body,model:'omni-moderation-latest'});
      return send(init.signal);
    }});
  const receipt=await checkPublicText({body:declaration.body,sourceEventId,declaredCreationMode:declaration.declaredCreationMode},
    provider,async(text,revision)=>{
      called.push('detection');
      assert.equal(revision,sourceEventId);
      assert.equal(text,declaration.body);
      if(finding==='error') throw Error('private failure');
      return finding;
    });
  return {receipt,declaration,called,sourceEventId,
    verdict:readTextVerdict(receipt,declaration,sha(declaration.body),sourceEventId)};
};

for(const count of [1,249,250,251,5000]) {
  test('safety first, detection at '+count+' trimmed graphemes follows the exact length rule', async()=>{
    const {called,verdict}=await check('  '+'e\u0301'.repeat(count)+'\n');
    assert.equal(verdict,count<250?'short':'clear');
    assert.deepEqual(called,count<250?['safety']:['safety','detection']);
  });
}

test('AI disclosures and emoji sequences never skip safety',async()=>{
  for(const mode of ['ai_generated','ai_assisted','human']) {
    const short=await check('👨‍👩‍👧'.repeat(249),{mode});
    assert.deepEqual(short.called,['safety']);
    assert.equal(short.receipt.declaredCreationMode,mode==='human'?'human':'ai_assisted');
    if(mode!=='human') await assert.rejects(check('a'.repeat(250),{mode}),/ai_/);
  }
  assert.deepEqual((await check('👨‍👩‍👧'.repeat(250))).called,['safety','detection']);
});

test('a safety rejection stops processing before any other model and does not expose scores',async()=>{
  for(const input of ['a','a'.repeat(250)]) {
    const result=neutral();
    result.results[0].categories.violence=true;
    result.results[0].flagged=true;
    const {called,verdict,receipt}=await check(input,{send:()=>Response.json(result)});
    assert.deepEqual(called,['safety']);
    assert.equal(verdict,'unsafe');
    assert.deepEqual(Object.keys(receipt).sort(),['bodyHash','declaredCreationMode','policy','sourceEventId','verdict']);
  }
});

test('safety failures, contradictory evidence, mixed inputs and timeouts cannot become an allow',async()=>{
  const changed=patch=>()=>{const data=neutral();patch(data,data.results[0]);return Response.json(data)};
  for(const send of [
    ()=>{throw Error('offline')},()=>new Response(null,{status:429}),()=>new Response('incomplete'),
    ()=>new Response(null,{status:503}),()=>new Response(null,{status:401}),
    signal=>new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(Error('timeout')))),
    changed(data=>{data.results=[]}),changed(data=>{data.results.push(data.results[0])}),
    changed(data=>{data.model='another-model'}),changed((_,r)=>{r.categories={}}),
    changed((_,r)=>{delete r.category_scores.violence}),changed((_,r)=>{r.flagged=true}),
    changed((_,r)=>{r.categories.violence=true}),changed((_,r)=>{r.category_scores.hate=1.2}),
    changed((_,r)=>{r.category_applied_input_types.hate=['image']}),
    changed((_,r)=>{r.categories.hate='false'}),
  ]) {
    const {called,verdict}=await check('w'.repeat(250),{send});
    assert.deepEqual(called,['safety']);
    assert.equal(verdict,'unavailable');
  }
});

test('detection failures never approve, and receipt replay across revisions, declarations or text fails',async()=>{
  for(const finding of ['clear','flag','inconclusive','error','short',undefined]) {
    const {verdict,called,receipt,sourceEventId,declaration}=await check('z'.repeat(250),{finding});
    assert.deepEqual(called,['safety','detection']);
    assert.equal(verdict,['short','error'].includes(finding)?'unavailable':finding??'clear');
    assert.equal(readTextVerdict(receipt,declaration,sha('changed'),sourceEventId),'unavailable');
    assert.equal(readTextVerdict(receipt,declaration,sha(declaration.body),uuidv7()),'unavailable');
    for(const patch of [{policy:'evaluation-only-v1'},{verdict:'allow'},{declaredCreationMode:'ai_assisted'}])
      assert.equal(readTextVerdict({...receipt,...patch},declaration,sha(declaration.body),sourceEventId),'unavailable');
  }
});

test('Lythaus accepts only a complete response, and flags require grounded text',()=>{
  const body='This post was written by ChatGPT. More words.';
  const clear={finding:'no_trace',excerpt:''};
  const flag={finding:'generation_trace',excerpt:'written by ChatGPT'};
  const reply=(value,stop='stop')=>({choices:[{finish_reason:stop,message:{role:'assistant',content:JSON.stringify(value)}}]});
  assert.equal(interpretTextScreen('a'.repeat(250),reply(clear)),'clear');
  assert.equal(interpretTextScreen('a'.repeat(250),{response:clear}),'clear');
  assert.equal(interpretTextScreen(body,reply(flag)),'flag');
  assert.equal(interpretTextScreen(body,{response:{...flag,finding:'rewrite_trace'}}),'flag');
  assert.equal(interpretTextScreen(body,reply(clear)),'inconclusive');
  for(const invalid of [null,'allow',{riskScore:0,signals:[]},{response:null},reply(clear,'length'),
      {response:'{"finding":"uncertain","finding":"no_trace","excerpt":""}'},
      {response:'Here is the JSON: '+JSON.stringify(clear)}, {response:clear,error:'bad'},
      {response:clear,status:'incomplete'},reply({...clear,explanation:'hidden'}),reply({finding:'allow',excerpt:''}),
      reply({...flag,excerpt:'invented quote'}),{...reply(clear),response:clear},
      {choices:[...reply(clear).choices,...reply(flag).choices]}]) {
    assert.equal(interpretTextScreen('a'.repeat(250),invalid),'inconclusive');
  }
  const request=textScreenInput(body);
  assert.equal(request.messages.length,2);
  assert.equal(JSON.parse(request.messages[1].content).text,body);
  assert.equal(request.messages[0].content.includes(body),false);
  assert.equal(request.stream,false);
  assert.equal(request.tools,undefined);
});
