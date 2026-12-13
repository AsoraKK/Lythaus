import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const app = 'apps/lythaus-auth-acceptance-coordinator';
const entry = app+'/src/index.ts';
const pins = {
  serving:{source:'7f87794ba454f270bda5257b8af76b1f6c4a7013',entry:'1a6e73fb7f60852bea74d8f0665df6179d509fa0',
    bytes:305549,hash:'587c868cf0d296284dc6760c0e337dae2487822da13e9f3578d4f97b1ef005c6'},
  candidate:{source:'2961ad91f9ad62ff3276f87195b0a7a821b559e1',entry:'881a43c59bfe07ddf1b7fbd97fd2ed0fd1c0d6ac',
    bytes:323639,hash:'513b7eefc74a8728e0ea4eb9211937ffecf7fcde6f99fa5813de3f2da2c8d9f0'},
};

export async function buildCoordinatorModule(stage,source) {
  assert.ok(Object.hasOwn(pins,stage));
  const pin = pins[stage], configPath = app+'/wrangler.jsonc';
  const git = (...args) => execFileSync('git',args,{cwd:source,encoding:'utf8'}).trim();
  assert.equal(git('rev-parse','HEAD'),pin.source);
  assert.equal(git('hash-object','--path',entry,entry),pin.entry);
  git('diff','--quiet','HEAD','--',app,'packages','package.json','package-lock.json',':(exclude)'+entry);
  const config = JSON.parse(await readFile(join(source,configPath),'utf8'));
  assert.equal(config.main,'src/index.ts');
  assert.equal(config.workers_dev,false);
  assert.equal(config.preview_urls,false);
  assert.deepEqual(config.hyperdrive.map(binding => binding.binding),['DB_ADMIN_FRESH']);
  assert.deepEqual(config.routes,[{pattern:'admin.lythaus.co/api/admin/production-auth-acceptance/*',zone_name:'lythaus.co'}]);
  assert.equal(config.triggers,undefined);
  const cli = process.env.COORDINATOR_RELEASE_WRANGLER;
  assert.equal(JSON.parse(await readFile(join(dirname(cli),'../package.json'),'utf8')).version,'4.123.0');
  const base = resolve(tmpdir()), scratch = await mkdtemp(join(base,'lythaus-coordinator-bundle-'));
  try {
    const out = join(scratch,'build');
    const env = {PATH:process.env.PATH,HOME:scratch,USERPROFILE:scratch,CI:'true',WRANGLER_SEND_METRICS:'false',
      TMP:scratch,TEMP:scratch,TMPDIR:scratch,SystemRoot:process.env.SystemRoot};
    execFileSync(process.execPath,[cli,'versions','upload','--dry-run','--config',configPath,'--outdir',out],
      {cwd:source,env,stdio:'pipe',windowsHide:true});
    const files = await readdir(out,{withFileTypes:true});
    assert.ok(files.every(file => file.isFile() && ['index.js','index.js.map','README.md'].includes(file.name)));
    const bytes = await readFile(join(out,'index.js'));
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    assert.equal(bytes.length,pin.bytes);
    assert.equal(sha256,pin.hash);
    return {bytes,config,receipt:{stage,source:pin.source,entry:pin.entry,wrangler:'4.123.0',bytes:bytes.length,sha256}};
  } finally {
    assert.equal(dirname(scratch),base);
    await rm(scratch,{recursive:true,force:true});
  }
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const {receipt}=await buildCoordinatorModule(process.argv[2],process.argv[3]);
  console.log(JSON.stringify(receipt));
}
