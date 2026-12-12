import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { canReadZeroRows } from './new-core-service-session.mjs';
import { columns, expectedEntries, group, runtimeCatalog } from './new-core-service-session-runtime.mjs';

export { canReadZeroRows };

const read = path => readFileSync(new URL('../../database/planetscale/' + path, import.meta.url), 'utf8').replaceAll('\r\n','\n');
const packetSha256 = 'ab5029692042c25c4ba59ae75c2d2d11fab8182263cf1bbf695c4b0ce3c2f66f';
const catalog = runtimeCatalog(read('verification/new-core-managed-production-contract.sql'));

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
