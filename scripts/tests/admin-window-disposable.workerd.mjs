import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { generateKeyPair, exportJWK, SignJWT } from 'jose';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';

const require = createRequire(new URL('../../node_modules/wrangler/package.json', import.meta.url));
const {build} = require('esbuild');
const targetScript = await readFile(new URL('./fixtures/admin-window/target.mjs',import.meta.url),'utf8');
const built = await build({ entryPoints:['scripts/tests/fixtures/admin-window/gateway.mjs'], bundle:true,
  write:false, platform:'browser', format:'esm', target:'es2022' });
const keys = await generateKeyPair('RS256');
const start = Math.floor(Date.now()/1000) - 1;
const a='00000000-0000-4000-8000-000000000001', b='00000000-0000-4000-8000-000000000002';
const origin='https://fixture.example.invalid', name='lythaus-diag-1243-target', run='disposable-fixture';
const header='Cloudflare-Workers-Version-Overrides', value=name+'="'+b+'"';
const jwks=JSON.stringify({keys:[{...await exportJWK(keys.publicKey),kid:'local'}]});
const common={modules:true,compatibilityDate:'2026-08-01',outboundService:()=>new Response(null,{status:403})};
function target(id,kind) {
  return {...common,name:kind,script:targetScript,bindings:{KIND:kind,RUN_ID:run,WORKER_VERSION:{id}}};
}
function options(split) {
  // workerd runs the actual Workers and service bindings. Only the Cloudflare
  // deployment picker is supplied by this local test; weights are provider state.
  const picker={...common,name:'picker',serviceBindings: split ? {A:'ordinary',B:'diagnostic'} : {A:'ordinary'},
    script:`export default { fetch(req, env) {
      return (env.B && req.headers.get('${header}') === '${value}' ? env.B : env.A).fetch(req);
    } };`};
  const front={...common,name:'entry',script:built.outputFiles[0].text,serviceBindings:{TARGET:'picker'},
    durableObjects:{PERMIT:{className:'TrialPermit',useSQLite:true}},
    bindings:{ORIGIN:origin,START:start,END:start+300,TARGET_NAME:name,CANDIDATE:b,RUN_ID:run,FIXTURE_JWKS:jwks}};
  return convertV4MiniflareOptions({workers:[front,picker,target(a,'ordinary'),...(split?[target(b,'diagnostic')]:[])]});
}
function signed(sub='synthetic-owner',aud='fixture-window') {
  return new SignJWT({type:'app',email:'owner@example.invalid',sub})
    .setProtectedHeader({alg:'RS256',kid:'local'}).setIssuer('https://fixture.cloudflareaccess.com')
    .setAudience(aud).setIssuedAt().setExpirationTime(start+295).sign(keys.privateKey);
}
test('disposable Worker selection, replay denial, fallback and removal', {timeout:60000}, async () => {
  const mf=new Miniflare(options(false));
  const request=(path,headers={})=>mf.dispatchFetch(origin+path,{headers,redirect:'manual'});
  try {
    assert.equal((await (await request('/ordinary')).json()).version,a);
    await mf.setOptions(options(true));
    const owner={'x-disposable-signed-identity':await signed()};
    for(const headers of [{},{[header]:value},{...owner,[header]:value}]){
      assert.equal((await (await request('/ordinary',headers)).json()).version,a);
    }
    for(const headers of [{},{...owner,[header]:value},{'cf-access-jwt-assertion':await signed()},
      {'x-disposable-signed-identity':await signed('other')},
      {'x-disposable-signed-identity':await signed('synthetic-owner','wrong')}]){
      assert.equal((await request('/trial',headers)).status,403);
    }
    const pair=await Promise.all([request('/trial',owner),request('/trial',owner)]);
    assert.deepEqual(pair.map(r=>r.status).sort(),[200,403]);
    assert.deepEqual(await pair.find(r=>r.status===200).json(),{kind:'diagnostic',version:b,run});
    assert.equal((await request('/trial',owner)).status,403);
    await mf.setOptions(options(false));
    // The private picker now has only A even when the request asks it for the removed B.
    const restored=await mf.getWorker('picker');
    assert.equal((await (await restored.fetch('https://fixture.internal/health',{headers:{[header]:value}})).json()).version,a);
    await assert.rejects(()=>mf.getWorker('diagnostic'));
    assert.equal((await (await request('/ordinary',{[header]:value})).json()).version,a);
    assert.equal((await request('/trial',owner)).status,403);
  } finally {await mf.dispose();}
});
