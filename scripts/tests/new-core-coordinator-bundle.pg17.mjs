import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import test from 'node:test';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import pg from 'pg';
import { encryptField, uuidv7 } from '@lythaus/security';
import { buildCoordinatorModule } from './fixtures/new-core-coordinator-bundle.mjs';

test('packaged v3 coordinator verifies a signed request and expires only its own synthetic ledger row through Hyperdrive', async t => {
  const source = process.env.COORDINATOR_V3_FIXTURE;
  const require = createRequire(join(source,'package.json'));
  const { Miniflare, convertV4MiniflareOptions } = createRequire(require.resolve('wrangler/package.json'))('miniflare');
  const {bytes,config,receipt} = await buildCoordinatorModule('candidate',source);
  const local = new URL(process.env.PLANETSCALE_PG17_TEST_DATABASE_URL);
  assert.equal(local.hostname,'127.0.0.1');
  assert.equal(local.pathname,'/lythaus_auth_test_erasure');
  assert.equal(local.username,'postgres');
  const root = new pg.Client({connectionString:local.href});
  await root.connect();
  t.after(() => root.end());
  const {rows:[target]} = await root.query("SELECT current_setting('cluster_name')='disposable-erasure' AND current_setting('server_version_num')::int/10000=17 AS ok");
  assert.equal(target.ok,true);
  const login = JSON.parse(process.env.ERASURE_FIXTURE_LOGINS).lythaus_auth_acceptance;
  assert.equal(login.user,'fixture_v3_coordinator');
  local.username=login.user; local.password=login.password;
  const issuer = 'https://access.fixture.invalid';
  const pair = await generateKeyPair('RS256',{extractable:true});
  const jwk = {...await exportJWK(pair.publicKey),kid:'fixture',alg:'RS256',use:'sig'};
  const key = randomBytes(32).toString('base64');
  const release = '2961ad91f9ad62ff3276f87195b0a7a821b559e1';
  const sourceSha = '7f87794ba454f270bda5257b8af76b1f6c4a7013';
  const context = await encryptField(JSON.stringify({context:'c'.repeat(48),releaseSha:release,candidateSourceSha:sourceSha}),key,'v1');
  const expired = uuidv7(), other = uuidv7(), version = uuidv7();
  for (const id of [expired,other]) {
    await root.query(`INSERT INTO system.production_auth_acceptance_runs
      (id,release_sha,candidate_worker,candidate_version,candidate_uploaded_at,candidate_staged_at,created_at,expires_at,
      context_lookup_hmac,context_ciphertext,context_encryption_key_version,primary_email_ciphertext,
      primary_email_encryption_key_version,primary_email_lookup_hmac,resend_email_ciphertext,resend_email_encryption_key_version,resend_email_lookup_hmac)
      VALUES ($1,$2,'lythaus-public-api-development',$3,now()-interval '3 hours',now()-interval '2 hours',now()-interval '1 hour',
      now()-interval '1 minute',$4,$5,'v1','fixture','v1',$6,'fixture','v1',$7)`,
    [id,release,id===expired ? version : uuidv7(),randomBytes(32),context.ciphertext,randomBytes(32),randomBytes(32)]);
  }
  let keysRead=0,otherFetches=0;
  const worker = new Miniflare(convertV4MiniflareOptions({host:'127.0.0.1',workers:[{name:'coordinator',modules:true,
    script:bytes.toString('utf8'),compatibilityDate:config.compatibility_date,compatibilityFlags:config.compatibility_flags,
    hyperdrives:{DB_ADMIN_FRESH:local.href},bindings:{ACCESS_TEAM_DOMAIN:'access.fixture.invalid',ACCESS_AUDIENCES:'fixture-human',
      ACCESS_JWKS_URL:issuer+'/keys',AUTH_ACCEPTANCE_STATE_ENCRYPTION_KEY_V1:key},outboundService:request=>{
      if (request.url===issuer+'/keys' && request.method==='GET') {keysRead++;return Response.json({keys:[jwk]});}
      otherFetches++;return new Response(null,{status:403});
    }}]}));
  t.after(() => worker.dispose());
  const handler = await worker.getWorker('coordinator');
  const url = 'https://admin.fixture.invalid/api/admin/production-auth-acceptance/runs/'+expired;
  const fetchSummary = assertion => handler.fetch(url,{headers:assertion ? {'cf-access-jwt-assertion':assertion} : {}});
  const status = async id => (await root.query('SELECT status FROM system.production_auth_acceptance_runs WHERE id=$1',[id])).rows[0].status;
  const sign = audience => new SignJWT({sub:'fixture-person',type:'app',email:'operator@example.invalid'})
    .setProtectedHeader({alg:'RS256',kid:'fixture'}).setIssuer(issuer).setAudience(audience).setExpirationTime('5m').sign(pair.privateKey);
  assert.equal((await fetchSummary()).status,401);
  assert.equal((await fetchSummary(await sign('other-app'))).status,401);
  assert.equal(await status(expired),'pending');
  const response = await fetchSummary(await sign('fixture-human'));
  assert.equal(response.status,200);
  assert.equal(response.headers.get('cache-control'),'no-store');
  assert.equal(response.headers.get('x-content-type-options'),'nosniff');
  const summary = await response.json();
  assert.equal(summary.acceptanceRunId,expired);
  assert.equal(summary.status,'expired');
  assert.equal(summary.candidate.workerVersionId,version);
  assert.equal(summary.candidate.sourceReleaseSha,sourceSha);
  assert.deepEqual(summary.emailLifecycle,[]);
  assert.equal(await status(expired),'expired');
  assert.equal(await status(other),'pending');
  assert.ok(keysRead>0);
  assert.equal(otherFetches,0);
  t.diagnostic(JSON.stringify(receipt));
});
