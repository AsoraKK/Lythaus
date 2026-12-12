import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { branchQualifiedDatabaseTarget } from '../ci/planetscale-0021-target-identity.mjs';
import { source } from './new-core-archive.mjs';

const sourceBranch = source.branchId;
const origin = '30458dae9a257fc30c567ae95f44975fc766233fb11fc15d2542399bbdcd3558';
const check = (ok, why) => { if (!ok) throw Error('recovery_target_' + why); };
const validId = v => typeof v==='string' && /^[a-z0-9]{12}$/.test(v);
const date = s => { const v=Date.parse(s); return Number.isFinite(v) && new Date(v).toISOString()===s?v:NaN; };
export function targetBodies(plan, now) {
  const start=date(plan.windowStart), end=date(plan.windowEnd);
  check(start<=now && now<start+15*60000 && end-start===7200000 && date(plan.cleanupDecisionAt)===start+105*60000,'creation_window');
  check(plan.target?.organization==='lythaus' && plan.target.database===source.database && plan.target.dbId===source.databaseId
    && plan.target.branchId===sourceBranch && plan.target.branch==='main' && plan.target.logicalDatabase==='postgres','source');
  check(plan.branchDeletionProtected===true && plan.backup?.protected===true && validId(plan.backup.id)
    && typeof plan.backup.startedAt==='string' && Date.parse(plan.backup.startedAt)<=Date.parse(plan.backup.completedAt)
    && Date.parse(plan.backup.completedAt)<=now && end<Date.parse(plan.backup.expiresAt) && end-Date.parse(plan.backup.startedAt)<=86400000,'checkpoint');
  const day=plan.windowStart.slice(0,10).replaceAll('-','');
  const size=plan.backup.volumeBytes;
  check(Number.isSafeInteger(size) && size>=20*2**30 && size<=32*2**30 && size%2**30===0,'volume');
  const budget=plan.budget;
  check(budget?.status==='WITHIN_PROPOSED_CEILING' && budget.ceilingUsd===10 && Number.isFinite(budget.totalUpperUsd)
    && budget.totalUpperUsd>0 && budget.totalUpperUsd<=10,'budget');
  check(Array.isArray(plan.targets) && plan.targets.length===2,'targets');
  return ['native','r2'].map((type,i)=>{
    const t=plan.targets[i], name='clean-'+type+'-'+day+'-a';
    check(t?.name===name && t.region==='eu-central' && t.cluster==='PS_5_AWS_ARM' && t.replicas===0
      && t.minimumStorageGiB===size/2**30 && t.maximumStorageGiB===t.minimumStorageGiB && t.iops===3000 && t.throughputMiBs===125,'target_shape');
    return {name,parent_branch:'main',...(type==='native'?{backup_id:plan.backup.id}:{}),region:t.region,cluster_size:t.cluster,
      replicas:0,deletion_protected:false,major_version:'17',storage:{minimum_storage_bytes:size,maximum_storage_bytes:size,
        storage_iops:t.iops,storage_throughput_mibs:t.throughputMiBs}};
  });
}

// Both the provider receipt and a subsequent provider GET identify the physical child.
// A timeout never leads to a second POST, even when the immediate GET reports no child.
export async function createTarget(plan, kind, api, now=Date.now()) {
  check(['native','r2'].includes(kind),'kind');
  const body=targetBodies(plan,now)[kind==='native'?0:1];
  check(await api.getByName(body.name)===null,'name_in_use');
  let created;
  try { created=await api.create(body); } catch {
    const observed=await api.getByName(body.name);
    throw Error(observed ? 'recovery_target_ambiguous_existing_child' : 'recovery_target_ambiguous_create');
  }
  const saved=await api.getByName(body.name);
  check(created?.name===body.name && validId(created.id) && ![sourceBranch,'vqa2g2xc9wsl'].includes(created.id)
    && saved?.id===created.id && saved.name===body.name && saved.deleted_at===null
    && saved.kind==='postgresql' && saved.region?.slug===body.region && saved.deletion_protected===false,'child_readback');
  check(saved.cluster_name===body.cluster_size && saved.replicas===body.replicas
    && saved.has_replicas===false && saved.has_read_only_replicas===false && saved.storage_type==='gp3'
    && saved.minimum_storage_bytes===body.storage.minimum_storage_bytes && saved.maximum_storage_bytes===body.storage.maximum_storage_bytes
    && saved.storage_iops===body.storage.storage_iops && saved.storage_throughput_mibs===body.storage.storage_throughput_mibs,
  'child_cost_configuration_requires_reconciliation');
  return {id:created.id,name:body.name};
}

