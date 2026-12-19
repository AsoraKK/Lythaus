import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { build } from 'esbuild';

const out = await mkdtemp('node_modules/.owner-check-');
const {outputFiles} = await build({
  entryPoints:['apps/control-panel/src/owner-check.jsx'], outdir:out,
  bundle:true, write:false, minify:true, jsx:'automatic', format:'iife', platform:'browser',
  define:{'process.env.NODE_ENV':'"production"'},
});
const panel = Object.fromEntries(outputFiles.map(f => [f.path.split('.').at(-1), f.text]));
if (outputFiles.length !== 2 || !panel.js || !panel.css) throw Error('unexpected_assets');
execFileSync(process.execPath, [
  'node_modules/wrangler/bin/wrangler.js','deploy','apps/lythaus-admin-api/src/owner-entry.ts',
  '--name','lythaus-admin-api-new-core-test','--dry-run','--compatibility-date','2026-07-27',
  '--compatibility-flags','nodejs_compat','--outdir',out,
], {stdio:'inherit',env:{...process.env,WRANGLER_SEND_METRICS:'false',CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV:'false'}});
const module = await readFile(out+'/owner-entry.js','utf8');
const bundle = 'const LythausPanel='+JSON.stringify(panel)+';\n'+module.replace(/^\/\/# sourceMappingURL=.*$/gm,'');
const sha = createHash('sha256').update(bundle).digest('hex');
const file = 'node_modules/.owner-check-'+sha+'.js';
try { await writeFile(file,bundle,{flag:'wx'}); }
catch (error) {
  if (error.code!=='EEXIST' || await readFile(file,'utf8')!==bundle) throw error;
}
console.log('Module SHA-256 '+sha);
if (process.env.GITHUB_OUTPUT) {
  const {appendFile} = await import('node:fs/promises');
  await appendFile(process.env.GITHUB_OUTPUT,'sha='+sha+'\n');
}
