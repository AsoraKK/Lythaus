import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { inlineDigest } from './new-core-inline-review.mjs';

const root='build/owner-local-renderer', account='apps/marketing-site/dist', admin='apps/control-panel/dist';
const pages=['signup','forgot-password','reset-password','resend-verification','verify-email'];
const host='https://app.lythaus.co';
const check=x=>{if(!x) throw Error('restricted_web_build');};
const fixture=process.argv.includes('--check');
const site=process.env.PUBLIC_TURNSTILE_SITE_KEY;
check(typeof site==='string' && /^[a-zA-Z0-9_-]{20,64}$/.test(site));
if(!fixture) check(!/^[123]x0+/.test(site));
const main=readFileSync(join(root,'main.dart.js'),'utf8');
check(main.includes(host+'/api') && !main.includes('api.lythaus.co'));
const read=path=>readFileSync(path,'utf8');
check(/"useLocalCanvasKit"\s*:\s*true/.test(read(join(root,'flutter_bootstrap.js')))
  && readFileSync(join(root,'canvaskit','canvaskit.wasm')).length>0);
const input=pages.map(page=>{
  const html=read(join(account,page,'index.html'));
  check(html.includes('data-api-base-url="'+host+'"') && !html.includes('api.lythaus.co')
    && (!['signup','resend-verification','forgot-password'].includes(page) || html.includes('data-turnstile-site-key="'+site+'"')));
  return [page,html.replaceAll('href="/sign-in"','href="/"')];
});
function fingerprint(start) {
  const rows=[];
  function collect(dir) {
    for(const entry of readdirSync(dir,{withFileTypes:true})) {
      const path=join(dir,entry.name);
      check(!entry.isSymbolicLink());
      if(entry.isDirectory()) collect(path);
      else {
        check(entry.isFile() && !/^(?:\.env|_worker\.js)/.test(entry.name));
        rows.push([relative(start,path).split(sep).join('/'),createHash('sha256').update(readFileSync(path)).digest('hex')]);
      }
    }
  }
  collect(start);
  return {files:rows.length,sha256:inlineDigest(rows.sort(([a],[b])=>a<b?-1:a>b?1:0))};
}
const out=fixture?'build/owner-check':'build/owner-web';
mkdirSync(out);
cpSync(root,out,{recursive:true,errorOnExist:true,force:false});
cpSync(join(account,'_astro'),join(out,'_astro'),{recursive:true,errorOnExist:true,force:false});
for(const [page,html] of input) {
  mkdirSync(join(out,page));
  writeFileSync(join(out,page,'index.html'),html,{flag:'wx'});
}
check(read(join(admin,'index.html')).length>0);
console.log(JSON.stringify({fixture,app:fingerprint(out),control:fingerprint(admin),accountPages:pages}));
