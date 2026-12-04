import { pathToFileURL } from 'node:url';
import { APPLICATION_SCHEMAS } from './product-integrity-schema-contract.mjs';
import { loadVerifiedSchemaReaders } from './lythaus-new-core-admin-inputs.mjs';
import { globalInventorySql, initialAdditions } from './new-core-initial-admin-overlay.mjs';
import { destination } from './new-core-managed-production-roles.mjs';
import { enrollmentSql } from './new-core-production-admin-stage-2.mjs';

const proposal = destination.initialAdminOverlayProposal;
const staged = proposal.after;
const group = 'lythaus_production_admin';
const login = 'pscale_api_llz7lfnin3rf';
export const membershipGrant = 'GRANT lythaus_production_admin TO pscale_api_llz7lfnin3rf WITH INHERIT TRUE, SET FALSE, ADMIN FALSE GRANTED BY postgres;';
const literal = value => "'" + value.replaceAll("'", "''") + "'";
const schemas = 'ARRAY[' + APPLICATION_SCHEMAS.map(literal).join(',') + ']';
const additions = initialAdditions({databaseGrantor:'postgres', schemaGrantor:'lythaus_migrations', columnGrantor:'lythaus_migrations'});

// Keep the original reader's selected columns, ordering and compact JSON serialization.
async function historicalDigest(reader) {
  let select;
  await reader({query: async (sql, params) => {
    if (['BEGIN READ ONLY','SET LOCAL search_path = pg_catalog','COMMIT'].includes(sql)) return {rows:[]};
    if (select || !sql.startsWith('SELECT kind, object_name,') || JSON.stringify(params) !== JSON.stringify([APPLICATION_SCHEMAS])) {
      throw Error('unexpected_historical_reader');
    }
    select = sql.replaceAll('$1',schemas);
    return {rows:[]};
  }});
  if (!select) throw Error('missing_historical_reader');
  return `SELECT encode(sha256(convert_to('[' || string_agg(row_to_json(v)::text, ','
    ORDER BY v.kind COLLATE "C", v.object_name COLLATE "C") || ']', 'UTF8')), 'hex') AS sha FROM (${select}) v`;
}

