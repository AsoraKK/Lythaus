import { createHash } from 'node:crypto';
import { capacityLogins, coordinatorPin } from './new-core-physical-capacity-budget.mjs';

export function coordinatorServicePin(source=coordinatorPin) {
  capacityLogins(source);
  const {managedRoleId:roleId,classAclSha256,forecastGraphSha256}=source;
  if (![classAclSha256,forecastGraphSha256].every(value=>typeof value==='string' && /^[0-9a-f]{64}$/.test(value))
    || classAclSha256===forecastGraphSha256) throw Error('coordinator_permissions_unpinned');
  return {roleId,classAclSha256,forecastGraphSha256,group:'lythaus_auth_acceptance',providerName:'lythaus-production-auth-acceptance'};
}

export async function verifyCoordinatorViews(client,checks) {
  const grants=checks.filter(row=>row.category==='reviewed grant').map(row=>[row.kind,row.object,row.privilege].join(' ')).sort();
  const {rows:views}=await client.query(`SELECT relname,pg_get_userbyid(relowner) AS owner,
    reloptions,pg_get_viewdef(oid,false) AS definition FROM pg_class
    WHERE relnamespace='system'::regnamespace AND relkind='v' AND starts_with(relname::text,'acceptance_')
    ORDER BY relname COLLATE "C"`);
  const hash=items=>createHash('sha256').update(JSON.stringify(items)).digest('hex');
  if (grants.length!==76 || hash(grants)!=='84657177336db173917d6d980c6081c1d3bcb6c0536f3474c5d98fecf42c587d') {
    throw Error('coordinator_grants_changed');
  }
  if (views.length!==6 || hash(views)!=='d31aecbe0e4f4267053d1775fe4b9cd1962b298ddf3c8ad9beecb84028bf12da') {
    throw Error('coordinator_views_changed');
  }
}

export const coordinatorProbes = [
  ['SELECT run_id,event_type,occurred_at FROM system.production_auth_acceptance_events LIMIT 0',true],
  ['SELECT * FROM system.acceptance_mail_observations LIMIT 0',true],
  ['SELECT * FROM system.acceptance_verifications LIMIT 0',true],
  ['SELECT * FROM system.acceptance_mail_discrepancies LIMIT 0',true],
  ['SELECT * FROM system.acceptance_resets LIMIT 0',true],
  ['SELECT * FROM system.acceptance_accounts LIMIT 0',true],
  ['SELECT action,target_id,correlation_id,created_at,metadata FROM system.acceptance_audit LIMIT 0',true],
  ['SELECT token_hash FROM identity.email_verification_tokens LIMIT 0',false],
  ['SELECT token_hash FROM identity.password_reset_tokens LIMIT 0',false],
  ['SELECT provider_message_id FROM system.transactional_email_outbox LIMIT 0',false],
  ['SELECT * FROM identity.admin_memberships LIMIT 0',false],
  ['SELECT * FROM system.audit_events LIMIT 0',false],
];
