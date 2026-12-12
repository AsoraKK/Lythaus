import { readRuntimeRecipientCatalog } from './new-core-runtime-get-readback.mjs';
import { contract, branch } from './new-core-service-session-inputs.mjs';
import { connectorEntries, runtimeCatalog } from './new-core-service-session-runtime.mjs';
import { inspectConnectorSession } from './new-core-service-session.mjs';
import { deletesMatchReviewedGroup } from './new-core-service-hyperdrive-permissions.mjs';
import { packet } from './new-core-runtime-redemption-control.mjs';

const authority = `WITH target AS (
    SELECT 'lythaus_runtime'::regrole AS recipient, 'pscale_api_ewk14m4mlqyx'::regrole AS login,
      'trust.reward_redemptions'::regclass AS relation
  )
  SELECT c.relkind='r' AND c.relowner=current_user::regrole AND NOT c.relrowsecurity
    AND NOT has_any_column_privilege(t.login,c.oid,'INSERT')
    AND NOT has_any_column_privilege(t.recipient,c.oid,'INSERT')
    AND has_schema_privilege(t.login,'trust','USAGE')
    AND (SELECT count(*)=5 FROM pg_attribute a WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped
      AND a.attname IN ('id','user_id','reward_id','reward_level','reward_title')
      AND has_column_privilege(current_user,c.oid,a.attnum,'INSERT WITH GRANT OPTION'))
    AND EXISTS (SELECT FROM pg_auth_members WHERE member=t.login AND roleid=t.recipient
      AND inherit_option AND NOT set_option AND NOT admin_option)
    AND (SELECT count(*)=1 FROM pg_roles r WHERE r.rolcanlogin AND NOT r.rolsuper
      AND (pg_has_role(r.oid,t.recipient,'USAGE') OR pg_has_role(r.oid,t.recipient,'SET'))) AS authorized
  FROM target t JOIN pg_class c ON c.oid=t.relation`;

export async function requireRedemptionBaseline(client,pin) {
  const {absent} = await readRuntimeRecipientCatalog(client,pin);
  if (absent) throw Error('get_readback_required');
  const {rows:[result]} = await client.query(authority);
  if (!result?.authorized) throw Error('redemption_grantor_or_recipient_changed');
}

export async function redemptionCatalog(client,pin) {
  const {rowCount,rows:[row]} = await client.query(runtimeCatalog(contract),
    ['pscale_api_'+pin.roleId,pin.group,branch,JSON.stringify(connectorEntries)]);
  if (pin.roleId!=='ewk14m4mlqyx' || pin.group!=='lythaus_runtime' || rowCount!==1
    || !row.candidate_boundary || !row.class_boundary || row.graph_sha256!==pin.forecastGraphSha256
    || row.original_acl_sha256!==pin.classAclSha256 || row.grant_sha256===pin.classAclSha256
    || row.packet_entries!==17 || row.distinct_entries!==17) throw Error('redemption_delta_changed');
  return row;
}

export async function readRuntimeRedemption(client,pin) {
  const row = await redemptionCatalog(client,pin);
  const {checks} = await inspectConnectorSession(client,pin);
  if (!row.primary_session || !deletesMatchReviewedGroup(checks)
    || checks.some(c=>!(c.category==='deletion inventory' && c.privilege==='DELETE')
      && c.expected!==null && c.actual!==c.expected)) {
    throw Error('redemption_readback_changed');
  }
  return {status:'REDEMPTION_VERIFIED_READ_ONLY',packetSha256:packet,aclSha256:row.grant_sha256,
    membershipSha256:row.graph_sha256,columnInserts:5};
}
