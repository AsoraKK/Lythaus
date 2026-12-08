import { type RecoveryBucket } from '@lythaus/media/private-recovery';
import {
  boundedBytes,
  sourceReference,
  lookupSource,
  writeSource,
  type RecoveryDependencies,
} from './protocol.ts';
import { eraseSource } from './erasure.ts';

const privateHeaders = { 'cache-control': 'private, no-store' };
export function createRecoveryService(actor: 'public' | 'jobs', deps: RecoveryDependencies) {
  return {
    async fetch(request: Request): Promise<Response> {
      const url = new URL(request.url);
      if (
        url.origin !== 'https://erasure-recovery.internal' ||
        url.search ||
        request.method !== 'POST' ||
        !['/write', '/lookup', '/erase'].includes(url.pathname)
      )
        return new Response(null, { status: 404, headers: privateHeaders });
      try {
        const ref = sourceReference(actor, url.pathname.slice(1), {
          bucket: request.headers.get('x-source-bucket') as RecoveryBucket,
          key: request.headers.get('x-source-key') ?? '',
          subjectId: request.headers.get('x-source-subject') ?? '',
        });
        let result;
        if (url.pathname === '/write') {
          const contentType = request.headers.get('content-type') ?? '';
          const raw = request.headers.get('x-source-metadata') ?? '{}';
          if (raw.length > 1800 || !/^[\w.+-]+\/[\w.+-]+$/.test(contentType)) throw new Error('invalid_metadata');
          const metadata = JSON.parse(raw);
          if (
            !metadata ||
            typeof metadata !== 'object' ||
            Array.isArray(metadata) ||
            Object.entries(metadata).some(
              ([k, v]) => !/^[a-zA-Z][\w-]{0,64}$/.test(k) || typeof v !== 'string' || v.length > 512,
            )
          )
            throw new Error('invalid_metadata');
          const length = request.headers.get('content-length');
          const bytes = await boundedBytes(request.body, length === null ? undefined : Number(length));
          result = await writeSource(deps, ref, bytes, contentType, metadata);
        } else if (url.pathname === '/lookup') result = await lookupSource(deps, ref);
        else result = { state: await eraseSource(deps, ref) };
        return Response.json(result, { headers: privateHeaders });
      } catch {
        return Response.json(
          { error: 'recovery_operation_unconfirmed' },
          { status: 409, headers: privateHeaders },
        );
      }
    },
  };
}
