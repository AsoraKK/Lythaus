import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { assertClean, stagingConfigs } from './new-core-release-guard.mjs';
import { checkRestrictedModule, restrictedServices } from './new-core-restricted-build.mjs';

const mapping = {};
for (const [i,config] of stagingConfigs().entries()) {
  const dir = resolve(mkdtempSync('node_modules/.stage-'));
  const path = 'apps/' + config.name.replace(/-development$/, '') + '/wrangler.jsonc';
  const entry=restrictedServices[i];
  execFileSync(process.execPath, ['node_modules/wrangler/bin/wrangler.js','deploy',resolve('scripts/owner-check/'+entry+'.mjs'),'--dry-run','--config',path,'--outdir',dir],
    {env:{...process.env, WRANGLER_SEND_METRICS:'false', CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV:'false'}});
  const name = entry+'.js';
  if (readdirSync(dir).some(f=>![name,name+'.map','README.md'].includes(f))) throw Error('unexpected_output');
  const js = readFileSync(dir+'/'+name,'utf8').replace(/^\/\/# sourceMappingURL=.*$/gm,'');
  assertClean(js);
  checkRestrictedModule(i,js);
  if (!js || js.includes('CLOUDFLARE_API_TOKEN')) throw Error('unsafe_module');
  mapping[config.name] = Buffer.from(js).toString('base64');
}
const bytes=JSON.stringify(mapping);
if (process.argv.includes('--check')) {
  const {freshKeys,prepare,stagedSettings,verifyRestrictedSet}=await import('./new-core-candidates.mjs');
  const sha='a'.repeat(40), ownerPin='d'.repeat(64);
  const sitekey='A'.repeat(26);
  const keys=await freshKeys({CODEX_TEST_EMAIL:'first@example.org',CODEX_TEST_SECONDARY_EMAIL:'other@example.net',
    DATABASE_READINESS_TOKEN:'fixture-only'}, {name:'Lythaus Website Waitlist',mode:'managed',sitekey,
    secret:'fixture-only',domains:['admin.lythaus.co','app.lythaus.co','lythaus.co','www.lythaus.co']});
  const access={ACCESS_AUDIENCES:'b'.repeat(64)+','+'c'.repeat(64),ACCESS_TEAM_DOMAIN:'fixture.cloudflareaccess.com',
    ACCESS_JWKS_URL:'https://fixture.cloudflareaccess.com/cdn-cgi/access/certs'};
  const items=prepare({modules:mapping,sha,runId:'123',sitekey,access:{...access,OWNER_APPLICATION_AUDIENCE:'e'.repeat(64)},
    keys,ownerPin,mailboxProofDigest:'f'.repeat(64)});
  const data=items.map(item=>({...item.payload,bindings:item.expected,id:randomUUID(),urls:[]}));
  const {verifyVersionCredentials}=await import('./verify-scoped-worker-secret-bindings.mjs');
  const {throws,deepStrictEqual,strictEqual}=await import('node:assert/strict');
  const {inheritVersion}=await import('./new-core-forward-stage.mjs');
  for (const [i,v] of data.entries()) {
    const wrong=i===1?v.bindings.filter(b=>b.name!=='OWNER_PIN'):[...v.bindings,{name:'OWNER_PIN',type:'secret_text'}];
    throws(()=>verifyVersionCredentials(Object.keys(mapping)[i],wrong,{exactSecrets:true,ownerApplication:true}),/credential/);
    const disallowed=['DATABASE_READINESS_TOKEN','DATABASE_READINESS_TOKEN','PII_ENCRYPTION_KEY_V1','AUTH_ACCEPTANCE_EMAIL_BASE'][i];
    throws(()=>verifyVersionCredentials(Object.keys(mapping)[i],[...v.bindings,{name:disallowed,type:'secret_text'}],
      {exactSecrets:true,ownerApplication:true}),/credential/);
  }
  const versions=Object.fromEntries(restrictedServices.map((key,i)=>[key,data[i].id]));
  const candidates=data.map((v,i)=>({id:v.id,workerId:items[i].p.id,settings:stagedSettings(v),
    module:createHash('sha256').update(Buffer.from(v.modules[0].content_base64,'base64')).digest('hex')}));
  await verifyRestrictedSet(async key=>data[Number(key.at(-1))],
    {application:true,sha,ownerPin,versions,candidates,restrictedStageRunId:123});
  const {bindingsFor}=await import('./new-core-owner-placement.mjs');
  for(const [i,v] of data.entries()) {
    const name=Object.keys(mapping)[i];
    const next=inheritVersion(i,v,candidates[i],mapping[name],'b'.repeat(40),'456',{ownerPin});
    deepStrictEqual(next.expected,v.bindings);
    deepStrictEqual(next.payload.bindings.filter(b=>b.type==='inherit'),
      v.bindings.filter(b=>b.type==='secret_text' && b.name!=='OWNER_PIN')
        .map(b=>({name:b.name,type:'inherit',version_id:v.id})));
    deepStrictEqual(next.payload.bindings.filter(b=>b.type==='secret_text').map(b=>b.name),i===1?['OWNER_PIN']:[]);
    strictEqual(next.p.id,candidates[i].workerId);
    if(i<2) {
      const inherited=inheritVersion(i,v,candidates[i],mapping[name],'b'.repeat(40),'456',null);
      deepStrictEqual(inherited.payload.bindings.filter(b=>b.type==='inherit'),
        v.bindings.filter(b=>b.type==='secret_text').map(b=>({name:b.name,type:'inherit',version_id:v.id})));
      strictEqual(inherited.payload.bindings.some(b=>b.type==='secret_text'),false);
      const code=Buffer.from(mapping[name],'base64').toString('utf8');
      if(!code.includes('administratorReport') || (i===1 && !code.includes('admin_security_record_only')))
        throw Error('admin_read_bundle');
    }
    throws(()=>inheritVersion(i,v,{...candidates[i],id:randomUUID()},mapping[name],sha,'456',{}));
    throws(()=>inheritVersion(i,{...v,urls:['preview']},candidates[i],mapping[name],sha,'456',{}));
    throws(()=>inheritVersion(i,v,candidates[i],'ZXhwb3J0IHt9',sha,'456',{}));
    const verify=list=>bindingsFor(name,{id:v.id,resources:{bindings:list}},v.id);
    verify(v.bindings);
    throws(()=>verify(v.bindings.filter(b=>b.type!=='hyperdrive')),/database/);
    throws(()=>verify([...v.bindings,{name:'PGHOST',type:'plain_text'}]),/database/);
  }
}
if (!process.argv.includes('--check')) writeFileSync('node_modules/.restricted-candidates.json',bytes,{flag:'wx',mode:0o600});
console.log('Reviewed bundle SHA256 '+createHash('sha256').update(bytes).digest('hex'));
