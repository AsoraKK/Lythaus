import { builtinModules } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import * as inputs from './new-core-service-session-inputs.mjs';

export async function buildPhysicalServiceWorker() {
  const result = await build({entryPoints:[fileURLToPath(new URL('./new-core-physical-service-worker.ts',import.meta.url))],
    bundle:true,write:false,format:'esm',platform:'node',target:'es2022',conditions:['workerd'],
    external:['cloudflare:*','pg-native','node:*',...builtinModules],
    plugins:[{name:'embed-reviewed-service-sql',setup(plugin) {
      plugin.onLoad({filter:/new-core-service-session-inputs\.mjs$/},()=>({
        contents:JSON.stringify(inputs),loader:'json',
      }));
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
