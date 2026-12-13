import { databaseClientConfig, query, transaction } from '../../../packages/db/src/index.ts';
import { reconcileExpiredStandardMediaSessions } from '../../../apps/lythaus-jobs/src/index.ts';
import { lockExportPublication } from '../../../apps/lythaus-jobs/src/privacy-export-storage.ts';

export default {
  async fetch(request, env) {
    const action = new URL(request.url).pathname;
    const bindingName = { '/runtime': 'DB_APP_FRESH', '/jobs': 'DB_JOBS_FRESH', '/privacy': 'DB_PRIVACY_FRESH' }[action];
    if (!bindingName || request.method !== 'POST') return new Response(null, { status: 404 });
    const binding = env[bindingName];
    const config = databaseClientConfig(binding);
    if (!('host' in config) || typeof binding.connect !== 'function') throw Error('native_socket_required');
    const { userId, requestId, eventId, login } = await request.json();
    const identity = (await query(binding, `SELECT session_user=current_user AND current_user=$1 AS role,
      current_setting('cluster_name')='disposable-erasure' AND NOT pg_is_in_recovery()
      AND current_database()='lythaus_auth_test_erasure' AS target`, [login])).rows[0];
    if (!identity.role || !identity.target) throw Error('misbound_role_or_target');
    if (action === '/runtime') {
      await transaction(binding, async client => {
        await client.query('INSERT INTO identity.users(id) VALUES($1)', [userId]);
        await client.query("INSERT INTO privacy.requests(id,subject_id,request_type) VALUES($1,$2,'export')", [requestId,userId]);
      });
    } else if (action === '/jobs') {
      await reconcileExpiredStandardMediaSessions(env);
    } else {
      await transaction(binding, async client => {
        const state = await lockExportPublication(client, userId, requestId);
        if (state !== 'received') throw Error('unexpected_export_state');
        await client.query("INSERT INTO privacy.request_events(id,request_id,event_type) VALUES($1,$2,'fixture')", [eventId,requestId]);
      });
    }
    let membershipDelete = 'allowed';
    try { await query(binding, 'DELETE FROM identity.admin_memberships WHERE false'); }
    catch (error) { membershipDelete = error.code; }
    let migrationDelete = 'allowed';
    try { await query(binding, 'DELETE FROM system.schema_migrations WHERE false'); }
    catch (error) { migrationDelete = error.code; }
    return Response.json({target:identity.target, roleVerified:identity.role, membershipDelete, migrationDelete});
  },
};
