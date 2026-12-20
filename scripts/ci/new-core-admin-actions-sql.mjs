import { adminLedgerScope } from './new-core-admin-ledger-sql.mjs';
import { waitlistDelta } from './new-core-admin-waitlist-sql.mjs';

const owner = 'lythaus_migrations';
const group = 'lythaus_production_admin';
const schemas = ['content', 'trust'];
const outcome = 'risk_class reviewer_panel_decision final_decision completed_reviewers total_weight overturn_weight uphold_weight winning_share required_adjudicators state policy_version evaluated_at resolved_at';
const rights = [
  ['identity.users', 'SELECT', 'display_name created_at'],
  ['identity.handles', 'SELECT', 'user_id handle handle_normalized'],
  ['identity.user_entitlements', 'SELECT', 'user_id subscription_tier'],
  ['moderation.cases', 'UPDATE', 'state resolved_at'],
  ['moderation.decisions', 'INSERT', 'id case_id outcome public_label policy_version decided_by'],
  ['moderation.enforcement_events', 'INSERT', 'id case_id subject_id action reason_code policy_version actor_id'],
  ['content.posts', 'SELECT', 'id author_id body declared_creation_mode moderation_source_event_id deleted_at published_at'],
  ['content.posts', 'UPDATE', 'moderation_state published_at updated_at'],
  ['content.comments', 'SELECT', 'id author_id body declared_creation_mode post_id parent_id moderation_source_event_id deleted_at'],
  ['content.comments', 'UPDATE', 'moderation_state updated_at'],
  ['content.content_declarations', 'SELECT', 'post_id'],
  ['content.content_declarations', 'UPDATE', 'public_label review_required updated_at'],
  ['moderation.appeals', 'SELECT', 'id case_id state appellant_id risk_class policy_version created_at expires_at resolved_at reviewer_panel_result_at'],
  ['moderation.appeals', 'UPDATE', 'state resolved_at reviewer_panel_result_at adjudicated_at'],
  ['moderation.reviewer_qualifications', 'SELECT', 'user_id state'],
  ['moderation.appeal_assignments', 'SELECT', 'id appeal_id reviewer_id state conflict_checked'],
  ['moderation.appeal_review_votes', 'SELECT', 'appeal_id assignment_id reviewer_id decision qualification_snapshot level_snapshot vote_weight_snapshot'],
  ['moderation.appeal_adjudications', 'SELECT', 'id appeal_id adjudicator_id adjudicator_role trained_snapshot decision'],
  ['moderation.appeal_adjudications', 'INSERT', 'id appeal_id adjudicator_id adjudicator_role trained_snapshot decision reason_code policy_version'],
  ['moderation.appeal_outcomes', 'SELECT', 'appeal_id reviewer_panel_decision completed_reviewers total_weight winning_share required_adjudicators state'],
  ['moderation.appeal_outcomes', 'INSERT', 'appeal_id ' + outcome],
  ['moderation.appeal_outcomes', 'UPDATE', outcome],
  ['moderation.appeal_outcome_effects', 'SELECT', 'appeal_id effect_type target_type target_id'],
  ['moderation.appeal_outcome_effects', 'INSERT', 'id appeal_id effect_type target_type target_id source_event_id'],
  ['trust.provenance_events', 'SELECT', 'content_id source_event_id'],
  ['trust.provenance_events', 'UPDATE', 'appeal_state final_decision'],
  ['trust.user_activity_events', 'SELECT', 'id user_id source_event_id event_type'],
  ['trust.user_activity_events', 'INSERT', 'id user_id actor_user_id event_type category source source_event_id correlation_id title explanation result reason_code policy_version object_type object_id reputation_effect appealable metadata retention_class retention_until created_at'],
  ['system.outbox_events', 'INSERT', 'id event_type aggregate_type aggregate_id actor_id payload'],
];
const tables = [...new Set([...rights.map(([name]) => name), 'system.schema_migrations',
  'marketing.waitlist_signups', 'system.audit_events', 'identity.admin_memberships'])].sort();
const namespaces = [...new Set(tables.map(name => name.split('.')[0]))];
export const additions = [
  ...schemas.map(name => ['schema', name, owner, group, 'USAGE', false]),
  ...rights.flatMap(([table, op, cols]) => cols.split(' ').map(col => ['column', table+'.'+col, owner, group, op, false])),
];
const after = waitlistDelta.concat(additions);
export const decisionReads = ['outcome','policy_version','decided_by'];
export const ledgerReads = ['id','subject_user_id','content_id','event_type','pillar','impact','status',
  'explanation_code','policy_version','appeal_id','effective_at','created_at'];
