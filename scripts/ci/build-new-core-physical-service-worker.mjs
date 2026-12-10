import { readFileSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { PRODUCT_PRIVILEGE_REQUIREMENTS } from './product-privilege-preflight.mjs';
import { TARGET } from './lythaus-new-core-isolation-review.mjs';

// Embed the two reviewed SQL files at build time; never read a filesystem in workerd.
export async function buildPhysicalServiceWorker() {
  const sourceUrl = new URL('./new-core-service-login-check.mjs',import.meta.url);
  const original = readFileSync(sourceUrl,'utf8');
  const start = original.indexOf('const reads = {'), end = original.indexOf('export async function inspectServiceLogin(');
  if (start < 0 || end <= start || original.indexOf('const reads = {',start+1) !== -1
    || original.indexOf('export async function inspectServiceLogin(',end+1) !== -1) throw Error('service_inspector_source_changed');
  const files = ['new-core-managed-production-contract.sql','new-core-service-login-permissions.sql'];
  const embedded = Object.fromEntries(files.map(name=>[name,readFileSync(new URL('../../database/planetscale/verification/'+name,import.meta.url),'utf8')]));
  const result = await build({entryPoints:[fileURLToPath(new URL('./new-core-physical-service-worker.ts',import.meta.url))],
    bundle:true,write:false,format:'esm',platform:'node',target:'es2022',conditions:['workerd'],
    external:['cloudflare:*','pg-native','node:*',...builtinModules],
    plugins:[{name:'embed-reviewed-service-sql',setup(plugin) {
      plugin.onLoad({filter:/new-core-service-login-check\.mjs$/},()=>({contents:
        'const contract = '+JSON.stringify(embedded[files[0]])+'; const permissions = '+JSON.stringify(embedded[files[1]])
        +'; const TARGET = '+JSON.stringify({branch:TARGET.branch})+'; const PRODUCT_PRIVILEGE_REQUIREMENTS = '
        +JSON.stringify(PRODUCT_PRIVILEGE_REQUIREMENTS)+';\n'+original.slice(start,end),loader:'js'}));
    }}],
    banner:{js:"import { createRequire } from 'node:module'; const require=createRequire('file:///physical-service-worker.mjs');"},
  });
  return result.outputFiles[0].text;
}

export async function buildPhysicalLoadWorker() {
  const result = await build({entryPoints:[fileURLToPath(new URL('./new-core-physical-load-worker.ts',import.meta.url))],
    bundle:true,write:false,format:'esm',platform:'node',target:'es2022',conditions:['workerd'],
    external:['cloudflare:*','pg-native','node:*',...builtinModules],
    banner:{js:"import { createRequire } from 'node:module'; const require=createRequire('file:///physical-load-worker.mjs');"}});
  return result.outputFiles[0].text;
}
