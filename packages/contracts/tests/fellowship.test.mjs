import {test} from 'node:test';
import assert from 'node:assert/strict';
import {uuidv7} from '../../security/src/uuidv7.ts';
import {parseApplication,parseArticle,parseReview,parseAppeal} from '../src/fellowship.ts';
import {projectFellowCompensation,reconcileFellowPayments} from '../src/fellowship-compensation.ts';

test('human declaration, evidence limits, server authority and independent reviewers',()=>{
  const samples=[{title:'Published',url:'https://example.org/work'}];
  assert.deepEqual(parseApplication({specialty:'Arts',samples}).samples,samples);
  assert.throws(()=>parseApplication({specialty:'Arts',samples,userId:uuidv7()}));
  assert.throws(()=>parseApplication({specialty:'Arts',samples:[]}));
  assert.throws(()=>parseApplication({specialty:'Arts',samples:[...samples,...samples]}));
  for(const url of ['http://fake.test', 'javascript:alert(1)', 'https://user@example.org/']){
    assert.throws(()=>parseApplication({specialty:'Arts',samples:[{title:'Sample',url}]}));
  }
  assert.equal(parseReview({outcome:'recuse'}).outcome,'recuse');
  assert.throws(()=>parseReview({outcome:'accept',reason:'Test',independent:false}));
  assert.throws(()=>parseAppeal({statement:''}));
  assert.throws(()=>parseArticle({humanAuthored:false},false),/human_authorship_required/);
  assert.throws(()=>parseArticle({humanAuthored:true,released:true},false),/invalid_fellowship_fields/);
});

const measures=(n)=>({originalWork:n,quality:n,constructiveParticipation:n,peerSupport:n});
const fellow=(discipline,work)=>({fellowId:uuidv7(),discipline,measures:work,active:true,verified:true});
const pool={
  previous:{period:'2026-Q4',netProfitMinor:30000,closed:true},
  current:{period:'2027-Q1',netProfitMinor:31000,closed:true},
  fundedMinor:1001,currency:'USD',financeApproved:true,
  targets:{Arts:measures(2),Medicine:measures(20)},
  evidence:[fellow('Arts',measures(2)),fellow('Medicine',measures(20)),fellow('Arts',{...measures(0),originalWork:50})],
};
test('a funded pool and two closed, consecutive profitable quarters are necessary',()=>{
  for(const change of [
    {fundedMinor:0},{financeApproved:false},{evidence:[]},{current:{...pool.current,closed:false}},
    {previous:{...pool.previous,netProfitMinor:0}},{current:{...pool.current,period:'2027-Q2'}},
  ]) assert.equal(projectFellowCompensation({...pool,...change}).state,'blocked');
  assert.throws(()=>projectFellowCompensation({...pool,evidence:pool.evidence.concat(pool.evidence)}));
  assert.throws(()=>projectFellowCompensation({...pool,targets:{}}));
  assert.throws(()=>projectFellowCompensation({...pool,fundedMinor:10.123}));
  assert.throws(()=>projectFellowCompensation({...pool,evidence:[fellow('Arts',{...measures(1),likes:20})]}));
});
test('normalises disciplines, caps each component, ignores invalidated work and conserves every penny',()=>{
  const input={...pool,evidence:[...pool.evidence,{...fellow('Arts',measures(99)),verified:false}]};
  const result=projectFellowCompensation(input);
  assert.equal(result.automaticTransfers,false);
  assert.deepEqual(result,projectFellowCompensation({...input,evidence:[...input.evidence].reverse()}));
  assert.deepEqual(result.allocations.map(x=>x.rank),[1,1,3]);
  assert.deepEqual(result.allocations.map(x=>x.score),[10000,10000,4000]);
  assert.equal(result.allocations.reduce((x,row)=>x+row.amountMinor,0),1001);
  for(const [key,max] of Object.entries({originalWork:4000,quality:3000,constructiveParticipation:2000,peerSupport:1000})){
    const only=fellow('Arts',{...measures(0),[key]:2});
    assert.equal(projectFellowCompensation({...pool,evidence:[only]}).allocations[0].score,max);
  }
});
test('reconciliation handles replay, double payment, mismatched amount, money units and transfer reuse',()=>{
  const {allocations}=projectFellowCompensation(pool);
  const item={...allocations[0],reference:'txn-1'};
  const result=reconcileFellowPayments(allocations,[item,item]);
  assert.equal(result.paid.length,1);
  assert.equal(result.outstanding.length,2);
  for(const extra of [{...item,amountMinor:0},{...item,currency:'EUR'},{...item,reference:'txn-2'},{...allocations[1],reference:'txn-1'}]){
    assert.throws(()=>reconcileFellowPayments(allocations,[item,extra]));
  }
});
