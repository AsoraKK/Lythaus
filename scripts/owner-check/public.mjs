import handler from '../../apps/lythaus-public-api/src/index.ts';
import { applicationEntry } from './application-entry.mjs';
import { WorkerEntrypoint } from 'cloudflare:workers';
import { ownerDatabase, transaction } from '@lythaus/db';

export class OwnerReports extends WorkerEntrypoint {
  async summary(name,ids,assertion,stamp) {
    const env=this.env;
    const version={id:env.WORKER_VERSION.id,tag:env.WORKER_VERSION.tag};
    const permit=await env.OWNER_AUTHORITY.report(version,assertion);
    if(!stamp || permit.stamp!==stamp || !Array.isArray(ids)) throw Error('report_denied');
    const controller=new AbortController();
    const current=()=>env.OWNER_AUTHORITY.current(stamp,permit.cutoff);
    const db=ownerDatabase(env.DB_APP_FRESH,{role:'pscale_api_ewk14m4mlqyx',cutoff:permit.cutoff,
      signal:controller.signal,current,uncertain:()=>controller.abort()});
    try {
      return await transaction(db,async client=>{
        await client.query('SET TRANSACTION READ ONLY');
        if(name==='activity' && ids.length>0 && ids.length<=100 && new Set(ids).size===ids.length
          && ids.every(id=>typeof id==='string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id))) {
          return (await client.query(`SELECT u.id,u.updated_at,
            COALESCE((SELECT max(e.created_at) FROM identity.account_events e
              WHERE e.user_id=u.id AND e.event_type='email_login'),u.created_at) AS last_login_at,
            (SELECT count(*)::int FROM identity.auth_sessions s
              WHERE s.user_id=u.id AND s.revoked_at IS NULL AND s.expires_at>now()) AS current_session_count
            FROM identity.users u WHERE u.id=ANY($1::uuid[])`,[ids])).rows;
        }
        if(ids.length) throw Error('report_scope');
        if(name==='verification') return (await client.query(`SELECT
          count(*) FILTER (WHERE COALESCE(c.verified_at,e.verified_at) IS NOT NULL)::int AS verified,
          count(*) FILTER (WHERE COALESCE(c.verified_at,e.verified_at) IS NULL)::int AS pending_verification
          FROM identity.users u LEFT JOIN identity.contact_emails c ON c.user_id=u.id
          LEFT JOIN identity.email_credentials e ON e.user_id=u.id WHERE u.status<>'deleted'`)).rows[0];
        if(name==='delivery') return (await client.query(`SELECT count(*) FILTER (WHERE state IN ('queued', 'processing'))::integer AS queued,
            count(*) FILTER (WHERE state IN ('provider_accepted', 'delivered', 'deferred', 'bounced', 'rejected', 'failed', 'complained'))::integer AS dispatched,
            count(*) FILTER (WHERE state IN ('bounced', 'rejected', 'failed', 'complained'))::integer AS failed,
            count(*) FILTER (WHERE created_at >= now() - interval '24 hours' AND accepted_at IS NOT NULL)::integer AS accepted_last_24_hours,
            count(*) FILTER (WHERE created_at >= now() - interval '24 hours' AND state = 'delivered')::integer AS delivered_last_24_hours,
            count(*) FILTER (WHERE created_at >= now() - interval '24 hours' AND (state IN ('bounced', 'rejected', 'failed', 'complained') OR provider_error_code IS NOT NULL))::integer AS failures_last_24_hours,
            max(updated_at) AS last_event_at
       FROM system.transactional_email_outbox`)).rows[0];
        throw Error('report_scope');
      });
    } catch { throw Error('report_unavailable'); }
  }
}

export default applicationEntry('public',handler,env=>env.OWNER_AUTHORITY,{runtime:"pscale_api_ewk14m4mlqyx"});