export const ledgerReadCheck = `SELECT count(*) AS cols,
    bool_and(NOT has_column_privilege(l.oid,t.oid,a.attnum,'SELECT') AND a.attacl IS NULL) AS denied,
    bool_and(has_column_privilege(l.oid,t.oid,a.attnum,'SELECT')
      AND a.attacl::text='{lythaus_runtime=r/lythaus_migrations}') AS granted
  FROM pg_class t JOIN pg_attribute a ON a.attrelid=t.oid CROSS JOIN pg_roles g CROSS JOIN pg_roles l
  WHERE t.oid='trust.reputation_events'::regclass AND t.relkind='r' AND t.relowner='lythaus_migrations'::regrole
    AND NOT (t.relrowsecurity OR t.relforcerowsecurity OR t.relhassubclass OR t.relhasrules OR t.relispartition)
    AND a.attnum>0 AND NOT a.attisdropped AND a.attname IN ('${ledgerReads.join("','")}')
    AND g.rolname='lythaus_runtime' AND NOT g.rolcanlogin AND l.rolname='pscale_api_ewk14m4mlqyx'
    AND l.rolcanlogin AND l.rolinherit AND pg_has_role(l.oid,g.oid,'USAGE')
    AND NOT EXISTS (SELECT FROM pg_roles WHERE oid IN (l.oid,g.oid)
      AND (rolsuper OR rolcreaterole OR rolcreatedb OR rolbypassrls OR rolreplication))
    AND (SELECT count(*) FROM pg_auth_members WHERE roleid IN (l.oid,g.oid) OR member IN (l.oid,g.oid))=2
    AND EXISTS (SELECT FROM pg_auth_members WHERE roleid=g.oid AND member=l.oid AND grantor='postgres'::regrole
      AND inherit_option AND NOT admin_option AND NOT set_option)
    AND EXISTS (SELECT FROM pg_auth_members WHERE roleid=g.oid AND member='postgres'::regrole
      AND NOT inherit_option AND admin_option AND NOT set_option)
    AND has_schema_privilege(l.oid,'trust','USAGE') AND NOT has_schema_privilege(l.oid,'trust','CREATE')
    AND NOT has_table_privilege(l.oid,t.oid,'SELECT,DELETE,TRUNCATE,TRIGGER,MAINTAIN')
    AND NOT has_any_column_privilege(l.oid,t.oid,'INSERT,UPDATE,REFERENCES,SELECT WITH GRANT OPTION')
    AND NOT EXISTS (SELECT FROM pg_attribute other WHERE other.attrelid=t.oid AND other.attnum>0 AND NOT other.attisdropped
      AND other.attname NOT IN ('${ledgerReads.join("','")}') AND (other.attacl IS NOT NULL
        OR has_column_privilege(l.oid,t.oid,other.attnum,'SELECT')))`;
const rereview = decisionReads.map(name=>['column','moderation.decisions.'+name,owner,group,'SELECT',false]);
const statements = [
  ...schemas.map(name => `GRANT USAGE ON SCHEMA ${name} TO ${group};`),
  ...rights.map(([table, op, cols]) => `GRANT ${op} (${cols.replaceAll(' ', ', ')}) ON ${table} TO ${group};`),
];
const matches = rows => `(SELECT count(*)=${rows.length} AND jsonb_agg(item) @> '${JSON.stringify(rows)}'::jsonb FROM extra)`;

const effectiveRights = entries => `SELECT count(*) AS checked, bool_and(allowed IS TRUE) AS granted,
  bool_and(allowed IS FALSE) AS denied FROM (
    SELECT CASE WHEN item->>0='schema' THEN has_schema_privilege(r.oid,n.oid,'USAGE')
      ELSE has_column_privilege(r.oid,c.oid,a.attnum,item->>4) END AS allowed
    FROM jsonb_array_elements('${JSON.stringify(entries)}'::jsonb) item
    JOIN pg_roles r ON r.rolname='pscale_api_llz7lfnin3rf'
    LEFT JOIN pg_namespace n ON n.nspname=split_part(item->>1,'.',1)
    LEFT JOIN pg_class c ON c.relnamespace=n.oid AND c.relname=split_part(item->>1,'.',2)
    LEFT JOIN pg_attribute a ON a.attrelid=c.oid AND a.attname=split_part(item->>1,'.',3)
      AND a.attnum>0 AND NOT a.attisdropped
  ) rights`;

