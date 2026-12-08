import { type DatabaseClient } from '@lythaus/db';
import { findRecoverySource, writeRecoverySource, type RecoveryService } from '@lythaus/media/private-recovery';

export async function lockExportPublication(client: DatabaseClient, subjectId: string, requestId: string) {
  const current = await client.query<{state:string}>(`SELECT state FROM privacy.requests
    WHERE id = $1 AND subject_id = $2 AND request_type = 'export' FOR UPDATE`, [requestId, subjectId]);
  if (!current.rows[0]) throw new Error('privacy_export_request_not_found');
  if (!['received','processing','completed'].includes(current.rows[0].state)) throw new Error('privacy_export_request_unavailable');
  const account = await client.query<{status:string;deleted_at:Date|null}>(
    'SELECT status, deleted_at FROM identity.users WHERE id = $1 FOR NO KEY UPDATE', [subjectId]);
  if (account.rows[0]?.status !== 'active' || account.rows[0].deleted_at !== null) throw new Error('privacy_export_account_unavailable');
  return current.rows[0].state;
}

export async function storePrivateExportObject(service: RecoveryService | undefined, subjectId: string, requestId: string, bytes: Uint8Array) {
  const ref = {bucket:'exports' as const, subjectId, key:`exports/${subjectId}/${requestId}/g1.json`};
  const existing = await findRecoverySource(service, ref);
  if (existing) return existing;
  try {
    return await writeRecoverySource(service, ref, bytes, 'application/json');
  } catch (error) {
    const committed = await findRecoverySource(service, ref);
    if (!committed) throw error;
    return committed;
  }
}
