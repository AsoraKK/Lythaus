import { planetScaleServiceTokenAuthorizationHeader } from '../planetscale/service-token-auth.mjs';

const base = 'https://api.planetscale.com/v1/organizations/lythaus/databases/lythaus-new-core';

export async function readNewCoreCheckpoint(token, backupId, fetchImpl = fetch) {
  if (typeof backupId !== 'string' || !/^[a-z0-9]{12}$/.test(backupId)) throw Error('checkpoint_id');
  const authorization = planetScaleServiceTokenAuthorizationHeader(token);
  const [db, branch, backup] = await Promise.all(['', '/branches/main', '/branches/main/backups/' + backupId].map(async path => {
    try {
      const response = await fetchImpl(base + path, { method: 'GET', redirect: 'error',
        headers: { Authorization: authorization, Accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
      if (response.ok) return await response.json();
    } catch {}
    throw Error('checkpoint_provider_read');
  }));
  if (db?.id !== '87dbkhprjh30' || db.name !== 'lythaus-new-core' || db.kind !== 'postgresql'
    || branch?.id !== 'xwkb9quljkzd' || branch.name !== 'main' || branch.kind !== 'postgresql'
    || backup?.id !== backupId || backup.database_branch?.id !== branch.id || backup.database_branch.name !== branch.name) {
    throw Error('checkpoint_identity');
  }
  return { branch, backup };
}
