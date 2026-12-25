import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {requireCheck as check,Refusal} from '../owner-check/provider.mjs';
import {database} from '../owner-check/run.mjs';
import {measureWrittenPrimary} from '../recovery/native-integrity.mjs';
import {planetScaleServiceTokenAuthorizationHeader} from '../planetscale/service-token-auth.mjs';
import {readNewCoreCheckpoint} from './new-core-recovery-reader.mjs';
import {authorizeAdminRelease} from './new-core-candidate-run.mjs';
import {cloudflare,pins,upload,verifyModule,verifyRestrictedSet} from './new-core-candidates.mjs';
import {inheritVersion,readClosedBytes,boundary} from './new-core-forward-stage.mjs';
import {correctedTarget} from './new-core-corrected-window.mjs';
import {bindingsFor,deployment} from './new-core-owner-placement.mjs';
import {deploymentWriter} from './new-core-owner-dispatch.mjs';
import {anonymousDenied,browserHosts} from './new-core-owner-edge.mjs';
import {checkInputs} from './new-core-release-guard.mjs';

const {accountId,workers}=checkInputs();
const account='/accounts/'+accountId;
const target=correctedTarget();
const names=Object.keys(workers);
const project='lythaus-control-panel';
const record=data=>console.log(JSON.stringify(data));

export async function verifyAdminPrimary(env,request=fetch,verifyAdministrator=database,measure=measureWrittenPrimary) {
  const token=env.PLANETSCALE_API_TOKEN;
  const result=await request('https://api.planetscale.com/v1/organizations/lythaus/databases/lythaus-new-core/branches/main/backups?page=1&per_page=100',{
    method:'GET',headers:{Authorization:planetScaleServiceTokenAuthorizationHeader(token)},redirect:'error',signal:AbortSignal.timeout(10000)});
  check(result.ok,'backup_listing');
  const listing=await result.json();
  const latest=listing.data.filter(b=>b.state==='success' && b.deleted_at===null && b.emergency===false)
    .sort((a,b)=>Date.parse(b.started_at)-Date.parse(a.started_at))[0];
  check(latest && listing.total_count===listing.data.length,'backup_inventory');
  const {branch,backup}=await readNewCoreCheckpoint(token,latest.id,request);
  const now=Date.now(),started=Date.parse(backup.started_at),completed=Date.parse(backup.completed_at);
  check(branch.production===true && branch.ready===true && branch.deletion_protected===true && branch.deleted_at===null
    && backup.state==='success' && backup.deleted_at===null && backup.emergency===false && backup.size>0
    && started>Date.parse(target.placement.completed) && started<=completed && completed<=now && now-started<86400000
    && Number.isFinite(Date.parse(backup.expires_at)) && Date.parse(backup.expires_at)>now+1800000,'native_backup');
  record({verified:'native_backup_metadata',restoreClaimed:false});
  await verifyAdministrator(env.ADMIN_DATABASE_URL);
  record({verified:'administrator_and_ledger'});
  const snapshot=await measure(env.LEDGER_DATABASE_URL);
  const facts=snapshot?.facts;
  check(snapshot?.branch===branch.id && Number.isFinite(Date.parse(snapshot.snapshotAt))
    && Number.isSafeInteger(facts?.entries) && facts.entries>0 && /^[a-f0-9]{64}$/.test(facts.matrix)
    && facts.effects?.ambiguous===0,'primary_snapshot');
  return {branch:branch.id,backup:backup.id,completed:backup.completed_at,expires:backup.expires_at,restoreClaimed:false,
    observed:snapshot.snapshotAt,permissions:facts.entries,matrix:facts.matrix,ambiguous:facts.effects.ambiguous};
}

async function edge(api,env) {
  await authorizeAdminRelease(env);
  const policy=JSON.parse(await readClosedBytes(env));
  check(await boundary(api,env,policy)===target.accessServiceDigest,'access_identity');
  return policy;
}

async function browsers(api,env,updated=false) {
  const {auth_domain:team}=await api('issuer',account+'/access/organizations');
  check(/^[a-z0-9-]+\.cloudflareaccess\.com$/.test(team),'issuer');
  for(const [i,name] of ['lythaus-web',project].entries()) {
    const path=account+'/pages/projects/'+name;
    let page=await api('pages',path);
    const publish=i===1 && updated;
    if(publish) {
      for(let n=0;n<12 && page.canonical_deployment?.deployment_trigger?.metadata?.commit_hash!==env.GITHUB_SHA;n++) {
        await delay(3000);
        page=await api('pages',path);
      }
    }
    const id=publish?page.canonical_deployment.id:target.pages[i];
    const hosts=browserHosts(i,page,id,publish?env.GITHUB_SHA:target.pagesSha);
    await Promise.all(hosts.flatMap((origin,j)=>['/','/index.html',i?'/api/admin/health':'/api/feed/discover']
      .map(part=>anonymousDenied(origin+part,team,j===0))));
    record({project:name,canonical:id,anonymousDenied:true});
  }
  await Promise.all(['https://api.lythaus.co/api/feed/discover','https://admin-api.lythaus.co/api/admin/health']
    .map(url=>anonymousDenied(url,team,false)));
}

