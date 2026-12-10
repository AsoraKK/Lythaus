import { Client } from 'pg';
import { databaseClientConfig } from '../../packages/db/src/index.ts';
import { holdLoadSession } from './new-core-physical-load-session.mjs';

export default {
  async fetch(request,env) {
    if (env.PHYSICAL_LOAD_ENABLED !== 'true' || request.method !== 'POST'
      || typeof env.PHYSICAL_PROBE_SECRET !== 'string' || env.PHYSICAL_PROBE_SECRET.length < 43
      || request.headers.get('authorization') !== 'Bearer '+env.PHYSICAL_PROBE_SECRET) return new Response(null,{status:404});
    try {
      if (!env.DB_LOAD || typeof env.DB_LOAD.connect !== 'function') throw Error('native_binding_required');
      const client=new Client({...databaseClientConfig(env.DB_LOAD),connectionTimeoutMillis:10000,
        statement_timeout:3000,query_timeout:5000});
      return Response.json(await holdLoadSession(client,env.PHYSICAL_ROLE,request.signal),{headers:{'cache-control':'no-store'}});
    } catch {
      return Response.json({status:'LOAD_SESSION_STOPPED'},{status:503,headers:{'cache-control':'no-store'}});
    }
  },
};
