import { WorkerEntrypoint } from 'cloudflare:workers';
import { readArchiveHead } from './new-core-archive-head.mjs';

export class RecoveryObjectVersion extends WorkerEntrypoint {
  async observe(...args) {
    const { BACKUP_ID, REHEARSAL_RUN_ID, ARCHIVE_PREFIX } = this.env;
    if (args.length || typeof BACKUP_ID !== 'string' || !/^[a-z0-9]{12}$/.test(BACKUP_ID)
      || typeof REHEARSAL_RUN_ID !== 'string' || !/^[1-9][0-9]{0,15}$/.test(REHEARSAL_RUN_ID)
      || !['held','routine'].includes(ARCHIVE_PREFIX)) throw new Error('recovery_observer_scope');
    const key = ARCHIVE_PREFIX + '/new-core/' + BACKUP_ID + '/' + REHEARSAL_RUN_ID + '.age';
    const entry = await readArchiveHead(this.env,key);
    if (entry === null) return null;
    if (entry.key !== key || typeof entry.version !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(entry.version)
      || !Number.isSafeInteger(entry.size) || entry.size < 1 || entry.size > 128 * 1024 * 1024) {
      throw new Error('recovery_observer_metadata');
    }
    return {version:entry.version,bytes:entry.size};
  }
}

export default {fetch() { return new Response(null,{status:404}); }};
