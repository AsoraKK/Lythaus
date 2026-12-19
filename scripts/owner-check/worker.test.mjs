import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { createOwnerCheck } from '../../apps/lythaus-admin-api/src/owner-check.ts';
import { casesSql } from '../../apps/lythaus-admin-api/src/owner-cases.ts';
import { SUBJECT_DIAGNOSTIC_SQL, SUBJECT_DIAGNOSTIC_SESSION_SQL } from '../../apps/lythaus-admin-api/src/solo-recovery/subject-diagnostic.ts';

const host='https://admin-new-core-test.lythaus.co';
const sha='a'.repeat(40), email='owner@example.invalid';
const digest=input=>createHash('sha256').update(input).digest('hex');
const env={ACCESS_SUBJECT_HMAC_KEY:'fixture',ACCESS_TEAM_DOMAIN:'test.cloudflareaccess.com',ACCESS_AUDIENCES:'f'.repeat(64),
  DB_ADMIN_FRESH:'admin',DB_PRIVACY_FRESH:'privacy',OWNER_SOURCE:sha,
  OWNER_PIN:digest('lythaus:owner-panel:v1:'+sha+':'+email),WORKER_VERSION:{id:crypto.randomUUID(),tag:sha}};
const identity={email,subject:'fixture',expiresAt:Date.now()+60000};
const member={role:'administrator',active:true,revoked:false,principal_deleted:false,bootstrap_principal:true,
  principal_status:'locked',binding_checksum:digest(createHmac('sha256',env.ACCESS_SUBJECT_HMAC_KEY).update(identity.subject).digest())};
const health='/api/admin/health', cases='/api/admin/moderation/cases';
function fixture({user={},membership={},session={},rows=1,fail=false}={}){
  const calls=[];
  const handler=createOwnerCheck(async()=>({...identity,...user}),async(binding,fn)=>{
    calls.push(binding);
    const role=binding==='admin'?'pscale_api_llz7lfnin3rf':'pscale_api_vh7k6gc2ep8n';
    const statements=[];
    const result=await fn({async query(sql,values){
      statements.push(sql);
      if(fail) throw Error('private_failure');
      if(sql.startsWith('SET ')) return {};
      assert.match(sql,/^SELECT /);
      if(sql===SUBJECT_DIAGNOSTIC_SESSION_SQL){
        assert.deepEqual(values,['xwkb9quljkzd']);
        return {rowCount:1,rows:[{current_user:role,session_user:role,database_name:'postgres',
          branch_primary:true,transaction_read_only:'on',...session}]};
      }
      if(binding==='privacy'){
        assert.equal(sql,'SELECT 1 FROM privacy.legal_holds WHERE active LIMIT 1');
        return {rows:[{private:true}]};
      }
      if(sql===SUBJECT_DIAGNOSTIC_SQL) return {rowCount:rows,rows:[{...member,...membership}]};
      if(sql===casesSql) return {rows:[]};
      assert.equal(sql,'SELECT current_timestamp AS database_time');
      return {rows:[{database_time:'2026-12-19T08:00:00Z'}]};
    }});
    assert.deepEqual(statements.slice(0,2),['SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY',
      "SET LOCAL statement_timeout='3s'"]);
    return result;
  });
  return {calls,request:(path,options={},change={})=>handler(new Request(host+path,options),{...env,...change})};
}

test('real routes verify active membership, read serially and return no private identity',async()=>{
  const {calls,request}=fixture();
  const page=await request('/flags');
  assert.equal(page.status,200);
  assert.match(await page.text(),/owner\.js/);
  const result=await request(health);
  assert.equal(result.headers.get('x-lythaus-source-sha'),sha);
  assert.equal(result.headers.get('cache-control'),'private, no-store');
  assert.match(result.headers.get('server-timing'),/^db;dur=/);
  assert.deepEqual(await result.json(),{status:'ok',database:{database_time:'2026-12-19T08:00:00Z'}});
  assert.deepEqual(await (await request(cases)).json(),{items:[]});
  assert.deepEqual(calls,['admin','privacy','admin']);
});
test('reject all write surfaces, unverified identities, alternate origins and mismatched builds before SQL',async()=>{
  const {calls,request}=fixture();
  for(const path of ['/','/api/admin/bootstrap',cases+'/abc/decision',cases+'?id=1']) assert.equal((await request(path)).status,404);
  for(const method of ['POST','PATCH','DELETE','PUT','OPTIONS','HEAD']) assert.equal((await request(cases,{method})).status,404);
  for(const name of ['origin','authorization','cf-access-client-id','cf-access-client-secret','cloudflare-workers-version-overrides'])
    assert.equal((await request(health,{headers:{[name]:'unexpected'}})).status,404);
  assert.equal((await request(health,{},{OWNER_SOURCE:'b'.repeat(40)})).status,503);
  assert.equal((await createOwnerCheck()(new Request(host+health),env)).status,401);
  for(const user of [{email:'outsider@example.invalid'},{expiresAt:1}]) {
    const f=fixture({user});
    assert.equal((await f.request(cases)).status,403);
    assert.deepEqual(f.calls,[]);
  }
  assert.deepEqual(calls,[]);
});
test('active, unrebound bootstrap membership is mandatory before privacy or cases',async()=>{
  for(const change of [{rows:2},{user:{subject:'other'}},...[{role:'reviewer'},{active:false},{revoked:true},
    {principal_deleted:true},{principal_status:'active'},{bootstrap_principal:false}].map(membership=>({membership}))]){
    const {calls,request}=fixture(change);
    assert.equal((await request(health)).status,403);
    assert.deepEqual(calls,['admin']);
  }
});
test('wrong primary, login, read mode or backend failure yields sanitized unavailability',async()=>{
  for(const session of [{database_name:'other'},{current_user:'other'},{session_user:'other'},
    {transaction_read_only:'off'},{branch_primary:false},null]){
    const {calls,request}=fixture({session,fail:!session});
    const res=await request(health);
    assert.equal(res.status,503);
    assert.deepEqual(await res.json(),{error:'owner_read_unavailable',correlationId:res.headers.get('x-correlation-id')});
    assert.deepEqual(calls,['admin']);
  }
});
