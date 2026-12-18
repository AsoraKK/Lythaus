import assert from 'node:assert/strict';
import test from 'node:test';
import { classify } from './diagnostics.ts';
import { ramp,describe,assess } from './ramp.mjs';

test('classifies only safe fixed values',()=>{
  for(const [code,message,phase,want] of [
    ['ECONNREFUSED','','connect','refused'],['53200','','application','memory_pressure'],
    ['53300','','connect','connection_limit'],['','timeout acquiring pool','acquire','pool_timeout'],
    ['ETIMEDOUT','','acquire','begin_timeout'],['57014','statement timeout','identity','query_timeout'],
    ['57014','','identity','canceled'],['','timeout','connect','connect_timeout'],
  ]) {
    const r=classify(Object.assign(Error(message+' private'),{code}),phase);
    assert.equal(r.category,want);
    assert.ok(!JSON.stringify(r).includes('private'));
  }
  const row={status:'errored',error:{message:'private'},steps:[{attempts:[{error:{message:'pool_admission_denied'}}]}]};
  assert.deepEqual(describe(row),{stage:'pool_admission_denied'});
  assert.equal(describe({...row,steps:[]}).stage,'workflow_no_step_evidence');
});

const sample=()=>({status:'RAMP_SAMPLE',windowStartMs:Date.now()-9000,windowEndMs:Date.now(),
  timings:['ADMIN','PRIVACY','COORDINATOR','RUNTIME','JOBS'].map(role=>({role,connectMs:3,totalMs:9000,peak:15,roundMs:Array(8).fill(5)}))});

test('rejects incomplete or disjoint results',()=>{
  for(const change of [s=>s.timings.pop(),s=>s.timings[0].peak=45,s=>s.timings[0].role='JOBS',
    s=>s.timings[2].roundMs.pop(),s=>{s.windowStartMs-=11000;s.windowEndMs-=11000;}]) {
    const s=sample();change(s);
    assert.throws(()=>assess([s,sample()],2));
  }
});

test('progressive launch stops on first failed level and deletes only owned instances',async()=>{
  for (const bad of [false,true]) {
    const levels=[];
    let rows=[];
    const api=async(path,method,body)=>{
      if(method==='POST') {
        levels.push(body.length*5);
        rows=body.map(b=>({id:b.instance_id,version_id:'v',workflow_id:'w',status:'complete'}));
        return rows;
      }
      if(method==='DELETE') {rows=rows.filter(r=>!path.endsWith('/'+r.id));return;}
      if(path.endsWith('/instances')) return rows;
      return {status:'complete',success:true,output:sample(),versionId:bad && rows.length===3?'wrong':'v'};
    };
    const run=()=>ramp({api,flow:'f',flowId:'w',id:'x',version:'v',expires:Date.now()+400000,
      report:()=>{},wait:()=>new Promise(resolve=>setTimeout(resolve,3)),log:()=>{}});
    if(bad) await assert.rejects(run());
    else assert.equal((await run()).summary.length,6);
    assert.deepEqual(levels,bad?[5,10,15]:[5,10,15,20,25,35]);
  }
});
