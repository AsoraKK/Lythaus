import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {digest} from '../recovery/native-integrity.mjs';
import {approved,consumers,predecessor,recipient,replacement} from '../ci/new-core-access-handoff.mjs';
import {authorizedArtifact,openEnvelope} from '../ci/new-core-access-install.mjs';
import {accountForRotation} from '../ci/new-core-owner-review.mjs';

const user={id:211295889},main='b'.repeat(40),id=826;
const now=Date.now(),iso=delta=>new Date(now+delta).toISOString();
const path='.github/workflows/cloudflare-rotate-lythaus-access-credentials.yml';
const run={id,head_sha:main,head_branch:'main',path,repository:{id:1010752912},
  actor:user,triggering_actor:user,run_attempt:1,event:'workflow_dispatch',status:'completed',
  conclusion:'success',updated_at:iso(-2000),created_at:iso(-50000)};
const previous={name:'CF_ACCESS_CLIENT_SECRET',updated_at:'2026-08-23T20:20:45Z'};
const reviews=[{user,state:'approved',comment:'Replace Access secret '+id+' '+main,environments:[{name:'production',id:18972418184}]}];
const artifact={id:222,name:'sealed-access-'+id,expired:false,workflow_run:{id,head_sha:main,repository_id:1010752912}};
const artifacts={total_count:1,artifacts:[artifact]};

test('only one review on the protected first attempt can hand off the pinned secret',async()=>{
  const env={GITHUB_JOB:'owner_handoff',GITHUB_WORKFLOW_SHA:main,GITHUB_SHA:main,GITHUB_RUN_ID:String(id),
    GITHUB_REPOSITORY:'AsoraKK/Lythaus',GITHUB_WORKFLOW_REF:'AsoraKK/Lythaus/'+path+'@refs/heads/main'};
  const read=async p=>p.startsWith('/git/')?{object:{sha:main}}:{...run,status:'in_progress'};
  const gate=async args=>{
    assert.equal(args.approvalComment,reviews[0].comment);
    assert.ok(args.requireApproval && args.environmentId===18972418184);
    return {existing_owner_review_gate_verified:true,owner_approval_recorded:true};
  };
  await approved(env,read,gate);
  await assert.rejects(approved({...env,GITHUB_JOB:'rotate'},read,gate));
  await assert.rejects(approved(env,read,async()=>({})));
  const verify=patch=>authorizedArtifact({run,reviews,artifacts,id,main,previous,now,...patch});
  assert.equal(verify({}),artifact);
  for(const patch of [{id:id+1},{now:now+1800000},{reviews:[]},{reviews:[{...reviews[0],comment:''}]},
    {main:'a'.repeat(40)},{run:{...run,run_attempt:2}},{previous:{...previous,updated_at:iso(-100)}},
    {artifacts:{...artifacts,total_count:2}},{artifacts:{...artifacts,artifacts:[{...artifact,expired:true}]}}])
    assert.throws(()=>verify(patch));
  assert.throws(()=>recipient('different:'+randomBytes(32).toString('base64')));
});

test('sealed body is bound to the downloaded archive with no extra contents',()=>{
  const python=process.platform==='win32'?'python':'python3';
  const make=value=>execFileSync(python,['-I','-c',`import sys,io,zipfile
b=io.BytesIO()
with zipfile.ZipFile(b,'w') as z: z.writestr('access-sealed.json',sys.stdin.buffer.read())
sys.stdout.buffer.write(b.getvalue())`],{input:JSON.stringify(value)});
  const pin=b=>({digest:'sha256:'+createHash('sha256').update(b).digest('hex')});
  const body={key_id:'public',encrypted_value:randomBytes(112).toString('base64')};
  const good=make(body),bad=make({...body,third:true});
  assert.deepEqual(openEnvelope(good,pin(good),python),body);
  assert.throws(()=>openEnvelope(bad,pin(good),python));
  assert.throws(()=>openEnvelope(bad,pin(bad),python));
});

test('only the two existing application consumers may reference the principal',async()=>{
  const token={id:randomUUID(),client_id:randomUUID()};
  const apps=['2d440b64-6cde-48d7-b3cb-132129ee036f','fa6906cc-3daf-4beb-82b5-143e708eca0d'].map(id=>({id}));
  const policy={decision:'non_identity',include:[{service_token:{token_id:token.id}}]};
  const saved=['24697f74-8f21-4d76-a1dd-bc49455e1cd7','4e0100ba-4c51-476f-aaa3-5d34af7685ad'].map(id=>({...policy,id,app_count:0}));
  const read=async(_,p)=>p.includes('/groups')?[]:p.includes('/apps/')?[policy]:saved;
  await consumers(read,apps,token);
  await assert.rejects(consumers(read,apps.slice(1),token));
  await assert.rejects(consumers(read,[...apps,{id:randomUUID()}],token));
  await assert.rejects(consumers(read,[{...apps[0],scim_config:{client:token.client_id}},apps[1]],token));
  saved[0].app_count=1;
  await assert.rejects(consumers(read,apps,token));
});

test('reject a changed principal, overlap, replay or an unrelated Cloudflare write',()=>{
  const t={id:randomUUID(),client_id:randomUUID(),expires_at:iso(300000),enabled:true};
  const changed={...t,updated_at:iso(-1000),client_secret_version:21,previous_client_secret_expires_at:iso(-1000)};
  replacement(t,changed,now-2000,now);
  for(const patch of [{enabled:false},{client_secret_version:20},{id:randomUUID()},{client_id:randomUUID()},
    {expires_at:iso(400000)},{previous_client_secret_expires_at:iso(1000)},{previous_client_secret_expires_at:null}])
    assert.throws(()=>replacement(t,{...changed,...patch},now-2000,now));
  assert.throws(()=>predecessor(changed));
  const row={resource:{type:'service_tokens.rotate',id:t.id},id:randomUUID(),
    action:{time:iso(-1000),type:'create',result:'success'},raw:{method:'POST',uri:'/unrelated'}};
  const rotation={start:now-2000,end:now,digest:digest([row.id,row.action.time,t.id])};
  for (const rows of [[],[row],[row,row]]) assert.throws(()=>accountForRotation(rows,rotation));
  const source=readFileSync('scripts/ci/new-core-access-handoff.mjs','utf8');
  assert.doesNotMatch(source,/method:'(?:PUT|DELETE|PATCH)'|console\.log\(result|console\.log\(env/);
  assert.equal((source.match(/method:'POST'/g)??[]).length,1);
});
