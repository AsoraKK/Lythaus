import { appendFileSync } from 'node:fs';
import { packet as getPacket } from './new-core-runtime-get-control.mjs';
import { packet } from './new-core-runtime-redemption-control.mjs';
import { applyRuntimeRedemption } from './new-core-runtime-get-apply.mjs';
import { inspectRuntimeRedemptionStep } from './new-core-service-login-check.mjs';

const mode = process.argv[2];
try {
  const receipt = mode==='apply' ? await applyRuntimeRedemption(process.env)
    : await inspectRuntimeRedemptionStep(process.env,mode);
  const expected = {before:'RUNTIME_GET_GRANTS_VERIFIED_READ_ONLY',apply:'REDEMPTION_COMMITTED',after:'REDEMPTION_VERIFIED_READ_ONLY'};
  if (receipt.status!==expected[mode] || receipt.packetSha256!==(mode==='before'?getPacket:packet)
    || ![receipt.aclSha256,receipt.membershipSha256].every(value=>/^[a-f0-9]{64}$/.test(value))) throw Error('unexpected_receipt');
  appendFileSync(process.env.GITHUB_STEP_SUMMARY,JSON.stringify(receipt)+'\n');
  const fingerprint = receipt.aclSha256+'-'+receipt.membershipSha256;
  if (mode==='apply') appendFileSync(process.env.GITHUB_OUTPUT,'fingerprint='+fingerprint+'\n');
  if (mode==='after' && process.env.COMMITTED_FINGERPRINT!==fingerprint) throw Error('commit_receipt_mismatch');
} catch (error) {
  const safe = ['get_readback_required','redemption_grantor_or_recipient_changed','redemption_delta_changed',
    'redemption_readback_changed','schema_operation_active','window_or_connection_closed','commit_outcome_unknown',
    'source_or_window_changed','owner_review_not_recorded','get_readback_or_review_missing','commit_receipt_mismatch'];
  console.error(safe.includes(error.message)?error.message:'runtime_redemption_unverified');
  console.error('Do not retry. Reconcile the Runtime readback before any further decision.');
  process.exitCode=1;
}
