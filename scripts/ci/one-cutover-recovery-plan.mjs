import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { planetScaleServiceTokenAuthorizationHeader } from '../planetscale/service-token-auth.mjs';

const org = 'organizations/lythaus';
const database = 'lythaus-new-core';
const dbId = '87dbkhprjh30';
const branchId = 'xwkb9quljkzd';
const dbPath = org + '/databases/' + database;
const mainPath = dbPath + '/branches/main';
const tokenId = 'rcthyk45r5cd';
const gib = 2 ** 30;
const hour = 3600000;
const duration = 2 * hour;
const maxUsd = 10;
const costItems = ['priorExerciseAndRetention','nativeBackupAndWal','transfer','r2StorageAndRequests','runner','taxAndOverrun'];
const check = (ok, code) => { if (!ok) throw new Error('recovery_plan_' + code); };
const sha = value => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value);
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const stamp = value => typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value)
  && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value ? Date.parse(value) : NaN;
const safeId = value => typeof value === 'string' && /^[a-z0-9]{12}$/.test(value);
const positive = value => Number.isSafeInteger(value) && value > 0;

async function inventory(get, path) {
  const rows = [];
  let total;
  for (let page = 1; page <= 10; page++) {
    const data = await get(path, {page, per_page:100});
    check(data.type === 'list' && data.current_page === page && Array.isArray(data.data) && data.data.length <= 100
      && Number.isSafeInteger(data.total_count) && data.total_count >= 0
      && (total === undefined || total === data.total_count), 'inventory_changed_or_incomplete');
    total = data.total_count;
    rows.push(...data.data);
    if (data.next_page === null) {
      check(rows.length === total && rows.every(r => safeId(r.id)) && new Set(rows.map(r => r.id)).size === total, 'inventory_incomplete');
      return rows;
    }
    check(data.next_page === page + 1, 'inventory_pagination');
  }
  throw new Error('recovery_plan_inventory_over_limit');
}

export function quoteTargets(catalog, diskGiB) {
  check(Array.isArray(catalog), 'catalog_unavailable');
  const matches = catalog.filter(s => s.name === 'PS_5_AWS_ARM' && s.provider === 'AWS' && s.enabled === true);
  check(matches.length === 1, 'catalog_sku_ambiguous');
  const sku = matches[0], disk = sku.default_storage_sku;
  check(sku.replica_rate > 0 && Number.isFinite(sku.replica_rate) && disk?.storage_type === 'gp3'
    && Array.isArray(disk.volume_rates) && disk.volume_rates.length === 2, 'catalog_rates_unknown');
  const free = rate => rate === 0 || /^0(?:\.0+)?$/.test(rate);
  for (const [rates, minimum, units, metric] of [
    [disk.iops_rates,disk.min_storage_iops,3000,'STORAGE_AWS_GP3_IOPS'],
    [disk.throughput_rates,disk.min_storage_throughput_mibs,125,'STORAGE_AWS_GP3_THROUGHPUT'],
  ]) {
    check(minimum === units && Array.isArray(rates) && rates.length === 2
      && rates.every(r=>r.metric_name === metric && r.per === 1)
      && rates.some(r=>r.threshold === 0 && free(r.rate)) && rates.some(r=>r.threshold === units && Number(r.rate)>0),
    'catalog_io_rates_unknown');
  }
  const [base, extra] = [...disk.volume_rates].sort((a,b) => a.threshold - b.threshold);
  check(base.per === gib && extra.per === gib && base.threshold === 0 && free(base.rate)
    && base.metric_name === 'STORAGE_AWS_GP3_VOLUME' && extra.metric_name === base.metric_name
    && Number.isSafeInteger(extra.threshold) && extra.threshold >= 0 && extra.threshold % gib === 0
    && Number.isFinite(Number(extra.rate)) && Number(extra.rate) > 0
    && positive(diskGiB) && diskGiB * gib >= disk.minimum_storage_bytes && diskGiB * gib <= disk.maximum_storage_bytes,
  'catalog_storage_unqualified');
  const monthlyComputeUsd = sku.replica_rate;
  const monthlyExtraDiskUsd = Math.max(0, diskGiB - extra.threshold/gib) * Number(extra.rate);
  return {monthlyComputeUsd, includedGiB:extra.threshold/gib, extraGiBMonthlyUsd:Number(extra.rate), monthlyExtraDiskUsd,
    twoTargetHours:4, computeAndDiskEstimatedUsd:(monthlyComputeUsd + monthlyExtraDiskUsd)*4/730,
    computeAndDiskUpperUsd:Math.ceil((monthlyComputeUsd + monthlyExtraDiskUsd)*4/672*1e6)/1e6};
}

