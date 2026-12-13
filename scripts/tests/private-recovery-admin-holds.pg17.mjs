import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { mock, test } from 'node:test';
import pg from 'pg';
import { hmacLookup, uuidv7 } from '@lythaus/security';
import { writeRecoverySource, deleteRecoverySource } from '@lythaus/media/private-recovery';
import * as access from '../../apps/lythaus-admin-api/src/admin-access-runtime-policy.ts';
import { reconcilePrivatePurge } from '../../apps/lythaus-erasure-recovery/src/erasure.ts';
import { fixtureHost, localFixtureDns } from '../../packages/db/tests/transaction-socket-fixture.mjs';
import { recoveryTestServices } from './helpers/private-erasure-service.mjs';

const require = createRequire(import.meta.url);
const {Miniflare,convertV4MiniflareOptions} = createRequire(require.resolve('wrangler/package.json'))('miniflare');
const subject = 'synthetic-privacy-operator';
mock.module(new URL('../../apps/lythaus-admin-api/src/admin-access-runtime-policy.ts',import.meta.url), {
  cache:true, namedExports:{...access, verifiedAccessSubject:async request => {
    if (request.headers.get('cf-access-jwt-assertion') !== 'fixture-only') throw new Error('access_required');
    return subject;
  }},
});
const {default:admin} = await import('../../apps/lythaus-admin-api/src/index.ts');

test('normal Admin hold creation and list report private-copy outcomes across final admission', async t => {
  const db = new URL(process.env.PLANETSCALE_PG17_TEST_DATABASE_URL);
  assert.equal(db.hostname,'127.0.0.1');
  assert.equal(db.pathname,'/lythaus_auth_test_erasure');
  const root = new pg.Client({connectionString:db.href});
  await root.connect();
  t.after(()=>root.end());
  const actor = uuidv7(), hmacKey = randomBytes(32).toString('hex');
  await root.query('INSERT INTO identity.users(id) VALUES($1)',[actor]);
  await root.query("INSERT INTO identity.admin_memberships(user_id,access_subject_hmac,role) VALUES($1,decode($2,'base64'),'privacy_operator')",
    [actor,hmacLookup(subject,hmacKey)]);
  const privacy = JSON.parse(process.env.ERASURE_FIXTURE_LOGINS).lythaus_privacy;
  function binding(url) {
    assert.equal(url.hostname,'127.0.0.1');
    url.hostname=fixtureHost;
    url.searchParams.set('sslmode','disable');
    return {connectionString:url.href};
  }
  const privacyUrl=new URL(db); privacyUrl.username=privacy.user; privacyUrl.password=privacy.password;
  const env={ACCESS_SUBJECT_HMAC_KEY:hmacKey, EXPECTED_HOSTNAMES:'admin.lythaus.co',CORS_ALLOWED_ORIGINS:'https://admin.lythaus.co',
    DB_ADMIN_FRESH:binding(new URL(process.env.ERASURE_ADMIN_TEST_URL)),DB_PRIVACY_FRESH:binding(privacyUrl)};
  const runtime=new Miniflare(convertV4MiniflareOptions({host:'127.0.0.1',modules:true,compatibilityDate:'2026-07-27',
    script:'export default { fetch(){return new Response(null,{status:404})} }',r2Buckets:['ORIGINAL','VAULT'],
    outboundService:()=>{throw new Error('outbound_forbidden');}}));
  t.after(()=>runtime.dispose());
  const original=await runtime.getR2Bucket('ORIGINAL'), vault=await runtime.getR2Bucket('VAULT');
  const restoreDns=localFixtureDns(); t.after(restoreDns);
  const request=(method,body,authenticated=true)=>admin.fetch(new Request('https://admin.lythaus.co/api/admin/privacy/legal-holds',{
    method,headers:{origin:'https://admin.lythaus.co','content-type':'application/json',...(authenticated?{'cf-access-jwt-assertion':'fixture-only'}:{})},
    body:body?JSON.stringify(body):undefined}),env);
  async function place(owner) {
    const response=await request('POST',{subjectId:owner,reason:'Synthetic retention'});
    const body=await response.json();
    assert.equal(response.status,201,JSON.stringify(body));
    assert.equal(body.active,true);
    return body;
  }
  let beforePrivateDelete;
  const checkedVault={get:key=>vault.get(key), head:key=>vault.head(key), put:(...args)=>vault.put(...args),
    delete:async key=>{if(beforePrivateDelete) await beforePrivateDelete(); await vault.delete(key);}};
  const services=recoveryTestServices({exports:original},checkedVault);
  async function removedCopy() {
    const owner=uuidv7(), generation=uuidv7(), key=`exports/${owner}/${generation}/g1.json`;
    await root.query('INSERT INTO identity.users(id) VALUES($1)',[owner]);
    await root.query("INSERT INTO privacy.requests(id,subject_id,request_type) VALUES($1,$2,'export')",[generation,owner]);
    const ref={bucket:'exports',key,subjectId:owner};
    const bytes=Buffer.from([0,255,22,1,201]);
    await writeRecoverySource(services.jobs,ref,bytes,'application/json');
    assert.equal(await deleteRecoverySource(services.jobs,ref),'removed');
    const {rows:[receipt]}=await root.query("UPDATE private_recovery.objects SET removed_at=clock_timestamp()-interval '25 hours' WHERE subject=$1 AND phase='removed' RETURNING id",[owner]);
    return {owner,id:receipt.id,bytes};
  }
  const first=await removedCopy();
  const earlyHold=await place(first.owner);
  assert.deepEqual(earlyHold.recoveryCopies,{protected:1,pending:0,irrecoverable:0});
  assert.equal(await reconcilePrivatePurge(services.maintenance,first.id),'held');
  assert.deepEqual(Buffer.from(await (await vault.get(first.id)).arrayBuffer()),first.bytes);

  const second=await removedCopy();
  let overlapping;
  beforePrivateDelete=async()=>{overlapping=await place(second.owner);};
  assert.equal(await reconcilePrivatePurge(services.maintenance,second.id),'purged');
  assert.deepEqual(overlapping.recoveryCopies,{protected:0,pending:1,irrecoverable:0});
  assert.equal(await vault.head(second.id),null);
  const laterHold=await place(second.owner);
  assert.deepEqual(laterHold.recoveryCopies,{protected:0,pending:0,irrecoverable:1});
  const listed=await request('GET');
  assert.equal(listed.status,200);
  const {items}=await listed.json();
  assert.deepEqual(items.find(h=>h.id===overlapping.id).recoveryCopies,laterHold.recoveryCopies);
  assert.deepEqual(items.find(h=>h.id===earlyHold.id).recoveryCopies,earlyHold.recoveryCopies);
  await root.query('REVOKE EXECUTE ON FUNCTION privacy.erasure_hold_recovery_status(uuid) FROM lythaus_privacy');
  try {
    const unavailable = await place(first.owner);
    assert.equal(unavailable.recoveryCopies, null);
    const stillActive = await root.query('SELECT active FROM privacy.legal_holds WHERE id=$1', [unavailable.id]);
    assert.equal(stillActive.rows[0]?.active, true);
  } finally {
    await root.query('GRANT EXECUTE ON FUNCTION privacy.erasure_hold_recovery_status(uuid) TO lythaus_privacy');
  }
  const denied=await request('GET',undefined,false);
  assert.ok([401,403].includes(denied.status));
});
