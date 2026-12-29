import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import test from 'node:test';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { prepareWorker } from '../private-beta/control.mjs';

const {Miniflare,convertV4MiniflareOptions}=createRequire(new URL('../../node_modules/wrangler/package.json',import.meta.url))('miniflare');
const bundle=new URL('../../node_modules/.private-beta/worker.js',import.meta.url);
const host='https://app.lythaus.co';
const team='test-beta.cloudflareaccess.com';
const issuer='https://'+team;
const audience='b'.repeat(64);
const tag='a'.repeat(40);
const owner='owner@example.invalid';
const invitee='reader@example.invalid';

test('bundled private reader verifies signed Access in workerd and blocks every write route',async()=>{
  const {privateKey,publicKey}=await generateKeyPair('RS256');
  const foreign=await generateKeyPair('RS256');
  const jwk={...await exportJWK(publicKey),kid:'fixture',use:'sig',alg:'RS256'};
  const now=Math.floor(Date.now()/1000);
  const launched=now-30*86400;
  const expiry=now+600;
  const sign=(email,signingKey=privateKey,issued=now,expires=expiry)=>new SignJWT({email,type:'app'})
    .setProtectedHeader({alg:'RS256',kid:jwk.kid}).setIssuer(issuer).setAudience(audience)
    .setSubject('test-reader').setIssuedAt(issued).setExpirationTime(expires).sign(signingKey);
  const prepared=prepareWorker(await readFile(bundle,'utf8'),{
    GITHUB_SHA:tag,LYTHAUS_NEW_CORE_OWNER_EMAIL:owner,BETA_OPERATION:'sync',
  },team,audience,launched*1000,[owner,invitee]);
  const script=Buffer.from(prepared.code,'base64').toString('utf8');
  assert.equal(prepared.count,2);
  assert.equal(Object.hasOwn(prepared,'expiresAt'),false);
  assert.ok(!script.includes(invitee) && !script.includes(owner));

  // Intercept all egress, including jose's real JWKS fetch. No Hyperdrive,
  // Access account, external requests or real session data are used.
  let certificates=0,unexpected=0;
  const outboundService=async request=>{
    if(request.method!=='GET' || request.url!==issuer+'/cdn-cgi/access/certs'
      || ['cookie','authorization','cf-access-jwt-assertion'].some(k=>request.headers.has(k))){
      unexpected++;
      return new Response(null,{status:403});
    }
    certificates++;
    return Response.json({keys:[jwk]});
  };
  const runtime=(name,version)=>({
    name,modules:true,script,outboundService,compatibilityDate:'2026-07-27',compatibilityFlags:['nodejs_compat'],
    bindings:{WORKER_VERSION:{id:randomUUID(),tag:version}},
  });
  const mf=new Miniflare(convertV4MiniflareOptions({workers:[runtime('beta',tag),runtime('wrong-tag','f'.repeat(40))]}));
  try {
    await mf.ready;
    const worker=await mf.getWorker('beta');
    const wrong=await mf.getWorker('wrong-tag');
    const session='/api/beta/session';
    const invite=await sign(invitee);
    const fetchLocal=async(status,{app=worker,token=invite,path=session,method='GET',headers={}}={})=>{
      const response=await app.fetch(host+path,{method,headers:{
        'sec-fetch-site':'same-origin',...(token?{'cf-access-jwt-assertion':token}:{}),...headers,
      }});
      assert.equal(response.status,status);
      assert.equal(response.headers.get('cache-control'),'private, no-store');
      assert.equal(response.headers.get('set-cookie'),null);
      if(status===200) assert.deepEqual(await response.json(),{active:true,expiresAt:new Date(expiry*1000).toISOString()});
      else assert.equal(await response.text(),'');
    };
    await fetchLocal(404,{path:'/api/auth/email',method:'POST'});
    await fetchLocal(404,{path:'/api/posts',method:'POST'});
    await fetchLocal(404,{path:'/api/auth/userinfo'});
    await fetchLocal(403,{app:wrong});
    await fetchLocal(403,{token:null,headers:{cookie:'CF_Authorization='+invite}});
    assert.equal(certificates,0);
    // A fresh session works a month after launch and expires with its own JWT.
    await fetchLocal(200);
    await fetchLocal(200,{token:await sign(owner)});
    await fetchLocal(403,{headers:{'sec-fetch-site':'cross-site'}});
    await fetchLocal(403,{token:await sign('not-invited@example.invalid')});
    await fetchLocal(403,{token:await sign(invitee,foreign.privateKey)});
    await fetchLocal(403,{token:await sign(invitee,privateKey,launched-1)});
    await fetchLocal(403,{token:await sign(invitee,privateKey,now+120)});
    await fetchLocal(403,{token:await sign(invitee,privateKey,now-120,now-1)});
    await fetchLocal(403,{token:await sign(invitee,privateKey,now-120,now+4)});
    await fetchLocal(403,{token:'malformed'});
    await fetchLocal(400,{path:'/api/feed/discover?limit=26'});
    await fetchLocal(503,{path:'/api/feed/discover?limit=25'});
    assert.ok(certificates>0);
    assert.equal(unexpected,0);
  } finally {
    await mf.dispose();
  }
});
