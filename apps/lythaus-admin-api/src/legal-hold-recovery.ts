import { query, type HyperdriveBinding } from '@lythaus/db';

type Counts = { protected: number; pending: number; irrecoverable: number };

export async function legalHoldRecoveryCounts(binding: HyperdriveBinding, holdIds: string[]): Promise<Map<string, Counts>> {
  const counts = new Map<string, Counts>();
  if (!holdIds.length) return counts;
  try {
    const result = await query<Counts & { id: string }>(binding,
      `SELECT h.id, r.protected, r.pending, r.irrecoverable
         FROM unnest($1::uuid[]) AS h(id)
         CROSS JOIN LATERAL privacy.erasure_hold_recovery_status(h.id) AS r`, [holdIds]);
    for (const { id, protected: retained, pending, irrecoverable } of result.rows) {
      counts.set(id, { protected: retained, pending, irrecoverable });
    }
  } catch {
    // Hold placement commits independently. An unavailable receipt is never reported as zero affected objects.
  }
  return counts;
}
