import { readFileSync, writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { githubRead } from './planetscale-native-restore-evidence.mjs';
import { assertOwnerMainDispatch,verifyProductionReviewGate } from './lythaus-new-core-secret-preflight.mjs';
import { reader,inspectRecoveryReader } from './new-core-recovery-authority.mjs';
import { check,compare,measureWrittenPrimary } from '../recovery/native-integrity.mjs';
import { restartSample } from './new-core-primary-restart.mjs';

const file='.github/workflows/new-core-native-recovery.yml';
const base='/organizations/lythaus/databases/lythaus-new-core/branches/';
const primary='xwkb9quljkzd';
const minute=60000;
const volume=26*2**30;
const id=v=>typeof v==='string' && /^[a-z0-9]{12}$/.test(v);
const utc=ms=>new Date(ms).toISOString();
const read=name=>JSON.parse(readFileSync(name+'.json','utf8'));
const save=(name,value)=>writeFileSync(name+'.json',JSON.stringify(value),{flag:'wx'});

export function pins(env,now) {
  const start=Date.parse(env.BEGIN);
  check(Number.isFinite(start) && utc(start)===env.BEGIN && now>=start-15*minute && now<start+120*minute
    && id(env.BACKUP) && /^[a-f0-9]{64}$/.test(env.PACKET) && /^[1-9]\d{0,15}$/.test(env.GITHUB_RUN_ID)
    && Number.isSafeInteger(Number(env.GITHUB_RUN_ID)) && /^[a-f0-9]{40}$/.test(env.GITHUB_SHA),'inputs');
  return {control:env.GITHUB_SHA,run:env.GITHUB_RUN_ID,packet:env.PACKET,backup:env.BACKUP,
    name:'clean-native-'+env.BEGIN.slice(0,10).replaceAll('-','')+'-a',start,end:start+120*minute};
}

async function authorize(env,p) {
  assertOwnerMainDispatch(env);
  check(['source','observer'].includes(env.GITHUB_JOB) && env.GITHUB_WORKFLOW_SHA===p.control
    && env.GITHUB_WORKFLOW_REF===env.GITHUB_REPOSITORY+'/'+file+'@refs/heads/main','context');
  const [main,run,gate]=await Promise.all([githubRead(env,'/git/ref/heads/main'),githubRead(env,'/actions/runs/'+p.run),
    verifyProductionReviewGate({env,environmentId:18972418184,requireApproval:true,
      approvalComment:'Approve native '+p.run+' '+p.packet})]);
  check(main.ref==='refs/heads/main' && main.object.sha===p.control && run.id===Number(p.run) && run.head_sha===p.control
    && run.head_branch==='main' && run.path===file && run.event==='workflow_dispatch' && run.repository.id===1010752912
    && run.actor.id===211295889 && run.triggering_actor.id===211295889 && run.run_attempt===1 && run.status==='in_progress'
    && Date.parse(run.created_at)>=p.start-30*minute && gate.existing_owner_review_gate_verified
    && gate.owner_approval_recorded,'review');
}

export function qualifyChild(p,snapshot,child) {
  check(snapshot.id===p.backup && snapshot.database_branch?.id===primary && snapshot.state==='success'
    && snapshot.protected===true && snapshot.deleted_at===null && snapshot.pvc_size===volume
    && Date.parse(snapshot.started_at)>=p.end-480*minute && Date.parse(snapshot.started_at)<=Date.parse(snapshot.completed_at)
    && Date.parse(snapshot.completed_at)<=p.start
    && Date.parse(snapshot.expires_at)>p.end,'checkpoint');
  check(id(child.id) && ![primary,'vqa2g2xc9wsl'].includes(child.id) && child.name===p.name
    && child.deleted_at===null && child.kind==='postgresql' && child.default===false && child.deletion_protected===false
    && child.state==='ready' && child.ready===true && Date.parse(child.created_at)>=p.start
    && Date.parse(child.created_at)<p.start+15*minute,'child');
  check(child.region?.slug==='eu-central' && child.cluster_name==='PS_5_AWS_ARM' && child.cluster_architecture==='aarch64'
    && child.replicas===0 && child.has_replicas===false && child.minimum_storage_bytes===volume
    && child.maximum_storage_bytes===volume && child.storage_type==='gp3' && child.storage_iops===3000
    && child.storage_throughput_mibs===125,'shape');
  check(snapshot.restored_branches?.length===1 && snapshot.restored_branches[0].id===child.id
    && snapshot.restored_branches[0].name===p.name && snapshot.restored_branches[0].deleted_at===null,'lineage');
  return {childId:child.id,created:child.created_at,started:snapshot.started_at,completed:snapshot.completed_at};
}

export function primaryObservation(p,mode,marker,now) {
  const pre = mode==='before';
  const sample = restartSample(marker,now);
  check((pre || mode==='after') && sample.matches && now<p.end &&
    Date.parse(sample.snapshotAt)>=p.start-15*minute && (!pre || now<p.start+15*minute),'written_primary');
  return {...p,marker,observedAt:utc(now)};
}

// Preserve just the fields needed to verify the observed target again after deletion.
export function lineageObservation(p,b,c,now) {
  const facts=qualifyChild(p,b,c);
  const checkpoint={id:b.id,database_branch:{id:primary},state:'success',protected:true,pvc_size:volume,
    deleted_at:null,started_at:b.started_at,completed_at:b.completed_at,expires_at:b.expires_at,
    restored_branches:[{id:c.id,name:p.name,deleted_at:null}]};
  const target=Object.fromEntries(['id','name','deleted_at','kind','default','deletion_protected',
    'state','ready','created_at','cluster_name','cluster_architecture','replicas','has_replicas',
    'minimum_storage_bytes','maximum_storage_bytes','storage_type','storage_iops','storage_throughput_mibs']
    .map(key=>[key,c[key]]));
  target.region={slug:c.region.slug};
  check(Date.parse(c.created_at)<=now && now<p.start+60*minute,'lineage_time');
  return {...p,...facts,checkpoint,target,observed:utc(now)};
}

async function until(stop,action) {
  while(Date.now()<stop) {
    const value=await action();
    if(value && Date.now()<stop) return value;
    await sleep(7000);
  }
  throw Error('native_timeout');
}

export function cleanupExpiry(p,b,now) {
  const expires=Date.parse(b.expires_at);
  check(b.id===p.backup && b.database_branch?.id===primary && b.state==='success'
    && b.deleted_at===null && b.protected===false && expires>p.end
    && expires>now && expires<=now+48*60*minute+minute,'cleanup_retention');
  return utc(expires);
}

async function observe(env,p,mode) {
  const token=env.PLANETSCALE_RESTORE_API_TOKEN,get=reader(token);
  const inspect=()=>inspectRecoveryReader({backupId:p.backup,windowEnd:utc(p.end),lookupToken:token,readAsToken:get});
  const snapshot=()=>get(base+'main/backups/'+p.backup,'backup');
  if(mode==='checkpoint') {
    const facts=await until(Math.min(p.start+15*minute,Date.now()+10*minute),async()=>{
      try {
        const result=await inspect();
        check(result.branchProtected && result.freshThroughWindow && Date.parse(result.backupStartedAt)>=p.end-480*minute,'primary');
        return result.backupProtected && result;
      } catch(e) {
        if(!/^recovery_authority_metadata_http_(403|404)$/.test(e.message)) throw e;
      }
    });
    const b=await snapshot();
    check(b.restored_branches?.length===0 && b.protected===true && b.pvc_size===volume,'initial_history');
    save(mode,{...p,facts,observed:utc(Date.now())});
  } else if(mode==='lineage') {
    const facts=await until(p.start+60*minute,async()=>{
      const b=await snapshot();
      check(b.protected===true && Array.isArray(b.restored_branches),'protection_lost');
      if(!b.restored_branches.length) return;
      const c=await get(base+p.name,'child');
      if(c.ready!==true) return;
      return lineageObservation(p,b,c,Date.now());
    });
    save(mode,facts);
  } else {
    const child=read('lineage');
    const expiresAt=await until(p.end,async()=>{
      const result=await inspect();
      check(result.branchProtected && result.freshThroughWindow,'cleanup_primary');
      if(result.backupProtected) return false;
      const b=await snapshot();
      const expiry=cleanupExpiry(p,b,Date.now());
      check(Array.isArray(b.restored_branches) && b.restored_branches.length<=1 &&
        b.restored_branches.every(x=>x.id===child.childId && x.name===p.name
          && Date.parse(x.deleted_at)>=Date.parse(child.observed) && Date.parse(x.deleted_at)<=Date.now()),'history');
      const list=await get(base.slice(0,-1)+'?per_page=100','inventory');
      check(list.next_page===null && list.data.length===1 && list.data[0].id===primary,'cleanup_inventory');
      try {await get(base+p.name,'retired');}
      catch(e) {if(e.message==='recovery_authority_retired_http_404') return expiry;throw e;}
      throw Error('native_child_still_present');
    });
    save(mode,{...p,childId:child.childId,expiresAt,observed:utc(Date.now())});
  }
}

async function run(env,mode) {
  const p=pins(env,Date.now());
  await authorize(env,p);
  if(env.GITHUB_JOB==='observer') {
    check(['checkpoint','lineage','cleanup'].includes(mode),'phase');
    await observe(env,p,mode);
  } else if(mode==='wait') {
    await until(p.end,async()=>{
      const {jobs}=await githubRead(env,'/actions/runs/'+p.run+'/attempts/1/jobs');
      const job=jobs.find(j=>j.name==='Independent native readback');
      check(job && job.head_sha===p.control && (!job.conclusion || job.conclusion==='success'),'provider_observation');
      return job.conclusion==='success';
    });
  } else {
    check(mode==='after' || mode==='before' && Date.now()<p.start+15*minute,'source_window');
    const {database}=await import('../owner-check/run.mjs');
    await database(env.ADMIN_DATABASE_URL);
    const marker=await measureWrittenPrimary(env.LEDGER_DATABASE_URL);
    const observation=primaryObservation(p,mode,marker,Date.now());
    if(mode==='after') compare(read('before').marker,marker,true);
    save(mode,observation);
  }
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  try {await run(process.env,process.argv[2]);}
  catch(error) {
    const reason=/^(native|recovery_snapshot|recovery_authority)_[a-z0-9_]+$/.test(error.message)?error.message:'verification_unavailable';
    console.error(JSON.stringify({reason,sqlstate:/^[A-Z0-9]{5}$/.test(error.code)?error.code:undefined}));
    process.exitCode=1;
  }
}