export function budgetEnvelope(budget, resources, scopeSha256, now, end) {
  if (!budget) return {status:'UNPRICED', ceilingUsd:maxUsd, totalUpperUsd:null, missing:costItems};
  const isDigest = v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v) && !/^0+$/.test(v);
  check(budget.scopeSha256 === scopeSha256 && budget.ceilingUsd === maxUsd
    && stamp(budget.quotedAt) <= now && stamp(budget.quotedAt) >= now - 24*hour
    && stamp(budget.validThrough) >= end && isDigest(budget.retentionEndDecisionSha256)
    && stamp(budget.retentionDecisionBy) >= end && stamp(budget.retentionDecisionBy) <= now + 24*hour
    && Object.keys(budget.items ?? {}).length === costItems.length, 'budget_scope_or_time');
  let total = resources.computeAndDiskUpperUsd;
  for (const item of costItems) {
    const line = budget.items[item];
    check(line && Number.isFinite(line.upperUsd) && line.upperUsd >= 0 && isDigest(line.basisSha256), 'budget_line_unsubstantiated');
    total += line.upperUsd;
  }
  check(budget.items.nativeBackupAndWal.upperUsd > 0 && budget.items.taxAndOverrun.upperUsd > 0, 'retention_or_allowance_missing');
  return {status:total <= maxUsd ? 'WITHIN_PROPOSED_CEILING' : 'OVER_CEILING', ceilingUsd:maxUsd,
    totalUpperUsd:Math.ceil(total*1e6)/1e6};
}