export const effective = effectiveRights(additions);
export const rereviewEffective = effectiveRights(rereview);

function stateSql(readOnly,revision=false) {
  const before = revision ? after : waitlistDelta;
  const delta = revision ? rereview : additions;
  const rightsCheck=revision
    ? `SELECT d.checked,d.granted AND l.granted AS granted,d.denied AND l.denied AS denied
       FROM (${rereviewEffective}) d CROSS JOIN (${ledgerReadCheck}) l WHERE l.cols=12` : effective;
  return `${adminLedgerScope(readOnly,true)}, bounded AS (
    SELECT candidate FROM scope
    WHERE (SELECT count(*)=${namespaces.length} FROM pg_namespace WHERE nspname IN ('${namespaces.join("','")}')
      AND nspowner=current_user::regrole AND NOT has_schema_privilege(candidate,oid,'CREATE'))
    AND (SELECT count(*)=1 AND bool_and(m.role='administrator' AND m.active AND m.revoked_at IS NULL
        AND octet_length(m.access_subject_hmac)=32 AND u.status='locked' AND u.deleted_at IS NULL
        AND EXISTS (SELECT FROM system.audit_events e WHERE e.action='identity.first_admin_bootstrapped'
          AND e.actor_id=m.user_id AND e.target_type='admin_membership' AND e.target_id=m.user_id))
      FROM identity.admin_memberships m JOIN identity.users u ON u.id=m.user_id)
    AND (SELECT count(*)=${tables.length} FROM pg_class c WHERE oid IN (${tables.map(t=>"'"+t+"'::regclass").join(',')})
      AND c.relowner=current_user::regrole AND c.relkind='r' AND NOT c.relrowsecurity AND NOT c.relforcerowsecurity
      AND NOT c.relhassubclass AND NOT c.relhasrules AND NOT c.relispartition
      AND NOT EXISTS (SELECT FROM pg_trigger WHERE tgrelid=c.oid AND NOT tgisinternal))
    AND NOT EXISTS (SELECT FROM entries WHERE grantee='PUBLIC' AND kind IN ('schema','column','relation')
      AND split_part(name,'.',1) IN ('${namespaces.join("','")}','social','privacy'))
  )
SELECT coalesce((SELECT CASE
    WHEN denied AND ${matches(before)} THEN 'READY'
    WHEN granted AND ${matches(before.concat(delta))} THEN 'VERIFIED'
  END FROM bounded CROSS JOIN (${rightsCheck}) privileges WHERE checked=${delta.length}), 'STOP_DRIFT') AS state`;
}

export const checkSql = stateSql(true);
export const rereviewCheck = stateSql(true,true);
const transaction = (revision,commands) => `BEGIN ISOLATION LEVEL REPEATABLE READ READ WRITE;
SET LOCAL search_path=pg_catalog;
SET LOCAL row_security=off;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='15s';
SET LOCAL idle_in_transaction_session_timeout='20s';
DO $admin_actions$
DECLARE observed text;
BEGIN
  IF NOT pg_try_advisory_xact_lock(hashtext('lythaus-schema-migrations')) THEN
    RAISE EXCEPTION 'schema_operation_active';
  END IF;
  LOCK TABLE ${(revision?[...tables,'trust.reputation_events'].sort():tables).join(', ')} IN SHARE ROW EXCLUSIVE MODE;
  FOR phase IN 0..1 LOOP
    SELECT state INTO STRICT observed FROM (
${stateSql(false,revision)}
    ) snapshot;
    IF phase=0 THEN
      IF observed IS DISTINCT FROM 'READY' THEN RAISE EXCEPTION 'admin_actions_precondition'; END IF;
      ${commands.join('\n      ')}
    ELSIF observed IS DISTINCT FROM 'VERIFIED' THEN
      RAISE EXCEPTION 'admin_actions_postcondition';
    END IF;
  END LOOP;
END
$admin_actions$;
COMMIT;`;
export const transactionSql = transaction(false,statements);
export const rereviewSql = transaction(true,[
  'GRANT SELECT ('+decisionReads.join(', ')+') ON moderation.decisions TO '+group+';',
  'GRANT SELECT ('+ledgerReads.join(', ')+') ON trust.reputation_events TO lythaus_runtime;',
]);
