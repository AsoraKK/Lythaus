import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { assertClean, stagingConfigs } from './new-core-release-guard.mjs';

const mapping = {};
for (const config of stagingConfigs()) {
  const dir = resolve(mkdtempSync('node_modules/.stage-'));
  const path = 'apps/' + config.name.replace(/-development$/, '') + '/wrangler.jsonc';
  execFileSync(process.execPath, ['node_modules/wrangler/bin/wrangler.js','deploy','--dry-run','--config',path,'--outdir',dir],
    {env:{...process.env, WRANGLER_SEND_METRICS:'false', CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV:'false'}});
  const name = basename(config.main,'.ts')+'.js';
  if (readdirSync(dir).some(f=>![name,name+'.map','README.md'].includes(f))) throw Error('unexpected_output');
  const js = readFileSync(dir+'/'+name,'utf8').replace(/^\/\/# sourceMappingURL=.*$/gm,'');
  assertClean(js);
  if (!js || js.includes('CLOUDFLARE_API_TOKEN')) throw Error('unsafe_module');
  mapping[config.name] = Buffer.from(js).toString('base64');
}
const bytes=JSON.stringify(mapping);
writeFileSync('node_modules/.new-core-candidates.json',bytes,{flag:'wx',mode:0o600});
console.log('Reviewed bundle SHA256 '+createHash('sha256').update(bytes).digest('hex'));