export async function planDestinationRecovery({get, backupId, controlSha, windowStart, budget, now = Date.now(), operator, nativeOnly=false}) {
  const start = stamp(windowStart), end = start + duration;
  check(sha(controlSha) && safeId(backupId) && Number.isSafeInteger(start) && Number.isSafeInteger(now)
    && typeof operator === 'boolean', 'invalid_pins');
  const day = windowStart.slice(0,10).replaceAll('-','');
  check(typeof nativeOnly==='boolean','scope');
  const names = ['clean-native-' + day + '-a'];
  if (!nativeOnly) names.push('clean-r2-' + day + '-a');
  const [db,branch,backup,branches,backups,catalog,token] = await Promise.all([
    get(dbPath), get(mainPath), get(mainPath + '/backups/' + backupId),
    inventory(get,dbPath + '/branches'), inventory(get,mainPath + '/backups'),
    get(org + '/cluster-size-skus',{engine:'postgresql',architecture:'aarch64',region:'eu-central',rates:'true',database}),
    get(org + '/service-tokens/' + tokenId),
  ]);
  check(db.name === database && db.id === dbId && db.kind === 'postgresql' && branch.id === branchId && branch.name === 'main'
    && branch.kind === 'postgresql' && branch.region?.slug === 'eu-central' && branch.production === true && branch.ready === true
    && branch.state === 'ready' && branch.deleted_at === null && typeof branch.deletion_protected === 'boolean', 'wrong_destination');
  check(branches.some(b => b.id === branchId && b.name === 'main'), 'main_missing');
  check(backup.id === backupId && backup.database_branch?.id === branchId && backup.database_branch.name === 'main'
    && backup.database_branch.deleted_at === null && backup.deleted_at === null && backup.state === 'success'
    && typeof backup.protected === 'boolean' && typeof backup.started_at === 'string'
    && Number.isFinite(Date.parse(backup.started_at)) && Date.parse(backup.started_at) <= stamp(backup.completed_at) && stamp(backup.completed_at) <= now
    && Number.isFinite(stamp(backup.expires_at)) && positive(backup.size) && positive(backup.pvc_size)
    && positive(backup.uncompressed_size) && Array.isArray(backup.restored_branches), 'backup_identity_or_state');
  const selected = backups.find(b => b.id === backupId);
  check(selected && selected.state === backup.state && selected.protected === backup.protected
    && selected.started_at === backup.started_at && selected.completed_at === backup.completed_at && selected.expires_at === backup.expires_at
    && selected.pvc_size === backup.pvc_size && selected.uncompressed_size === backup.uncompressed_size
    && selected.size === backup.size && selected.deleted_at === null, 'backup_changed');
  check(backups.every(b=>b.database_branch?.id===branchId && typeof b.protected==='boolean'), 'backup_inventory_scope');
  check(token.id === tokenId && Array.isArray(token.service_token_accesses) && Array.isArray(token.service_token_grants)
    && Array.isArray(token.bulk_database_accesses), 'credential_policy_unknown');
  const gibPerTarget = Math.ceil(Math.max(backup.pvc_size,backup.uncompressed_size)/gib);
  check(gibPerTarget >= 20 && gibPerTarget <= 32, 'target_outside_reviewed_storage_bounds');
  const costs = quoteTargets(catalog,gibPerTarget);
  if (nativeOnly) {
    check(backup.pvc_size===26*gib && gibPerTarget===26,'native_size');
    delete costs.twoTargetHours;
    costs.nativeTargetHours=2;
    costs.computeAndDiskEstimatedUsd/=2;
    costs.computeAndDiskUpperUsd=Math.ceil((costs.monthlyComputeUsd+costs.monthlyExtraDiskUsd)*2/672*1e6)/1e6;
  }
  const targets = names.map(name=>({name,region:'eu-central',cluster:'PS_5_AWS_ARM',replicas:0,
    minimumStorageGiB:gibPerTarget, maximumStorageGiB:gibPerTarget, iops:3000,throughputMiBs:125}));
  const blocks = [];
  if (!branch.deletion_protected) blocks.push('branch_deletion_protection_off');
  if (!backup.protected) blocks.push('backup_deletion_protection_off');
  if (now >= start+15*60000 && nativeOnly || !nativeOnly && now>start
    || end > Date.parse(backup.started_at)+(nativeOnly?8:24)*hour || end >= stamp(backup.expires_at)) blocks.push('window_or_backup_stale');
  if (nativeOnly && (branches.length!==1 || backup.restored_branches.length!==0)) blocks.push('unexpected_branch_history');
  if (branches.some(b=>names.includes(b.name)) || backup.restored_branches.some(b=>names.includes(b.name))) blocks.push('target_already_exists_or_was_restored');
  if (token.expires_at !== null && !(stamp(token.expires_at)>end)) blocks.push('credential_window_unverified');
  const tokenRows = token.service_token_accesses.length + token.service_token_grants.length + token.bulk_database_accesses.length;
  if (!tokenRows) blocks.push('restore_credential_zero_grants');
  else blocks.push('restore_credential_effective_authority_requires_review');
  check(backups.every(b=>Object.hasOwn(b,'deleted_at') && ['pending','running','success','failed','canceled','cancelled'].includes(b.state)),
    'backup_inventory_state_unknown');
  const protectedOther = backups.filter(b => b.id !== backupId && b.protected && !b.deleted_at);
  if (protectedOther.length) blocks.push('other_protected_backup_liability_requires_review');
  const retention = backups.filter(b=>b.state==='success' && !b.deleted_at).map(b=>({id:b.id,protected:b.protected,
    completedAt:b.completed_at,expiresAt:b.expires_at,bytes:b.size})).sort((a,b)=>a.id.localeCompare(b.id));
  check(retention.every(b=>positive(b.bytes) && Number.isFinite(stamp(b.completedAt))
    && (b.protected || Number.isFinite(stamp(b.expiresAt)))), 'retention_inventory_incomplete');
  const scopeSha256 = hash({dbId,branchId,backupId,controlSha,windowStart,targets,costs,retention});
  const costsWithLiabilities = budgetEnvelope(budget,costs,scopeSha256,now,end);
  if (costsWithLiabilities.status !== 'WITHIN_PROPOSED_CEILING') blocks.push('all_in_spend_unbounded_or_over_ceiling');
  return {schema:'lythaus-new-core-restore-inventory-v1', ...(nativeOnly?{mode:'native-only'}:{}), observedAt:new Date(now).toISOString(),controlSha,
    operator:operator?'signed-in-read-only-cli':'protected-metadata-reader', target:{organization:'lythaus',database,dbId,branch:'main',branchId,logicalDatabase:'postgres'},
    branchDeletionProtected:branch.deletion_protected, backup:{id:backupId,protected:backup.protected,
      startedAt:backup.started_at,completedAt:backup.completed_at,expiresAt:backup.expires_at,storedBytes:backup.size,uncompressedBytes:backup.uncompressed_size,volumeBytes:backup.pvc_size},
    targets,windowStart,cleanupDecisionAt:new Date(start+105*60000).toISOString(),windowEnd:new Date(end).toISOString(),
    scopeSha256,budget:costsWithLiabilities,resources:costs,retention,credential:{publicId:tokenId,expiresAt:token.expires_at,accessEntryCount:tokenRows},
    targetBindings:'REQUIRE_POST_CREATE_READBACK',nativeRestore:'UNVERIFIED',r2Restore:'UNVERIFIED',rpoSeconds:null,rtoSeconds:null,
    blockers:blocks,operationAuthorized:false};
}