// The output is SQL for review. This module opens no network or database connection.
export async function membershipChecks({ directSession = false } = {}) {
  // Stage 2 commit receipt, run 47296820202, job 144918361562.
  if (proposal.roleId !== 'llz7lfnin3rf' || proposal.group !== group ||
      proposal.databaseId !== '87dbkhprjh30' || proposal.branchId !== 'xwkb9quljkzd' ||
      staged.globalAclSha256 !== '6bf74af03febe2e441c8889cebcbb7ba4b2fea8d063ad9c2691ecf2276155cea' ||
      staged.rawGrantSha256 !== '697a9ce65e8bcd6761100d14d7bfa89c4c734db792884bc3fd619660a4c12181') {
    throw Error('stage2_receipt_mismatch');
  }
  const readers = await loadVerifiedSchemaReaders();
  const globalAcl = globalInventorySql.trim().replaceAll('\r\n','\n').replace(/;$/, '').replace('$1', "'[]'");
  // The application login may read only its reviewed columns. The independent
  // operator readback also verifies the complete private enrollment records.
  const extraCte = directSession ? '' : `,
    enrollment AS (${enrollmentSql})`;
  const sessionChecks = directSession ? `current_user=session_user AND current_user=c.rolname
      AND current_setting('transaction_read_only')='on'
      AND current_setting('transaction_isolation')='repeatable read' AS authenticated_session,
    (SELECT count(*)=1 AND count(*) FILTER (WHERE m.role='administrator' AND m.active
      AND m.revoked_at IS NULL AND octet_length(m.access_subject_hmac)=32
      AND u.status='locked' AND u.deleted_at IS NULL)=1
      FROM identity.admin_memberships m LEFT JOIN identity.users u ON u.id=m.user_id) AS membership_read`
    : `enrollment.preserved AS enrollment,
    (SELECT encode(sha256(convert_to(jsonb_build_array(to_jsonb(m),to_jsonb(u),to_jsonb(f),to_jsonb(a))::text,'UTF8')),'hex')
      FROM identity.admin_memberships m JOIN identity.users u ON u.id=m.user_id
      JOIN system.audit_events a ON a.actor_id=u.id AND a.target_id=u.id AND a.action='identity.first_admin_bootstrapped'
      CROSS JOIN system.feature_flags f WHERE f.flag_key='identity.first_admin_bootstrap_consumed') AS enrollment_digest`;
  return `WITH acl AS (${globalAcl}),
    historical AS (${await historicalDigest(readers.schemaGrantFingerprint)}),
    definition AS (${await historicalDigest(readers.schemaDefinitionFingerprint)}),
    candidate AS (SELECT * FROM pg_roles WHERE rolname='${login}'),
    grp AS (SELECT * FROM pg_roles WHERE rolname='${group}'),
    expected AS (SELECT value AS entry FROM jsonb_array_elements(${literal(JSON.stringify(additions))}::jsonb)),
    app AS (SELECT oid,nspname FROM pg_namespace WHERE nspname=ANY(${schemas})),
    effective_columns AS (
      SELECT app.nspname||'.'||t.relname||'.'||a.attname AS col, privilege
      FROM candidate c CROSS JOIN app JOIN pg_class t ON t.relnamespace=app.oid
      JOIN pg_attribute a ON t.oid=a.attrelid AND a.attnum>0 AND NOT a.attisdropped
      CROSS JOIN unnest(ARRAY['SELECT','INSERT','UPDATE','REFERENCES']) privilege
      WHERE t.relkind IN ('r','p','v','m','f') AND has_column_privilege(c.oid,t.oid,a.attnum,privilege)
    ), allowed AS (SELECT entry->>1 AS col, entry->>4 AS privilege FROM expected WHERE entry->>0='column' AND $1)${extraCte}
  SELECT current_database()='postgres' AND NOT pg_is_in_recovery()
      AND current_setting('server_version_num')::int/10000=17
      AND 'xwkb9quljkzd'=ANY(regexp_split_to_array(current_setting('cluster_name'),'[^a-z0-9]+'))
      AND current_schemas(false)=ARRAY['pg_catalog']::name[] AS target,
    acl.full_sha256='${staged.globalAclSha256}' AND historical.sha='${staged.rawGrantSha256}'
      AND definition.sha='${staged.definitionSha256}' AND acl.projected_sha256='${proposal.before.globalAclSha256}'
      AND jsonb_array_length(acl.additions)=42 AND NOT EXISTS
        (SELECT FROM expected WHERE NOT acl.additions @> jsonb_build_array(entry)) AS staged_fingerprints,
    NOT (g.rolcanlogin OR g.rolinherit OR g.rolsuper OR g.rolcreaterole OR g.rolcreatedb OR g.rolreplication OR g.rolbypassrls)
      AND c.rolcanlogin AND c.rolinherit AND NOT (c.rolsuper OR c.rolcreatedb OR c.rolcreaterole OR c.rolreplication OR c.rolbypassrls)
      AND (c.rolvaliduntil IS NULL OR c.rolvaliduntil='infinity'::timestamptz)
      AND NOT EXISTS (SELECT FROM pg_shdepend WHERE refclassid='pg_authid'::regclass
        AND refobjid IN (g.oid,c.oid) AND deptype='o')
      AND NOT EXISTS (SELECT FROM pg_db_role_setting WHERE setrole IN (c.oid,g.oid))
      AND NOT EXISTS (SELECT FROM pg_user_mappings WHERE umuser IN (0,c.oid,g.oid)) AS roles,
    (SELECT count(*) FROM pg_auth_members WHERE member IN (c.oid,g.oid) OR roleid IN (c.oid,g.oid))=1+$1::int
      AND EXISTS (SELECT FROM pg_auth_members WHERE roleid=g.oid AND member='postgres'::regrole
        AND admin_option AND NOT inherit_option AND NOT set_option)
      AND EXISTS (SELECT FROM pg_auth_members WHERE roleid=g.oid AND member=c.oid AND grantor='postgres'::regrole
        AND inherit_option AND NOT set_option AND NOT admin_option)=$1
      AND pg_has_role(c.oid,g.oid,'USAGE')=$1 AND NOT pg_has_role(c.oid,g.oid,'SET')
      AND NOT pg_has_role(c.oid,'postgres','SET') AS membership,
    NOT EXISTS (SELECT * FROM effective_columns EXCEPT SELECT * FROM allowed)
      AND NOT EXISTS (SELECT * FROM allowed EXCEPT SELECT * FROM effective_columns) AS exact_column_access,
    NOT EXISTS (SELECT FROM pg_database WHERE has_database_privilege(c.oid,oid,'CREATE'))
      AND NOT EXISTS (SELECT FROM pg_namespace WHERE has_schema_privilege(c.oid,oid,'CREATE'))
      AND NOT EXISTS (SELECT FROM app JOIN pg_class t ON t.relnamespace=app.oid
        WHERE t.relkind IN ('r','p','v','m','f') AND has_table_privilege(c.oid,t.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN'))
      AND NOT EXISTS (SELECT FROM app JOIN pg_proc f ON f.pronamespace=app.oid WHERE has_function_privilege(c.oid,f.oid,'EXECUTE'))
      AND NOT EXISTS (SELECT FROM app JOIN pg_class s ON s.relnamespace=app.oid WHERE
        CASE WHEN s.relkind='S' THEN has_sequence_privilege(c.oid,s.oid,'USAGE,SELECT,UPDATE') ELSE false END)
      AND NOT EXISTS (SELECT FROM app WHERE $1 AND app.nspname IN (SELECT entry->>1 FROM expected WHERE entry->>0='schema')
        AND NOT has_schema_privilege(c.oid,app.oid,'USAGE'))
      AS privilege_boundary,
    ${sessionChecks}
  FROM acl,historical,definition,candidate c,grp g${directSession ? '' : ',enrollment'}`;
}

