import { CheckFailure } from './new-core-admin-hyperdrive-inventory.mjs';

const reviewErrors = new Set([
  'preflight_context_blocked','metadata_read_blocked','existing_gate_changed',
  'existing_branch_gate_changed','approval_history_unavailable','owner_review_not_recorded',
]);
const known = new Set([
  'login_or_group','session_or_fingerprint','incomplete_catalog','unexpected_rows',
  'login_or_group_missing_membership_or_role','login_or_group_identity_changed','login_or_group_membership_changed',
  'session_or_fingerprint_boundary','session_or_fingerprint_graph','session_or_fingerprint_acl',
  'runtime_proposals_changed','monthly_schema_changed','product_requirements_incomplete',
  'coordinator_role_unpinned','coordinator_permissions_unpinned','coordinator_grants_changed',
  'coordinator_views_changed','managed_production_role_unverified',
]);
const transport = new Set(['ECONNRESET','ETIMEDOUT','ENOTFOUND','ECONNREFUSED','EAI_AGAIN',
  'CERT_HAS_EXPIRED','ERR_TLS_CERT_ALTNAME_INVALID','UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY','SELF_SIGNED_CERT_IN_CHAIN']);
const states = new Set(['08001','08003','08004','08006','28000','28P01','42501','42601',
  '42703','42883','42P01','53300','57014','57P01','57P03','25006','25P02','3D000']);

export function diagnostic(stage,error) {
  const message = error?.message;
  const code = error?.code;
  if ((stage==='github_source_and_approval' || stage==='github_boundary_review') && reviewErrors.has(message)) {
    return {stage,reason:message};
  }
  if (states.has(code)) return {stage,reason:'postgres_error',sqlstate:code};
  if (transport.has(code)) return {stage,reason:code};
  if (known.has(message) || (error instanceof CheckFailure && /^[a-z][a-z0-9_]{1,79}$/.test(message))) {
    return {stage,reason:message};
  }
  return {stage,reason:'unexpected_failure'};
}

export function reportFailure(stage,error) {
  console.error('Service Hyperdrive operation stopped: '+JSON.stringify(diagnostic(stage,error)));
  process.exitCode=1;
}