export async function verifyAdminSet(api,env,changes) {
  check(changes.length<=2,'release_bound');
  const rows=[];
  for(const [i,logical] of names.entries()) {
    const p=pins[i],change=changes[i],pin=change??target.candidates[i];
    check(p.id===pin.workerId && pin.settings===target.candidates[i].settings,'settings');
    const v=await api('version',account+'/workers/workers/'+p.id+'/versions/'+pin.id+'?include=modules');
    verifyModule(i,v,pin,change?env.GITHUB_SHA:target.executableSha,
      'New-Core restricted '+(change?env.GITHUB_RUN_ID:target.restrictedStageRunId),true);
    const deployed=await deployment(api,p,pin.id,false);
    check(deployed===(change?change.deployment:target.placement.deployments[i]),'deployment');
    const immutable=await api('immutable',account+'/workers/scripts/'+p.name+'/versions/'+pin.id);
    const bindings=bindingsFor(logical,immutable,pin.id);
    rows.push({name:p.name,id:pin.id,deployed,weight:100,bindings,module:pin.module,settings:pin.settings});
  }
  check(rows.flatMap(row=>row.bindings).length===6,'binding_count');
  return rows;
}

async function release(env) {
  const api=cloudflare(env.CLOUDFLARE_API_TOKEN);
  const policy=await edge(api,env);
  await browsers(api,env);
  const parents=[];
  await verifyRestrictedSet(async(key,path)=>{
    const v=await api(key,path);
    parents.push(v);
    return v;
  },{...target,sha:target.executableSha,ownerPin:policy.ownerPin,application:true});
  const modules=JSON.parse(readFileSync('node_modules/.restricted-candidates.json','utf8'));
  const items=[0,1].map(i=>inheritVersion(i,parents[i],target.candidates[i],modules[names[i]],
    env.GITHUB_SHA,env.GITHUB_RUN_ID,null));
  const changes=[],staged=[];
  const inspect=async()=>{
    await edge(api,env);
    return verifyAdminSet(api,env,changes);
  };
  await upload(api,items,inspect,row=>{
    record(row);
    if(row.status==='VERIFIED_UNDEPLOYED') staged.push(row);
  });
  check(staged.length===2,'stage');
  const post=deploymentWriter(env);
  for(const [i,row] of staged.entries()) {
    const p=pins[i];
    check(row.workerId===p.id && row.id!==parents[i].id && row.settings===target.candidates[i].settings,'candidate');
    await inspect();
    const id=await post(account+'/workers/scripts/'+p.name+'/deployments',{strategy:'percentage',
      versions:[{version_id:row.id,percentage:100}],annotations:{'workers/message':'Admin access '+env.GITHUB_RUN_ID}});
    changes.push({...row,deployment:id});
    record((await inspect())[i]);
  }
  await browsers(api,env);
  await edge(api,env);
  check(env.APPROVED_PAGES_PROJECT===project,'canonical_project');
  record({publishing:project});
  execFileSync(process.execPath,['node_modules/wrangler/bin/wrangler.js','pages','deploy','apps/control-panel/dist',
    '--project-name',project,'--branch','main','--commit-hash',env.GITHUB_SHA,'--commit-dirty=false'],{
    timeout:180000,stdio:'pipe',env:{PATH:env.PATH,HOME:env.HOME,CI:'true',WRANGLER_SEND_METRICS:'false',
      CLOUDFLARE_ACCOUNT_ID:accountId,CLOUDFLARE_API_TOKEN:env.CLOUDFLARE_API_TOKEN}});
  await browsers(api,env,true);
  record({sha:env.GITHUB_SHA,services:await inspect(),publicTraffic:false,ownerTesting:false,ordinaryDelivery:false});
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const env=process.env,mode=process.argv[2];
  try {
    await authorizeAdminRelease(env);
    check(env.APPROVED_PAGES_PROJECT===project,'canonical_project');
    if(mode==='primary') record(await verifyAdminPrimary(env));
    else if(mode==='release') await release(env);
    else check(mode==='review','mode');
  } catch(error) {
    const code=error instanceof Refusal || /^(?:restricted_readback|window|native|checkpoint|recovery_snapshot)_[a-z_0-9]+$/.test(error?.message)
      ?error.message:'verification_unavailable';
    console.error('Admin release stopped '+mode+' '+code);
    process.exitCode=1;
  }
}