export function providerReader(cli) {
  if (cli) {
    check(process.env.GITHUB_ACTIONS !== 'true', 'local_operator_only');
    return async (path,query={}) => JSON.parse(execFileSync(cli,['api',path,'--org','lythaus','--method','GET',
      ...Object.entries(query).flatMap(([k,v])=>['--query',k+'='+v])],
    {encoding:'utf8',stdio:['ignore','pipe','pipe'],maxBuffer:8*1024*1024,timeout:15000}));
  }
  // A metadata reader can be different from the pinned future execution credential.
  const authorization=planetScaleServiceTokenAuthorizationHeader(process.env.PLANETSCALE_API_TOKEN);
  return async (path,query={}) => {
    const url=new URL('https://api.planetscale.com/v1/'+path);
    url.search=new URLSearchParams(query);
    const response=await fetch(url,{method:'GET',redirect:'error',headers:{Authorization:authorization,Accept:'application/json'},
      signal:AbortSignal.timeout(15000)});
    check(response.ok,'provider_metadata_http_'+response.status);
    return response.json();
  };
}

export function parseRecoveryPlanArgs(args) {
  const {values,tokens}=parseArgs({args,tokens:true,options:{
    'operator-cli':{type:'string'},'backup-id':{type:'string'},'window-start':{type:'string'},
    'control-sha':{type:'string'},'budget-file':{type:'string'},'native-only':{type:'boolean',default:false},
  }});
  check(tokens.length===new Set(tokens.map(t=>t.name)).size,'duplicate_option');
  return {controlSha:values['control-sha'],backupId:values['backup-id'],windowStart:values['window-start'],
    nativeOnly:values['native-only'],operatorCli:values['operator-cli'],budgetFile:values['budget-file']};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const {operatorCli,budgetFile,...inputs}=parseRecoveryPlanArgs(process.argv.slice(2));
    const head=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
    check(inputs.controlSha===head,'checkout');
    const plan=await planDestinationRecovery({...inputs,get:providerReader(operatorCli),operator:!!operatorCli,
      budget:budgetFile?JSON.parse(readFileSync(budgetFile,'utf8')):null});
    console.log(JSON.stringify({plan,sha256:hash(plan)},null,2));
  } catch (error) {
    const reason=/^recovery_plan_[a-z0-9_]+$/.test(error?.message??'')?error.message:'recovery_plan_inputs_or_read_unavailable';
    console.error(JSON.stringify({operationAuthorized:false,reason}));process.exitCode=1;
  }
}