export async function renderMembershipPacket(mode, start) {
  if (!['before','transaction','after'].includes(mode)) throw Error('expected_before_transaction_or_after');
  const checks = await membershipChecks();
  const settings = "SET LOCAL search_path = pg_catalog;\nSET LOCAL TIME ZONE 'UTC';\nSET LOCAL row_security = off;\nSET LOCAL statement_timeout = '30s';\nSET LOCAL lock_timeout = '3s';";
  if (mode !== 'transaction') {
    if (start !== undefined) throw Error('unexpected_readback_window');
    return `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;\n${settings}\n${checks.replaceAll('$1',mode === 'after' ? 'true' : 'false')};\nCOMMIT;`;
  }
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(start ?? '') ||
      new Date(start).toISOString() !== start.replace('Z','.000Z')) throw Error('exact_utc_start_required');
  return `BEGIN ISOLATION LEVEL REPEATABLE READ READ WRITE;
${settings}
DO $stage3$
DECLARE
  starts CONSTANT timestamptz := '${start}';
  checks CONSTANT text := $catalog$${checks}$catalog$;
  verdict record;
  original_enrollment text;
  phase integer;
BEGIN
  IF NOT pg_has_role(session_user,'postgres','SET') THEN RAISE EXCEPTION 'stage3_operator'; END IF;
  SET LOCAL ROLE postgres;
  IF current_database()<>'postgres' OR pg_is_in_recovery()
    OR NOT ('xwkb9quljkzd'=ANY(regexp_split_to_array(current_setting('cluster_name'),'[^a-z0-9]+')))
    OR NOT EXISTS (SELECT FROM pg_database WHERE datname=current_database() AND datdba=current_user::regrole)
    OR NOT EXISTS (SELECT FROM pg_roles WHERE rolname=current_user AND rolcreaterole AND NOT rolsuper)
    THEN RAISE EXCEPTION 'stage3_target_or_grantor'; END IF;
  IF NOT pg_try_advisory_xact_lock(hashtext('lythaus-schema-migrations')) THEN RAISE EXCEPTION 'stage3_conflict'; END IF;
  FOR phase IN 0..1 LOOP
    IF clock_timestamp()<starts OR clock_timestamp()>=starts+interval '30 minutes' THEN RAISE EXCEPTION 'stage3_window'; END IF;
    IF phase=1 THEN
      ${membershipGrant}
    END IF;
    EXECUTE checks INTO STRICT verdict USING phase=1;
    IF EXISTS (SELECT FROM jsonb_each(to_jsonb(verdict)-'enrollment_digest') e WHERE e.value IS DISTINCT FROM 'true'::jsonb)
      THEN RAISE EXCEPTION 'stage3_check_failed phase=% checks=%',phase,to_jsonb(verdict)-'enrollment_digest'; END IF;
    IF verdict.enrollment_digest IS NULL THEN RAISE EXCEPTION 'stage3_enrollment_missing'; END IF;
    IF phase=0 THEN original_enrollment := verdict.enrollment_digest;
    ELSIF verdict.enrollment_digest IS DISTINCT FROM original_enrollment THEN RAISE EXCEPTION 'stage3_enrollment_changed';
    END IF;
  END LOOP;
  IF clock_timestamp()>=starts+interval '30 minutes' THEN RAISE EXCEPTION 'stage3_window'; END IF;
END $stage3$;
COMMIT;`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length>4) throw Error('unexpected_arguments');
  console.log(await renderMembershipPacket(process.argv[2],process.argv[3]));
}
