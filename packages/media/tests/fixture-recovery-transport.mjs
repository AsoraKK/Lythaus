import { createHash } from 'node:crypto';

// Protocol fixture for existing handler suites. The coordinator and its SQL claims are exercised in protected-ingress.pg17.
export function fixtureRecoveryTransport(bucketFor) {
  const registered = new Map();
  const sha = bytes => createHash('sha256').update(bytes).digest('hex');
  const conflict = () => new Response(null, { status: 409 });
  return {
    async seed(name, key, bytes, options) {
      const object = await (await bucketFor(name)).put(key, bytes, options);
      registered.set(name + '/' + key, { version: object.version, sha256: sha(bytes) });
      return object;
    },
    async fetch(request) {
      const name = request.headers.get('x-source-bucket');
      const key = request.headers.get('x-source-key');
      const owner = request.headers.get('x-source-subject');
      if (!['approved', 'quarantine'].includes(name) || key?.split('/')[1] !== owner || !/\/g1(?:\.webp|\.png)?$/.test(key)) return conflict();
      const id = name + '/' + key;
      const source = await bucketFor(name);
      const head = await source.head(key);
      const prior = registered.get(id);
      if (prior?.version !== head?.version) return conflict();
      const action = new URL(request.url).pathname;
      if (action === '/lookup') return Response.json(prior?.version ? prior : { state: 'unwritten' });
      if (action === '/erase') {
        await source.delete(key);
        registered.set(id, { removed: true });
        return Response.json({ state: 'removed' });
      }
      if (action !== '/write' || prior?.removed) return conflict();
      const bytes = new Uint8Array(await request.arrayBuffer());
      const sha256 = sha(bytes);
      if (prior) return prior.sha256 === sha256 ? Response.json(prior, { headers: { 'x-fixture-replay': '1' } }) : conflict();
      const object = await source.put(key, bytes, { onlyIf: { etagDoesNotMatch: '*' },
        httpMetadata: { contentType: request.headers.get('content-type') },
        customMetadata: JSON.parse(request.headers.get('x-source-metadata') ?? '{}') });
      if (!object) return conflict();
      const receipt = { version: object.version, sha256 };
      registered.set(id, receipt);
      return Response.json(receipt);
    },
  };
}
