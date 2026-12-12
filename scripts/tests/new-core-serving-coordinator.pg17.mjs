import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import pg from 'pg';
import { decryptField, encryptField, hashAuthToken, hmacLookup, uuidv7 } from '@lythaus/security';
import { fixtureHost, localFixtureDns } from '../../packages/db/tests/transaction-socket-fixture.mjs';

const pubSha='2961ad91f9ad62ff3276f87195b0a7a821b559e1', coordSha='7f87794ba454f270bda5257b8af76b1f6c4a7013';
const contract=JSON.parse(readFileSync(new URL('../../database/planetscale/verification/production-admin-reviewed-columns.json',import.meta.url)));
function checkouts() {
  const pub=process.env.SERVING_PUBLIC_WORKTREE, coord=process.env.SERVING_COORDINATOR_CANDIDATE;
  assert.ok(pub && coord && resolve(pub)!==resolve(coord));
  const git=(dir,...args)=>execFileSync('git',['-C',dir,...args],{encoding:'utf8'}).trim();
  assert.equal(git(pub,'rev-parse','HEAD'),pubSha); assert.equal(git(pub,'status','--porcelain'),'');
  assert.equal(git(coord,'rev-parse','HEAD'),coordSha);
  const pins={
    'apps/lythaus-auth-acceptance-coordinator/src/index.ts':'c130b0d851cfa4cbab60084072d480fce4462618',
    'apps/lythaus-auth-acceptance-coordinator/src/email-landing.ts':'1084ac2ef058c761e09bfb6e37fed35660288b19',
    'packages/contracts/src/acceptance-context.ts':'3bae0c0087bc261ec89d98d1ca30b8bd7f23d951',
    'packages/contracts/src/password-policy.ts':'d8ad9ad3fba1135e78b19842e237a7b927b72863',
  };
  const changed=[git(coord,'diff','--name-only','HEAD'),git(coord,'ls-files','--others','--exclude-standard')].filter(Boolean).join('\n').split(/\r?\n/).sort();
  assert.deepEqual(changed,Object.keys(pins).sort());
  for(const [path,blob] of Object.entries(pins)) assert.equal(git(coord,'hash-object','--path='+path,path),blob);
  const load=(dir,file)=>import(pathToFileURL(resolve(dir,file)).href).then(m=>m.default);
  return Promise.all([load(pub,'apps/lythaus-public-api/src/index.ts'),load(coord,'apps/lythaus-auth-acceptance-coordinator/src/index.ts')]);
}

