import { createHash } from 'node:crypto';
import { loadVerifiedSchemaReaders } from './lythaus-new-core-admin-inputs.mjs';
import { githubRead } from './planetscale-native-restore-evidence.mjs';
import { REPOSITORY } from './lythaus-new-core-schema-install-control.mjs';

import {
  BASE_GRANTS, DEFINITION, globalInventorySql, initialAdminColumns as manifest, sourceDigest,
} from './new-core-initial-admin-overlay.mjs';

export { BASE_GRANTS, DEFINITION, globalInventorySql, sourceDigest, validPrivateDelivery, verifyPrivateCustody } from './new-core-initial-admin-overlay.mjs';
export const GROUP = 'lythaus_production_admin';
const hex = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const hash = rows => createHash('sha256').update(JSON.stringify(rows)).digest('hex');
const repositoryUrl = 'https://github.com/'+REPOSITORY+'/';
const repoPath = url => typeof url==='string' && url.startsWith(repositoryUrl) ? url.slice(repositoryUrl.length) : '';

function validSource(source) {
  return /^actions\/runs\/[1-9][0-9]+$/.test(repoPath(source?.source))
    && /^[a-f0-9]{40}$/.test(source.controlSha ?? '') && /^[1-9][0-9]*$/.test(source.jobId ?? '')
    && source.workflow === '.github/workflows/lythaus-new-core-secret-preflight.yml';
}

export function validBeforeReceipt(receipt, roleId) {
  const before = receipt?.before;
  return receipt?.profile === 'initialAdminOnly' && receipt.databaseId === '87dbkhprjh30'
    && receipt.branchId === 'xwkb9quljkzd' && receipt.roleId === roleId
    && /^[a-z0-9]{12}$/.test(roleId) && roleId !== '1rggg2c6gwtc'
    && receipt.group === GROUP && receipt.databaseGrantor === 'postgres'
    && ['postgres','lythaus_migrations'].includes(receipt.schemaGrantor)
    && ['postgres','lythaus_migrations'].includes(receipt.columnGrantor)
    && before?.definitionSha256 === DEFINITION && before.rawGrantSha256 === BASE_GRANTS
    && hex(before.globalAclSha256) && validSource(before);
}

export function validInitialReceipt(receipt,roleId) {
  const after=receipt?.after;
  return validBeforeReceipt(receipt,roleId) && validSource(after) && after.definitionSha256 === DEFINITION
    && hex(after.rawGrantSha256) && after.rawGrantSha256 !== BASE_GRANTS && hex(after.globalAclSha256)
    && receipt.before.globalAclSha256 !== after.globalAclSha256 && receipt.before.source !== after.source;
}

export async function verifyInitialSources(env,receipt,read=path=>githubRead(env,path),beforeOnly=false) {
  if (!(beforeOnly ? validBeforeReceipt(receipt,receipt?.roleId) : validInitialReceipt(receipt,receipt?.roleId))
    || env.GITHUB_REPOSITORY !== REPOSITORY) return false;
  for (const phase of beforeOnly ? ['before'] : ['before','after']) {
    const expected = receipt[phase];
    const id = expected.source.split('/').at(-1), path = '/actions/runs/'+id;
    const [run,approvals,job] = await Promise.all([read(path),read(path+'/approvals'),read('/actions/jobs/'+expected.jobId)]);
    const marker = 'Reviewed initial Admin '+phase+' SHA-256 '+sourceDigest(phase,receipt,expected);
    if (String(run.id) !== id || run.repository?.id !== 1010752912 || run.path !== expected.workflow
      || run.event !== 'workflow_dispatch' || run.head_sha !== expected.controlSha || run.head_branch !== 'main'
      || run.run_attempt !== 1 || run.status !== 'completed' || run.conclusion !== 'success'
      || run.actor?.id !== 211295889 || run.triggering_actor?.id !== 211295889
      || !Array.isArray(approvals) || !approvals.some(a=>a.state==='approved' && a.user?.id===211295889
        && a.environments?.some(e=>e.id===18972418184 && e.name==='production'))
      || String(job.id) !== expected.jobId || String(job.run_id) !== id || job.run_attempt !== 1
      || job.head_sha !== expected.controlSha || job.status !== 'completed' || job.conclusion !== 'success'
      || job.name !== 'Inspect initial production Admin (initial-production-admin-'+(phase==='before'?'delivery':'forecast')+')'
      || !Array.isArray(job.steps) || job.steps.filter(s=>s.name===marker && s.conclusion==='success').length!==1) return false;
  }
  return true;
}

export function initialAdditions(receipt) {
  const rows = [['database','postgres',receipt.databaseGrantor,GROUP,'CONNECT',false]];
  for (const schema of manifest.schemas) rows.push(['schema',schema,receipt.schemaGrantor,GROUP,'USAGE',false]);
  for (const [table,permissions] of Object.entries(manifest.initialAdminOnly)) {
    for (const [privilege,columns] of Object.entries(permissions)) {
      for (const column of columns) rows.push(['column',table+'.'+column,receipt.columnGrantor,GROUP,privilege,false]);
    }
  }
  return rows;
}

export function exactInitialCatalog(catalog,receipt) {
  if (catalog?.full_sha256 !== receipt.after.globalAclSha256 || catalog?.projected_sha256 !== receipt.before.globalAclSha256
    || !Array.isArray(catalog?.additions)) return false;
  const sorted = entries => entries.map(row=>JSON.stringify(row)).sort();
  return JSON.stringify(sorted(catalog.additions)) === JSON.stringify(sorted(initialAdditions(receipt)));
}

