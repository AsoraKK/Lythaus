import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { loadVerifiedSchemaReaders } from './lythaus-new-core-admin-inputs.mjs';
import { githubRead } from './planetscale-native-restore-evidence.mjs';
import { REPOSITORY } from './lythaus-new-core-schema-install-control.mjs';

const read = path => readFileSync(new URL('../../' + path, import.meta.url),'utf8');
export const destination = JSON.parse(read('infrastructure/cloudflare/production-database-transition.json')).destination;
export const initialAdminColumns = JSON.parse(read('database/planetscale/verification/production-admin-reviewed-columns.json'));
const manifest = initialAdminColumns;
export const globalInventorySql = read('database/planetscale/verification/new-core-initial-admin-acl.sql');
export const enrollmentSql = `SELECT
  (SELECT count(*) FROM identity.admin_memberships)=1
  AND (SELECT count(*) FROM system.audit_events WHERE action='identity.first_admin_bootstrapped')=1
  AND (SELECT count(*) FROM system.feature_flags WHERE flag_key='identity.first_admin_bootstrap_consumed' AND enabled)=1
  AND EXISTS (SELECT FROM identity.admin_memberships m JOIN identity.users u ON u.id=m.user_id
    WHERE m.role='administrator' AND m.active AND m.revoked_at IS NULL AND octet_length(m.access_subject_hmac)=32
      AND u.status='locked' AND u.deleted_at IS NULL
      AND NOT EXISTS (SELECT FROM identity.email_credentials WHERE user_id=u.id)
      AND NOT EXISTS (SELECT FROM identity.provider_links WHERE user_id=u.id)
      AND EXISTS (SELECT FROM system.audit_events WHERE action='identity.first_admin_bootstrapped'
        AND actor_id=u.id AND target_type='admin_membership' AND target_id=u.id))
  AS preserved`;
export const BASE_GRANTS = '65ae6c5e98cacafdd1de5fd58703bd5358a65b9f73781881ee35383debbb4513';
export const DEFINITION = '69769fb59964a84355d5cc24e8f6c1a23595076a3d1d5f39e45add3e58dff90e';
const hex = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const hash = rows => createHash('sha256').update(JSON.stringify(rows)).digest('hex');
const repositoryUrl = 'https://github.com/'+REPOSITORY+'/';
const custodyPath = /^pull\/([1-9][0-9]*)#(issuecomment|pullrequestreview)-([1-9][0-9]*)$/;
const repoPath = url => typeof url==='string' && url.startsWith(repositoryUrl) ? url.slice(repositoryUrl.length) : '';

export function validPrivateDelivery(pin, roleId) {
  return pin?.databaseId === '87dbkhprjh30' && pin.branchId === 'xwkb9quljkzd'
    && pin.roleId === roleId && /^[a-z0-9]{12}$/.test(roleId) && roleId !== '1rggg2c6gwtc'
    && pin.custodianGitHubUserId === '211295889'
    && pin.destination === 'production/LYTHAUS_NEW_CORE_PRODUCTION_ADMIN_DATABASE_URL'
    && pin.privateIssuanceAndDeliveryAttested === true
    && hex(pin.attestationBodySha256)
    && custodyPath.test(repoPath(pin.review));
}

const editQuery = `query CustodyRecord($id:ID!) {
  node(id:$id) { __typename
    ... on IssueComment { id url body lastEditedAt author { ... on User { databaseId } } }
    ... on PullRequestReview { id url body state lastEditedAt author { ... on User { databaseId } } }
  }
}`;

async function readCustodyNode(env,id,fetchImpl=fetch) {
  const url='https://api.github.com/graphql';
  const response=await fetchImpl(url,{method:'POST',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15000),
    headers:{authorization:'Bearer '+env.GH_TOKEN,'content-type':'application/json'},body:JSON.stringify({query:editQuery,variables:{id}})});
  if (response.status!==200 || response.redirected || response.url!==url) return null;
  const chunks=[];
  let size=0;
  for await (const chunk of response.body) {
    size+=chunk.byteLength;
    if (size>64*1024) return null;
    chunks.push(chunk);
  }
  const data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));
  return data.errors ? null : data.data?.node;
}

