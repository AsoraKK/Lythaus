import { pathToFileURL } from 'node:url';
import { ledgerOperation } from './new-core-ledger-operation.mjs';
import { recipient as verifyWaitlist } from './new-core-admin-waitlist.mjs';
import { additions, checkSql, effective, transactionSql, rereviewCheck, rereviewEffective, rereviewSql, ledgerReadCheck } from './new-core-admin-actions-sql.mjs';

const operation = ledgerOperation({
  workflow: '.github/workflows/new-core-admin-actions.yml',
  login: 'pscale_api_llz7lfnin3rf', grantee: 'lythaus_production_admin',
  approvalScope: 'user search, post/comment decision and appeal GRANT packet',
  checkSql, transactionSql, recipient, label: 'Admin actions',
});
export const { review, target, grant, packet } = operation;

const denials = [
  'UPDATE identity.users SET status=NULL WHERE false',
  'INSERT INTO identity.admin_memberships (user_id) VALUES (NULL)',
  'UPDATE identity.user_entitlements SET subscription_tier=NULL WHERE false',
  'SELECT user_id FROM identity.email_credentials LIMIT 0',
  'SELECT user_id FROM identity.auth_sessions LIMIT 0',
  'SELECT id FROM privacy.requests LIMIT 0',
  'UPDATE moderation.reviewer_qualifications SET state=NULL WHERE false',
  'UPDATE moderation.decisions SET outcome=NULL WHERE false',
  'UPDATE moderation.appeal_adjudications SET decision=NULL WHERE false',
  'SELECT metadata FROM trust.user_activity_events LIMIT 0',
  'SELECT payload FROM system.outbox_events LIMIT 0',
  'UPDATE system.audit_events SET action=NULL WHERE false',
  'DELETE FROM system.audit_events WHERE false',
];

export async function recipient(client, after, expected) {
  await verifyWaitlist(client, true, expected);
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  try {
    const {rows} = await client.query(effective);
    if (rows.length !== 1 || Number(rows[0].checked) !== additions.length
        || rows[0][after ? 'granted' : 'denied'] !== true) throw Error('identity_or_acl');
    for (const statement of denials) {
      await client.query('SAVEPOINT denied');
      try {
        await client.query('EXPLAIN ' + statement);
        throw Error('expected_denial');
      } catch (error) {
        if (error.code !== '42501') throw error;
      }
      await client.query('ROLLBACK TO denied');
      await client.query('RELEASE denied');
    }
    if (!after) return 'ADMIN_ACTIONS_DENIAL_VERIFIED';
    await client.query(`EXPLAIN SELECT u.id,u.display_name,u.status,u.created_at,h.handle,e.subscription_tier
      FROM identity.users u LEFT JOIN identity.handles h ON h.user_id=u.id
      LEFT JOIN identity.user_entitlements e ON e.user_id=u.id WHERE h.handle_normalized IS NULL LIMIT 0`);
    await client.query('EXPLAIN UPDATE moderation.cases SET state=NULL,resolved_at=NULL WHERE id IS NULL');
    await client.query('EXPLAIN INSERT INTO moderation.appeal_adjudications (appeal_id,adjudicator_id,decision) VALUES (NULL,NULL,NULL) ON CONFLICT (appeal_id,adjudicator_id) DO NOTHING RETURNING id,decision');
    return 'ADMIN_ACTIONS_VERIFIED';
  } finally { await client.query('ROLLBACK'); }
}

export async function verifyDecisionReads(client,after,expected) {
  await recipient(client,true,expected);
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  try {
    const {rows}=await client.query(rereviewEffective);
    if(rows.length!==1 || Number(rows[0].checked)!==3 || !rows[0][after?'granted':'denied']) throw Error('identity_or_acl');
    const {rows:[ledger]}=await client.query(ledgerReadCheck);
    if(Number(ledger.cols)!==12 || ledger[after?'granted':'denied']!==true) throw Error('identity_or_acl');
    const {rows:[safety]}=await client.query(`SELECT
      NOT has_any_column_privilege('moderation.decisions','UPDATE,SELECT WITH GRANT OPTION')
      AND NOT has_table_privilege('moderation.decisions','SELECT,DELETE,TRUNCATE')
      AND NOT has_column_privilege('system.audit_events','created_at','INSERT')
      AND NOT has_any_column_privilege('system.audit_events','UPDATE')
      AND NOT has_table_privilege('system.audit_events','DELETE,TRUNCATE') AS bounded`);
    if(!safety?.bounded) throw Error('expected_denial');
    if(after) await client.query('EXPLAIN SELECT id,outcome,policy_version,decided_by FROM moderation.decisions WHERE case_id IS NULL ORDER BY created_at DESC,id DESC LIMIT 1');
    return after?'REREVIEW_VERIFIED':'REREVIEW_DENIAL_VERIFIED';
  } finally {await client.query('ROLLBACK');}
}

export const rereviewOperation=ledgerOperation({
  workflow:'.github/workflows/new-core-admin-actions.yml',
  login:'pscale_api_llz7lfnin3rf',grantee:'lythaus_production_admin',
  approvalScope:'read packet for 12 trust.reputation_events columns TO lythaus_runtime and 3 moderation.decisions columns',
  checkSql:rereviewCheck,transactionSql:rereviewSql,recipient:verifyDecisionReads,label:'Admin re-review',
});

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await (process.env.REQUESTED_PACKET===rereviewOperation.packet?rereviewOperation:operation).main();