test('exact serving Public and proposed coordinator complete synthetic challenges through separate scoped logins',async t=>{
  const [publicApi,coordinator]=await checkouts();
  const url=new URL(process.env.PLANETSCALE_PG17_TEST_DATABASE_URL);
  assert.equal(url.hostname,'127.0.0.1');assert.equal(url.pathname,'/lythaus_auth_test_erasure');
  const root=new pg.Client({connectionString:url.href});await root.connect();t.after(()=>root.end());
  assert.deepEqual((await root.query("SELECT current_setting('cluster_name') AS marker,current_setting('server_version_num')::int/10000 AS major")).rows,
    [{marker:'disposable-erasure',major:17}]);
  const restoreDns=localFixtureDns();t.after(restoreDns);
  const secret=()=>randomBytes(32).toString('base64'), hex=()=>randomBytes(32).toString('hex');
  const password=hex(), login='fixture_coordinator_completion', adminLogin='fixture_human_admin';
  await root.query("CREATE ROLE "+login+" LOGIN NOINHERIT PASSWORD '"+password+"'");
  const adminPassword=hex();
  await root.query("CREATE ROLE "+adminLogin+" LOGIN NOINHERIT PASSWORD '"+adminPassword+"'");
  await root.query('GRANT USAGE ON SCHEMA identity,system,moderation TO '+adminLogin);
  await root.query('GRANT USAGE ON SCHEMA system TO '+login);
  async function grant(recipient,relations) {
    for(const [table,verbs] of Object.entries(relations)) for(const [verb,cols] of Object.entries(verbs)) {
      assert.match(table,/^[a-z_]+\.[a-z_]+$/);assert.ok(['SELECT','UPDATE','INSERT'].includes(verb));
      assert.ok(cols.every(c=>/^[a-z_]+$/.test(c)));
      await root.query('GRANT '+verb+' ('+cols.join(',')+') ON '+table+' TO '+recipient);
    }
  }
  await grant(adminLogin,contract.initialAdminOnly);
  const binding=(user,pass)=>{const u=new URL(url);u.hostname=fixtureHost;u.username=user;u.password=pass;u.searchParams.set('sslmode','disable');return {connectionString:u.href};};
  const runtime=JSON.parse(process.env.ERASURE_FIXTURE_LOGINS).lythaus_runtime;
  const version=uuidv7(), readiness=hex(), encryption=secret(), hmac=secret(), rootOrigin='https://admin.lythaus.co';
  const apiOrigin='https://api.fixture.invalid', base=rootOrigin+'/api/admin/production-auth-acceptance', issuer='https://access.fixture.invalid';
  const publicEnv={WORKER_VERSION:{id:version,tag:pubSha},EXPECTED_HOSTNAMES:'api.fixture.invalid',CORS_ALLOWED_ORIGINS:rootOrigin,
    DB_APP_FRESH:binding(runtime.user,runtime.password),DATABASE_READINESS_TOKEN:readiness,AUTH_PASSWORD_PEPPER_V1:secret(),
    PII_ENCRYPTION_KEY_V1:encryption,PII_HMAC_KEY_V1:hmac,TRANSACTIONAL_EMAIL_ENCRYPTION_KEY_V1:secret(),JWT_PRIVATE_KEY:'fixture-unused',JWT_KEY_ID:'fixture'};
  const coordEnv={WORKER_VERSION:{id:uuidv7(),tag:coordSha},ACCESS_TEAM_DOMAIN:'access.fixture.invalid',ACCESS_AUDIENCES:'fixture-human',ACCESS_JWKS_URL:issuer+'/keys',
    DB_ADMIN_FRESH:binding(login,password),DATABASE_READINESS_TOKEN:readiness,AUTH_ACCEPTANCE_STATE_ENCRYPTION_KEY_V1:secret(),
    AUTH_ACCEPTANCE_EMAIL_BASE:'fixture@example.invalid',AUTH_ACCEPTANCE_PUBLIC_API_URL:apiOrigin,AUTH_ACCEPTANCE_ROUTE_BASE_URL:rootOrigin};
  const pair=await generateKeyPair('RS256',{extractable:true});
  const jwk={...await exportJWK(pair.publicKey),alg:'RS256',kid:'fixture',use:'sig'};
  const signed=await new SignJWT({sub:'synthetic-owner'}).setProtectedHeader({alg:'RS256',kid:'fixture'}).setIssuer(issuer)
    .setAudience('fixture-human').setExpirationTime('5m').sign(pair.privateKey);
  let failPostRead=false, observation=0;
  const previous=globalThis.fetch;
  globalThis.fetch=async (address,init)=>{
    const u=new URL(typeof address==='string'||address instanceof URL?address:address.url);
    if(u.href===issuer+'/keys')return Response.json({keys:[jwk]});
    if(u.origin==='https://api.pwnedpasswords.com' && /^\/range\/[A-F0-9]{5}$/.test(u.pathname))return new Response('0'.repeat(35)+':0');
    assert.equal(u.origin,apiOrigin);
    const result=await publicApi.fetch(new Request(u,init),publicEnv);
    if(u.pathname.endsWith('/challenge-observation') && ++observation===2 && failPostRead) {
      return new Response('{}',{status:503,headers:result.headers});
    }
    return result;
  };
  t.after(()=>{globalThis.fetch=previous;});
  const now=new Date().toISOString();
  const create=(releaseSha=pubSha,env=coordEnv)=>coordinator.fetch(new Request(base+'/runs',{method:'POST',headers:{'content-type':'application/json','x-lythaus-readiness-token':readiness},
    body:JSON.stringify({releaseSha,candidateSourceSha:pubSha,candidateWorker:'lythaus-public-api-development',candidateVersion:version,
      candidateUploadedAt:now,candidateStagedAt:now})}),env);
  await assert.rejects(create,e=>e.code==='42501');
  const runs='system.production_auth_acceptance_runs', eventsTable='system.production_auth_acceptance_events';
  await grant(login,{
    [runs]:{SELECT:contract.relations[runs].SELECT,INSERT:contract.relations[runs].INSERT,UPDATE:['status']},
    [eventsTable]:{INSERT:contract.relations[eventsTable].INSERT,SELECT:['run_id','event_type']},
  });
  await assert.rejects(()=>create(pubSha,{...coordEnv,DB_ADMIN_FRESH:binding(adminLogin,adminPassword)}),e=>e.code==='42501');
  const separateUrl=new URL(url);separateUrl.username=login;separateUrl.password=password;
  const scoped=new pg.Client({connectionString:separateUrl.href});
  await scoped.connect();
  try {
    assert.equal((await scoped.query('SELECT session_user')).rows[0].session_user,login);
    for (const statement of [
      'SELECT id FROM identity.admin_memberships LIMIT 0',
      'SELECT token_hash FROM identity.email_verification_tokens LIMIT 0',
      'SELECT token_hash FROM identity.password_reset_tokens LIMIT 0',
      'SELECT id FROM system.transactional_email_outbox LIMIT 0',
      'DELETE FROM system.production_auth_acceptance_events WHERE false',
      'SET ROLE '+adminLogin,
    ]) await assert.rejects(()=>scoped.query(statement),e=>e.code==='42501');
  } finally {await scoped.end();}
  for(const table of ['identity.email_verification_tokens','identity.password_reset_tokens']) {
    const result=await root.query("SELECT has_column_privilege($1,$2,'token_hash','SELECT') AS allowed",[login,table]);
    assert.equal(result.rows[0].allowed,false);
  }
  async function newRun(releaseSha) {
    const r=await create(releaseSha);assert.equal(r.status,201);
    const {acceptanceRunId:id}=await r.json();
    const {rows:[record]}=await root.query("SELECT context_ciphertext,context_encryption_key_version FROM system.production_auth_acceptance_runs WHERE id=$1",[id]);
    const context=JSON.parse(await decryptField({ciphertext:record.context_ciphertext,encryptionKeyVersion:record.context_encryption_key_version},
      coordEnv.AUTH_ACCEPTANCE_STATE_ENCRYPTION_KEY_V1)).context;
    return {id,context};
  }
  const run=await newRun(pubSha), other=await newRun('c'.repeat(40));
  const user=uuidv7(), resendUser=uuidv7(), chosen='Fixture-only '+hex();
  async function seedUser(id) {
    const email='fixture-'+id+'@example.invalid', encrypted=await encryptField(email,encryption,'v1');
    await root.query("INSERT INTO identity.users(id,status,is_production_acceptance) VALUES($1,'active',true)",[id]);
    await root.query("INSERT INTO identity.contact_emails(user_id,email_ciphertext,email_lookup_hmac,encryption_key_version,source_provider,verified_at) VALUES ($1,convert_to($2,'utf8'),decode($3,'base64'),'v1','email',now())",
      [id,encrypted.ciphertext,hmacLookup(email,hmac)]);
  }
  await seedUser(user);await seedUser(resendUser);
  async function seed(flow) {
    const purpose=flow==='reset'?'password_reset':'verification',table=purpose==='password_reset'?'password_reset_tokens':'email_verification_tokens';
    const column={initial:'initial_verification_challenge_id',resend:'resend_verification_challenge_id',reset:'password_reset_challenge_id'}[flow];
    const userId=flow==='resend'?resendUser:user,id=uuidv7(),token=hex();
    await root.query('INSERT INTO identity.'+table+"(id,user_id,token_hash,expires_at) VALUES($1,$2,decode($3,'base64'),now()+interval '2 hours')",[id,userId,hashAuthToken(token,purpose)]);
    await root.query('UPDATE system.production_auth_acceptance_runs SET '+column+'=$2, primary_user_id=$3,resend_fixture_user_id=$4 WHERE id=$1',[run.id,id,user,resendUser]);
    await root.query("INSERT INTO system.transactional_email_outbox(id,user_id,purpose,challenge_id,template_version,correlation_id,state,provider,provider_message_id,accepted_at,delivered_at,acceptance_run_id) VALUES($1,$2,$3,$4,'fixture',$5,'delivered','cloudflare-email',$5,now(),now(),$6)",
      [uuidv7(),userId,purpose,id,uuidv7(),run.id]);
    return {id,token,purpose};
  }
  const form=(challenge,owner=run,access=signed,origin=rootOrigin)=>{
    const f=new FormData();for(const [k,v] of Object.entries({context:owner.context,token:challenge.token,purpose:challenge.purpose,password:chosen,passwordConfirmation:chosen}))f.set(k,v);
    return coordinator.fetch(new Request(base+'/email/complete',{method:'POST',headers:{origin,...(access?{'cf-access-jwt-assertion':access}:{})},body:f}),coordEnv);
  };
  const events=async id=>Number((await root.query('SELECT count(*)::int AS n FROM system.production_auth_acceptance_events WHERE run_id=$1',[id])).rows[0].n);
  const check=async (response,status,code)=>{
    assert.equal(response.status,status);
    if(code)assert.equal((await response.json()).error?.code,code);
    else assert.match(await response.text(),/Completed\. Return to the Keeper/);
  };
  const first=await seed('initial');
  const {chromium}=createRequire(resolve(process.env.SERVING_PUBLIC_WORKTREE,'package.json'))('playwright');
  const browser=await chromium.launch({headless:true,args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']});
  try {
    const page=await browser.newPage({serviceWorkers:'block'});
    await page.route('**/*',async route=>{
      if(route.request().url()!==base+'/email' || route.request().method()!=='GET')return route.abort();
      const landing=await coordinator.fetch(new Request(base+'/email'),coordEnv);
      await route.fulfill({status:landing.status,headers:Object.fromEntries(landing.headers),body:await landing.text()});
    });
    const fragment=new URLSearchParams({context:run.context,token:first.token,purpose:first.purpose});
    await page.goto(base+'/email#'+fragment);
    assert.ok(page.url()===base+'/email','landing clears the transient fragment');
    assert.ok(await page.locator('input[name=context]').inputValue()===run.context);
    assert.ok(await page.locator('input[name=token]').inputValue()===first.token);
    assert.ok(await page.locator('input[name=passwordConfirmation]').isVisible());
    assert.equal(await events(run.id),0);
  } finally {await browser.close();}
  await check(await form(first,run,''),401,'access_required');
  await check(await form(first,run,signed,'https://other.fixture.invalid'),400,'acceptance_origin_invalid');
  await check(await form(first,other),502,'acceptance_delivery_not_ready');
  await root.query("UPDATE system.transactional_email_outbox SET delivered_at=NULL WHERE challenge_id=$1",[first.id]);
  await check(await form(first),502,'acceptance_delivery_not_ready');
  assert.equal(await events(run.id),0);assert.equal(await events(other.id),0);
  await root.query("UPDATE system.transactional_email_outbox SET delivered_at=now() WHERE challenge_id=$1",[first.id]);
  observation=0;failPostRead=true;
  await check(await form(first),400,'acceptance_challenge_state_invalid');
  assert.equal(await events(run.id),0);
  const consumed=await root.query('SELECT consumed_at IS NOT NULL AS done FROM identity.email_verification_tokens WHERE id=$1',[first.id]);
  assert.equal(consumed.rows[0].done,true);
  failPostRead=false;
  await check(await form(first),200);await check(await form(first),200);
  assert.equal(await events(run.id),2);
  for(const flow of ['resend','reset']) { const challenge=await seed(flow);await check(await form(challenge),200);await check(await form(challenge),200); }
  assert.equal(await events(run.id),6);assert.equal(await events(other.id),0);
});
