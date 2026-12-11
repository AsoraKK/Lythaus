import assert from 'node:assert/strict';
import test from 'node:test';
import {forecast,readGetGrantForecast} from '../ci/new-core-runtime-get-grantor.mjs';

const sha='1'.repeat(40);
const env={REQUESTED_INSPECTION:'runtime-get-grantor-forecast',GITHUB_JOB:'inspect-runtime-get-grantor',
  GITHUB_SHA:sha,GITHUB_WORKFLOW_SHA:sha,
  GITHUB_WORKFLOW_REF:'AsoraKK/Lythaus/.github/workflows/lythaus-new-core-secret-preflight.yml@refs/heads/main'};
test('only the reviewed job, current main and a recorded environment review reach the grantor',async()=>{
  for(const fault of ['none','job','inspection','source','head','review']){
    const e={...env},calls=[];
    if(fault==='job') e.GITHUB_JOB='another';
    if(fault==='inspection') e.REQUESTED_INSPECTION='production-service-logins';
    if(fault==='source') e.GITHUB_WORKFLOW_SHA='a'.repeat(40);
    const run=()=>forecast(e,{
      gate:async options=>{calls.push('review');assert.equal(options.requireApproval,true);if(fault==='review') throw Error('denied');},
      readGitHub:async(_env,path)=>{calls.push('main');assert.equal(path,'/git/ref/heads/main');
        return {ref:'refs/heads/main',object:{sha:fault==='head'?'b'.repeat(40):sha}};},
      session:async(_env,inspect)=>{calls.push('grantor');assert.equal(inspect,readGetGrantForecast);return 'checked';},
    });
    if(fault==='none'){assert.equal(await run(),'checked');assert.deepEqual(calls,['review','main','grantor']);}
    else {await assert.rejects(run);assert.ok(!calls.includes('grantor'));}
  }
});
