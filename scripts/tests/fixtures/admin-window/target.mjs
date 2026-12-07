export default {
  fetch(request, env) {
    const headers = { 'cache-control':'no-store', 'x-fixture-version':env.WORKER_VERSION.id };
    if (request.method !== 'GET' || new URL(request.url).pathname !== '/health'
        || request.headers.has('cookie') || request.headers.has('cf-access-jwt-assertion')
        || request.headers.has('x-disposable-signed-identity')
        || request.headers.has('authorization')) return new Response(null, {status: 403, headers});
    return Response.json({ kind: env.KIND, version: env.WORKER_VERSION.id, run: env.RUN_ID },
      { headers });
  },
};