export function privateTargetEnvironment(raw, target, kind='r2') {
  check(validId(target?.id) && ![sourceBranch,'vqa2g2xc9wsl'].includes(target.id)
    && ['native','r2'].includes(kind) && new RegExp('^clean-'+kind+'-\\d{8}-a$').test(target.name),'logical_child');
  const parsed=branchQualifiedDatabaseTarget(raw),url=new URL(raw);
  check(parsed.branchId===target.id && parsed.sqlDatabaseName==='postgres' && parsed.originFingerprint===origin
    && /^[a-z_][a-z0-9_]{0,62}$/.test(parsed.role) && !!url.password,'connection');
  return {PGHOST:url.hostname,PGPORT:'5432',PGDATABASE:'postgres',PGUSER:parsed.username,PGPASSWORD:decodeURIComponent(url.password),
    PGSSLMODE:'verify-full',PGSSLROOTCERT:'system',PGCONNECT_TIMEOUT:'5',PGAPPNAME:'lythaus-new-core-recovery',
    PGOPTIONS:'-c statement_timeout=300000 -c lock_timeout=3000 -c idle_in_transaction_session_timeout=300000',
    role:parsed.role,branchId:target.id};
}

export function restoreGuard(role,branchId) {
  check(/^[a-z_][a-z0-9_]{0,62}$/.test(role) && validId(branchId) && ![sourceBranch,'vqa2g2xc9wsl'].includes(branchId),'guard_identity');
  return `DO $lythaus_recovery$ BEGIN
    IF current_database() <> 'postgres' OR pg_is_in_recovery() OR current_user <> session_user
      OR session_user <> '${role}' OR current_setting('server_version_num')::integer / 10000 <> 17
      OR NOT ('${branchId}' = ANY(regexp_split_to_array(current_setting('cluster_name'),'[^a-z0-9]+')))
      OR NOT coalesce((SELECT ssl FROM pg_stat_ssl WHERE pid=pg_backend_pid()),false)
      THEN RAISE EXCEPTION 'wrong isolated restore target'; END IF;
    IF NOT pg_try_advisory_xact_lock(hashtextextended('lythaus-recovery-single-admission',0))
      THEN RAISE EXCEPTION 'restore busy'; END IF;
    IF EXISTS(SELECT 1 FROM pg_namespace WHERE nspname=ANY(ARRAY['identity','system','content','social','feed','moderation','privacy','trust','media','editorial','marketing']))
      THEN RAISE EXCEPTION 'restore requires empty application namespace'; END IF;
  END $lythaus_recovery$;\n`;
}

export function restoreInOneTransaction({dump,manifest,target,connectionString,pgBin,run=spawnSync,now=Date.now(),cleanupAt}) {
  check(Buffer.isBuffer(dump) && dump.subarray(0,5).toString()==='PGDMP' && manifest.dumpBytes===dump.length
    && createHash('sha256').update(dump).digest('hex')===manifest.dumpSha256,'dump_changed');
  const available=date(cleanupAt)-now;
  check(available>=60000 && available<=105*60000,'cleanup_reserve');
  const {role,branchId,...pg}=privateTargetEnvironment(connectionString,target);
  const utility=(name,args,input,env,timeout)=>run(join(pgBin,name),args,{env:{...env,PATH:process.env.PATH,SystemRoot:process.env.SystemRoot},
    input,timeout,killSignal:'SIGKILL',maxBuffer:160*1024*1024,windowsHide:true,stdio:['pipe','pipe','pipe']});
  const started=Date.now();
  const render=utility('pg_restore',['--file=-'],dump,{},Math.min(60000,available-30000));
  check(!render.error && render.status===0 && render.stdout?.length>0,'render');
  const remaining=available-(Date.now()-started);
  check(remaining>15000,'cleanup_reserve');
  const sql=Buffer.concat([Buffer.from(restoreGuard(role,branchId)),render.stdout]);
  try {
    const result=utility('psql',['--no-psqlrc','--no-password','--single-transaction','--set','ON_ERROR_STOP=1','--quiet','--file=-'],
      sql,pg,Math.min(remaining-5000,300000));
    check(!result.error && result.status===0,'outcome_requires_independent_readback');
  } finally {sql.fill(0);render.stdout.fill(0);}
}