// The protected capture pins the digest of the custodian's existing, human-reviewed affirmation.
// Repository IDs, entity identity and edit state come independently from GitHub.
export async function verifyPrivateCustody(env,pin,roleId,read=path=>githubRead(env,path),readNode=id=>readCustodyNode(env,id)) {
  if (!validPrivateDelivery(pin,roleId) || env.GITHUB_REPOSITORY!==REPOSITORY || env.GITHUB_REPOSITORY_ID!=='1010752912') return false;
  const [,number,kind,id]=custodyPath.exec(repoPath(pin.review));
  const isReview=kind==='pullrequestreview', prUrl=repositoryUrl+'pull/'+number;
  const api='https://api.github.com/repos/'+REPOSITORY;
  const [pr,record]=await Promise.all([read('/pulls/'+number),read(isReview?'/pulls/'+number+'/reviews/'+id:'/issues/comments/'+id)]);
  if (String(pr?.number)!==number || pr.html_url!==prUrl || pr.base?.repo?.id!==1010752912
    || String(record?.id)!==id || record.html_url!==pin.review || record.user?.id!==211295889 || record.user?.type!=='User'
    || typeof record.node_id!=='string' || !record.node_id.length
    || (isReview ? (record.pull_request_url!==api+'/pulls/'+number || record.state!=='APPROVED' || !record.submitted_at)
      : (record.issue_url!==api+'/issues/'+number || !record.created_at || record.created_at!==record.updated_at))) return false;
  const node=await readNode(record.node_id);
  if (node?.id!==record.node_id || node.__typename!==(isReview?'PullRequestReview':'IssueComment')
    || node.url!==pin.review || node.lastEditedAt!==null || node.author?.databaseId!==211295889
    || (isReview && node.state!=='APPROVED') || typeof node.body!=='string' || node.body!==record.body) return false;
  const body=node.body.replaceAll('\r\n','\n');
  if (Buffer.byteLength(body)>32768 || createHash('sha256').update(body).digest('hex')!==pin.attestationBodySha256) return false;
  return body.split(/\n\s*\n/).some(paragraph=>{
    const words=new Set(paragraph.match(/[A-Za-z0-9_-]+/g) ?? []);
    const completed=/\b(?:I|we)\s+(?:confirm|attest|verified|have verified)\b|\b(?:privately\s+)?issued\b[\s\S]*\bdelivered\b|\b(?:issuance|delivery)\b[\s\S]*\b(?:confirmed|verified|completed)\b/i;
    return [pin.databaseId,pin.branchId,pin.roleId].every(value=>words.has(value))
      && /(?:^|[^A-Za-z0-9_/-])production\/LYTHAUS_NEW_CORE_PRODUCTION_ADMIN_DATABASE_URL(?![A-Za-z0-9_/-])/.test(paragraph)
      && completed.test(paragraph) && /\bprivat(?:e|ely)\b/i.test(paragraph)
      && /\bissu(?:ed|ance)\b/i.test(paragraph) && /\bdeliver(?:y|ed)\b/i.test(paragraph)
      && !/\b(?:not|never|unconfirmed|pending|if|unless|will|may|cannot|future)\b|\b(?:didn|wasn|hasn|haven|don|can)['’]t\b/i.test(paragraph);
  });
}

export function sourceDigest(phase,identity,receipt) {
  return hash([phase,identity.databaseId,identity.branchId,identity.roleId,
    receipt.definitionSha256,receipt.rawGrantSha256,receipt.globalAclSha256]);
}

export async function verifyForecastSource(env, proposal, identity, read = path => githubRead(env,path), phase='before') {
  const before = proposal?.before;
  if (!['before','after'].includes(phase)) return false;
  const receipt = proposal?.[phase];
  const [,runId] = /^actions\/runs\/([1-9][0-9]+)$/.exec(repoPath(receipt?.source)) ?? [];
  const workflow = '.github/workflows/lythaus-new-core-secret-preflight.yml';
  if (env.GITHUB_REPOSITORY !== REPOSITORY || env.GITHUB_REPOSITORY_ID !== '1010752912'
    || proposal?.profile !== 'initialAdminOnly' || proposal.group !== manifest.group
    || !['databaseId','branchId','roleId'].every(key => proposal[key] === identity[key])
    || !runId || runId === env.GITHUB_RUN_ID || !/^[1-9][0-9]*$/.test(receipt.jobId ?? '')
    || !/^[a-f0-9]{40}$/.test(receipt.controlSha ?? '') || receipt.workflow !== workflow
    || !before
    || before.definitionSha256 !== DEFINITION || before.rawGrantSha256 !== BASE_GRANTS || !hex(before.globalAclSha256)) return false;
  if (phase === 'after' && (receipt.source === before.source || receipt.definitionSha256 !== DEFINITION
    || !hex(receipt.rawGrantSha256) || receipt.rawGrantSha256 === BASE_GRANTS
    || !hex(receipt.globalAclSha256) || receipt.globalAclSha256 === before.globalAclSha256)) return false;
  const path = '/actions/runs/'+runId;
  const [run, approvals, job] = await Promise.all([read(path),read(path+'/approvals'),read('/actions/jobs/'+receipt.jobId)]);
  const marker = 'Reviewed initial Admin '+phase+' SHA-256 '+sourceDigest(phase,identity,receipt);
  const operation = phase === 'before' ? 'delivery' : 'forecast';
  return String(run?.id) === runId && run.repository?.id === 1010752912 && run.path === workflow
    && run.event === 'workflow_dispatch' && run.head_branch === 'main' && run.head_sha === receipt.controlSha
    && run.run_attempt === 1 && run.status === 'completed' && run.conclusion === 'success'
    && run.actor?.id === 211295889 && run.triggering_actor?.id === 211295889
    && Array.isArray(approvals) && approvals.some(a => a.state === 'approved' && a.user?.id === 211295889
      && a.environments?.some(e => e.name === 'production' && e.id === 18972418184))
    && String(job?.id) === receipt.jobId && String(job.run_id) === runId && job.run_attempt === 1
    && job.head_sha === receipt.controlSha && job.status === 'completed' && job.conclusion === 'success'
    && job.name === 'Inspect initial production Admin (initial-production-admin-'+operation+')'
    && Array.isArray(job.steps) && job.steps.filter(step => step.name === marker && step.conclusion === 'success').length === 1;
}

export function initialAdditions({databaseGrantor,schemaGrantor,columnGrantor}) {
  const rows = [['database',manifest.database,databaseGrantor,manifest.group,'CONNECT',false]];
  for (const schema of manifest.schemas) rows.push(['schema',schema,schemaGrantor,manifest.group,'USAGE',false]);
  for (const [table, permissions] of Object.entries(manifest.initialAdminOnly)) {
    for (const [privilege, columns] of Object.entries(permissions)) {
      for (const column of columns) rows.push(['column',table+'.'+column,columnGrantor,manifest.group,privilege,false]);
    }
  }
  return rows;
}

export function forecastHistoricalRaw(rows, grantors) {
  const byName = new Map(rows.map(row => [row.kind+' '+row.object_name, row]));
  if (byName.size !== rows.length) throw Error('ambiguous_pre_overlay_object');
  const additions = new Map();
  for (const [kind,name,grantor,,privilege] of initialAdditions(grantors)) {
    if (kind === 'database') continue;
    const key = kind+' '+name;
    if (!additions.has(key)) additions.set(key,{kind,name,grantor,privileges:new Set()});
    additions.get(key).privileges.add(privilege);
  }
  for (const [key,{kind,name,grantor,privileges}] of additions) {
    const original = byName.get(key);
    if ((!original && kind !== 'column') || (original && !/^\{.*\}$/.test(original.privileges))) throw Error('ambiguous_pre_overlay_acl');
    // PostgreSQL's historical reader hashes aclitem arrays in their stored order.
    const codes = [['INSERT','a'],['SELECT','r'],['UPDATE','w'],['USAGE','U']]
      .filter(([privilege]) => privileges.has(privilege)).map(([,code]) => code).join('');
    const item = manifest.group+'='+codes+'/'+grantor;
    const old = original?.privileges ?? '{}';
    byName.set(key,{kind,object_name:name,privileges:old === '{}' ? '{'+item+'}' : old.slice(0,-1)+','+item+'}'});
  }
  const compare = (a,b) => Buffer.compare(Buffer.from(a),Buffer.from(b));
  return hash([...byName.values()].sort((a,b) => compare(a.kind,b.kind) || compare(a.object_name,b.object_name)));
}

async function snapshotReaders(client,readers,readOnly=true) {
  readers ??= await loadVerifiedSchemaReaders();
  const {rows:[session]} = await client.query(`SELECT current_setting('transaction_read_only')=$1
    AND current_setting('transaction_isolation')='repeatable read' AND current_schemas(false)=ARRAY['pg_catalog']::name[] AS snapshot`,
  [readOnly ? 'on' : 'off']);
  if (session?.snapshot !== true) throw Error('read_only_snapshot_required');
  // Historical readers own their transactions. Keep their pinned query text and
  // hold this caller's original snapshot across every fingerprint.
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

export async function readStagedAdminCatalog(client,readers) {
  const {raw} = await snapshotReaders(client,readers,false);
  return {definitionSha256:DEFINITION,rawGrantSha256:raw.sha256};
}

export async function readPreOverlayBaseline(client,readers) {
  const {raw} = await snapshotReaders(client,readers);
  if (raw.sha256 !== BASE_GRANTS) throw Error('historical_grant_baseline_mismatch');
  const {rows:[global]} = await client.query(globalInventorySql,['[]']);
  if (!hex(global?.full_sha256) || global.full_sha256 !== global.projected_sha256
    || !Array.isArray(global.additions) || global.additions.length) throw Error('pre_overlay_acl_mismatch');
  return {definitionSha256:DEFINITION,rawGrantSha256:BASE_GRANTS,globalAclSha256:global.full_sha256};
}

export async function readInitialGrantForecast(client, before, readers) {
  const {raw,rows} = await snapshotReaders(client,readers);
  if (raw.sha256 !== BASE_GRANTS || before?.definitionSha256 !== DEFINITION || before.rawGrantSha256 !== raw.sha256) {
    throw Error('historical_grant_baseline_mismatch');
  }
  const {rows:[owners]} = await client.query(`SELECT
      (SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname=current_database()) AS database_owner,
      ARRAY(SELECT pg_get_userbyid(nspowner)::text FROM pg_namespace WHERE nspname=ANY($1::text[])) AS schema_owners,
      ARRAY(SELECT pg_get_userbyid(c.relowner)::text FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname||'.'||c.relname=ANY($2::text[]) AND c.relkind IN ('r','p')) AS table_owners,
      NOT EXISTS (SELECT FROM pg_roles WHERE rolname=$3) AS group_absent`,
    [manifest.schemas,Object.keys(manifest.initialAdminOnly),manifest.group]);
  const uniformOwner = (values, count) => Array.isArray(values) && values.length === count
    && values.every(value => value === values[0]) && ['postgres','lythaus_migrations'].includes(values[0]);
  if (owners?.database_owner !== 'postgres' || owners.group_absent !== true
    || !uniformOwner(owners.schema_owners,manifest.schemas.length)
    || !uniformOwner(owners.table_owners,Object.keys(manifest.initialAdminOnly).length)) throw Error('forecast_owner_or_existing_group');
  const grantors = {databaseGrantor:owners.database_owner,schemaGrantor:owners.schema_owners[0],columnGrantor:owners.table_owners[0]};
  const {rows:[global]} = await client.query(globalInventorySql,[JSON.stringify(initialAdditions(grantors))]);
  if (!hex(global?.full_sha256) || global.full_sha256 !== before.globalAclSha256 || global.projected_sha256 !== global.full_sha256
    || !Array.isArray(global.additions) || global.additions.length || !hex(global.forecast_sha256)
    || global.forecast_sha256 === global.full_sha256) throw Error('forecast_baseline_drift');
  return {...grantors,definitionSha256:DEFINITION,rawGrantSha256:forecastHistoricalRaw(rows,grantors),globalAclSha256:global.forecast_sha256};
}
