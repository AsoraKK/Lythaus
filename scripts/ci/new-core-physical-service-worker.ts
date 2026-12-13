import { Client } from 'pg';
import { databaseClientConfig } from '../../packages/db/src/index.ts';
import { inspectConnectorSession, inspectInstalledViewSession } from './new-core-service-session.mjs';
import { inspectPhysicalService } from './new-core-physical-service-session.mjs';
import { coordinatorServicePin } from './new-core-service-session-coordinator.mjs';
import pins from '../../database/planetscale/verification/new-core-production-service-memberships.json';

const bindings = {runtime:'DB_APP_FRESH',jobs:'DB_JOBS_FRESH',privacy:'DB_PRIVACY_FRESH',coordinator:'DB_ADMIN_FRESH'};
export default {
  async fetch(request,env) {
    // This diagnostic must be deployed without public routes or workers.dev.
    const role = env.PHYSICAL_ROLE;
    if (request.method !== 'POST' || !Object.hasOwn(bindings,role)
      || typeof env.PHYSICAL_PROBE_SECRET !== 'string' || env.PHYSICAL_PROBE_SECRET.length < 43
      || request.headers.get('authorization') !== 'Bearer '+env.PHYSICAL_PROBE_SECRET) return new Response(null,{status:404});
    try {
      const binding = env[bindings[role]];
      if (!binding || typeof binding.connect !== 'function') throw Error('native_binding_required');
      const pin = role==='coordinator'?coordinatorServicePin():pins.find(p=>p.group==='lythaus_'+role);
      if (!pin) throw Error('role_pin_missing');
      const client = new Client({...databaseClientConfig(binding),connectionTimeoutMillis:10000,
        statement_timeout:15000,query_timeout:17000});
      const inspect = role==='coordinator' ? inspectConnectorSession : inspectInstalledViewSession;
      const result = await inspectPhysicalService({client,pin,inspect});
      return Response.json(result,{headers:{'cache-control':'no-store'}});
    } catch (error) {
      const allowed = ['login_or_group','session_or_fingerprint','monthly_schema_changed','physical_service_permissions_unqualified',
        'coordinator_grants_changed','coordinator_views_changed'];
      const reason = error instanceof Error && allowed.includes(error.message) ? error.message : 'unavailable';
      return Response.json({status:'PHYSICAL_SERVICE_CHECK_FAILED',reason},{status:503,headers:{'cache-control':'no-store'}});
    }
  },
};
