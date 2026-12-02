import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { loadVerifiedSchemaReaders } from './lythaus-new-core-admin-inputs.mjs';
import { githubRead } from './planetscale-native-restore-evidence.mjs';
import { REPOSITORY } from './lythaus-new-core-schema-install-control.mjs';

const read = path => readFileSync(new URL('../../' + path, import.meta.url),'utf8');
export const globalInventorySql = read('database/planetscale/verification/new-core-initial-admin-acl.sql');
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

export async function readPreOverlayBaseline(client,readers) {
  const {raw} = await snapshotReaders(client,readers);
  if (raw.sha256 !== BASE_GRANTS) throw Error('historical_grant_baseline_mismatch');
  const {rows:[global]} = await client.query(globalInventorySql,['[]']);
  if (!hex(global?.full_sha256) || global.full_sha256 !== global.projected_sha256
    || !Array.isArray(global.additions) || global.additions.length) throw Error('pre_overlay_acl_mismatch');
  return {definitionSha256:DEFINITION,rawGrantSha256:BASE_GRANTS,globalAclSha256:global.full_sha256};
}