// Historical reader uses PG aclitem output. Existing ACL array order is material.
// Only append one known class item per schema/column, then re-sort named rows in C order.
export function forecastHistoricalRaw(rows,receipt) {
  const byName = new Map(rows.map(row=>[row.kind+' '+row.object_name,{...row}]));
  if (byName.size !== rows.length) throw Error('ambiguous_pre_overlay_object');
  const additions = new Map();
  for (const [kind,name,grantor,grantee,priv,option] of initialAdditions(receipt)) {
    if (kind==='database') continue;
    const key=kind+' '+name;
    if (!additions.has(key)) additions.set(key,{kind,name,grantor,privileges:new Set()});
    const entry=additions.get(key);
    if (entry.grantor!==grantor || grantee!==GROUP || option) throw Error('invalid_planned_acl');
    entry.privileges.add(priv);
  }
  for (const [key,{kind,name,grantor,privileges}] of additions) {
    const original=byName.get(key);
    if ((!original && kind!=='column') || (original && !/^\{.*\}$/.test(original.privileges))) throw Error('ambiguous_pre_overlay_acl');
    const codes=[['INSERT','a'],['SELECT','r'],['UPDATE','w'],['USAGE','U']].filter(([p])=>privileges.has(p)).map(([,p])=>p).join('');
    const item=GROUP+'='+codes+'/'+grantor;
    const old=original?.privileges ?? '{}';
    byName.set(key,{kind,object_name:name,privileges:old==='{}'?'{'+item+'}':old.slice(0,-1)+','+item+'}'});
  }
  const compare=(a,b)=>Buffer.compare(Buffer.from(a),Buffer.from(b));
  return hash([...byName.values()].sort((a,b)=>compare(a.kind,b.kind)||compare(a.object_name,b.object_name)));
}

// PostgreSQL parses ACLs itself, retaining other entries' original ordering, quoting and grant options.
const projectSql = `SELECT input.ordinal::int AS ordinal,
    ARRAY(SELECT a.item FROM unnest(input.acl::aclitem[]) WITH ORDINALITY a(item,ord)
      WHERE NOT EXISTS (SELECT FROM aclexplode(ARRAY[a.item]) e WHERE e.grantee=$2::regrole)
      ORDER BY a.ord)::text AS remaining
  FROM unnest($1::text[]) WITH ORDINALITY input(acl,ordinal) ORDER BY input.ordinal`;

export async function projectHistoricalRaw(client, rows, additions) {
  const changed = new Set(additions.filter(([kind]) => kind !== 'database').map(([kind,name]) => kind+' '+name));
  const affected = rows.filter(row => changed.has(row.kind+' '+row.object_name));
  if (affected.length !== changed.size) throw Error('overlay_objects_missing');
  const {rows: kept} = await client.query(projectSql,[affected.map(row=>row.privileges),GROUP]);
  if (kept.length !== affected.length) throw Error('overlay_projection_incomplete');
  const byObject = new Map(affected.map((row,i) => {
    if (kept[i].ordinal !== i+1) throw Error('overlay_projection_order');
    return [row.kind+' '+row.object_name,kept[i].remaining];
  }));
  const projected = [];
  for (const row of rows) {
    const key = row.kind+' '+row.object_name;
    if (!byObject.has(key)) { projected.push(row); continue; }
    const remaining = byObject.get(key);
    if (row.kind === 'column' && remaining === '{}') continue;
    projected.push({...row,privileges:remaining});
  }
  return hash(projected);
}

async function snapshotReaders(client,readers) {
  readers ??= await loadVerifiedSchemaReaders();
  const {rows:[session]} = await client.query(`SELECT current_setting('transaction_read_only')='on'
    AND current_setting('transaction_isolation')='repeatable read' AND current_schemas(false)=ARRAY['pg_catalog']::name[] AS snapshot`);
  if (session?.snapshot !== true) throw Error('read_only_snapshot_required');
  // Historical readers own their transactions. Keep their pinned query text and
  // hold this caller's original read-only snapshot across every fingerprint.
  const inSnapshot = {query:(sql,params) => {
    if (['BEGIN READ ONLY','COMMIT','ROLLBACK'].includes(sql)) return Promise.resolve({rows:[]});
    return client.query(sql,params);
  }};
  const definition = await readers.schemaDefinitionFingerprint(inSnapshot);
  let rows;
  const raw = await readers.schemaGrantFingerprint({query:async (sql,params) => {
    const result = await inSnapshot.query(sql,params);
    if (rows) throw Error('historical_reader_changed');
    rows = result.rows;
    return result;
  }});
  if (!rows || hash(rows) !== raw.sha256 || definition.sha256 !== DEFINITION) throw Error('catalog_source_drift');
  return {raw,rows};
}

export async function matchesInitialOverlay(client, receipt, roleId, readers) {
  if (!validInitialReceipt(receipt,roleId)) return false;
  const {raw,rows} = await snapshotReaders(client,readers);
  if (raw.sha256 !== receipt.after.rawGrantSha256) return false;
  const {rows:[catalog]} = await client.query(globalInventorySql,['[]']);
  return exactInitialCatalog(catalog,receipt)
    && await projectHistoricalRaw(client,rows,initialAdditions(receipt)) === BASE_GRANTS;
}

export async function isolatedSchemaForPhase(client,destination,readers, historical) {
  if (destination.isolatedSchemaPhase === 'clean-install') return historical(client,readers);
  if (destination.isolatedSchemaPhase !== 'initial-admin-only') return false;
  const id = destination.managedProductionRoles?.lythaus_admin?.roleId;
  if (!validInitialReceipt(destination.initialAdminGrantReceipt,id) || destination.productionAdminDiagnostic?.managedRoleId !== id) return false;
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  try { return await matchesInitialOverlay(client,destination.initialAdminGrantReceipt,id,readers); }
  finally { await client.query('ROLLBACK'); }
}
