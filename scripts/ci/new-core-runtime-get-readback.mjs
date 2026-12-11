import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL('../../database/planetscale/' + path, import.meta.url), 'utf8').replaceAll('\r\n','\n');
const packetSha256 = 'ab5029692042c25c4ba59ae75c2d2d11fab8182263cf1bbf695c4b0ce3c2f66f';
const group = 'lythaus_runtime';
const grantor = 'lythaus_migrations';
const columns = {
  'editorial.publications': ['id','title','post_id','published_at'],
  'trust.reward_redemptions': ['id','user_id','reward_id','reward_level','reward_title','redeemed_at','status'],
};
const expectedEntries = [['schema','editorial',grantor,group,'USAGE',false],
  ...Object.entries(columns).flatMap(([table,names]) => names.map(name => ['column',table + '.' + name,grantor,group,'SELECT',false]))];

// Extend only the result projection. Keep the reviewed catalog, PUBLIC defaults
// and role graph identical to those used for the original credential receipt.
const contract = read('verification/new-core-managed-production-contract.sql').trimEnd();
const ending = 'FROM candidate c CROSS JOIN class a;';
if (!contract.endsWith(ending)) throw Error('runtime_get_catalog_changed');
const catalog = contract.slice(0,-ending.length) + `,
  (SELECT count(*)::int FROM effective_acl WHERE item IN (SELECT value::text FROM jsonb_array_elements($4::jsonb))) AS packet_entries,
  (SELECT count(DISTINCT item)::int FROM effective_acl WHERE item IN (SELECT value::text FROM jsonb_array_elements($4::jsonb))) AS distinct_entries,
  (SELECT encode(sha256(convert_to(string_agg(item,E'\\n' ORDER BY item COLLATE "C"),'UTF8')),'hex') FROM effective_acl
    WHERE item NOT IN (SELECT value::text FROM jsonb_array_elements($4::jsonb))) AS original_acl_sha256
` + ending;

export async function canReadZeroRows(client, select) {
  await client.query('SAVEPOINT read_probe');
  try {
    if ((await client.query(select)).rowCount !== 0) throw Error('unexpected_rows');
  } catch (error) {
    await client.query('ROLLBACK TO SAVEPOINT read_probe');
    if (error.code !== '42501') throw error;
    return false;
  } finally {
    await client.query('RELEASE SAVEPOINT read_probe');
  }
  return true;
}

export async function readRuntimeRecipientCatalog(client, pin) {
  if (pin.group !== group || pin.roleId !== 'ewk14m4mlqyx'
    || createHash('sha256').update(read('proposals/new-core-runtime-news-rewards-reads.sql.proposal')).digest('hex') !== packetSha256) {
    throw Error('runtime_get_packet_changed');
  }
  const result = await client.query(catalog, ['pscale_api_' + pin.roleId,group,'xwkb9quljkzd',JSON.stringify(expectedEntries)]);
  const row = result.rows[0];
  if (result.rowCount !== 1 || !row.candidate_boundary || !row.class_boundary
    || row.graph_sha256 !== pin.forecastGraphSha256 || row.original_acl_sha256 !== pin.classAclSha256) {
    throw Error('runtime_get_boundary_changed');
  }
  const absent = row.packet_entries === 0 && row.grant_sha256 === pin.classAclSha256;
  if (!absent && (row.packet_entries !== expectedEntries.length || row.distinct_entries !== expectedEntries.length
    || row.grant_sha256 === pin.classAclSha256)) throw Error('runtime_get_partial_grant');
  return {row,absent};
}

export async function readRuntimeGetPermissions(client, pin) {
  const {row,absent} = await readRuntimeRecipientCatalog(client,pin);
  if (!row.primary_session) throw Error('runtime_get_boundary_changed');
  const expectedAccess = !absent;
  for (const [table,names] of Object.entries(columns)) {
    const allowed = await canReadZeroRows(client,'SELECT ' + names.join(',') + ' FROM ' + table + ' LIMIT 0');
    if (allowed !== expectedAccess) throw Error('runtime_get_effective_access_changed');
  }
  if (absent) return {status:'RUNTIME_GET_GRANTS_ABSENT',packetSha256,aclSha256:row.grant_sha256,
    membershipSha256:row.graph_sha256,deniedReads:Object.keys(columns).length};
  return {status:'RUNTIME_GET_GRANTS_VERIFIED_READ_ONLY',packetSha256,aclSha256:row.grant_sha256,
    membershipSha256:row.graph_sha256,schemaUsage:1,columnSelects:11};
}
