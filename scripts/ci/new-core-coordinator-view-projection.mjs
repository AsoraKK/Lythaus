// Projection only. Never submit the proposal statements to a client.
// Compose a projection of the exact six-view proposal using the protected catalog.
import { createHash } from 'node:crypto';

const digest = text => createHash('sha256').update(text).digest('hex');
const owner = 'lythaus_migrations';
const recipient = 'lythaus_auth_acceptance';
const groups = new Set(['lythaus_admin', 'lythaus_production_admin', 'lythaus_runtime', 'lythaus_jobs', 'lythaus_privacy', recipient]);
const catalogDigest = 'f91c615b75d9c0e0299db6daa01a7681eb22ecbefab7115625cfa1b6dea3211b';
const statementsDigest = '215c9bb41689ad8d441027e15170f90d1c5278abddbde426eb54efc4838d9959';
const grantDigest = '84657177336db173917d6d980c6081c1d3bcb6c0536f3474c5d98fecf42c587d';

export function expectedDelta(packet, group) {
  const text = packet.statements.join('\n')+'\n';
  if (!groups.has(group) || packet.database !== 'lythaus-new-core' || packet.branch !== 'main'
    || packet.databaseId !== '87dbkhprjh30' || packet.branchId !== 'xwkb9quljkzd' || packet.sqlDatabase !== 'postgres'
    || packet.requiredOwner !== owner || packet.recipientGroup !== recipient
    || packet.providerRole !== 'lythaus-production-auth-acceptance' || packet.requiredBinding !== 'DB_ADMIN_FRESH'
    || packet.expectedGrantsSha256 !== grantDigest || packet.expectedPrivileges !== 76 || packet.expectedViews !== 6
    || packet.expectedViewsSha256 !== 'd31aecbe0e4f4267053d1775fe4b9cd1962b298ddf3c8ad9beecb84028bf12da'
    || packet.statementsSha256 !== statementsDigest || digest(text) !== statementsDigest) throw Error('unreviewed_input');
  const viewNames = [...text.matchAll(/^CREATE VIEW system\.(acceptance_\w+) WITH \(security_barrier=true\) AS$/gm)].map(m=>m[1]);
  if (new Set(viewNames).size !== 6 || viewNames.length !== 6) throw Error('view_count');
  const types = viewNames.flatMap(name => [name, '_'+name]).map(name => ['type','system.'+name,owner,'PUBLIC','USAGE',false]);
  const grants = [];
  for (const statement of text.split(';').map(item=>item.trim()).filter(item=>item.startsWith('GRANT '))) {
    const [, ops, target] = statement.match(/^GRANT ([\s\S]+?)\s+ON\s+([\s\S]+?)\s+TO lythaus_auth_acceptance$/);
    if (target === 'SCHEMA system') grants.push(['schema','system',ops]);
    else if (ops === 'SELECT') {
      for (const name of target.split(',')) grants.push(['table',name.trim(),ops]);
    } else {
      for (const [, privilege, names] of ops.matchAll(/(INSERT|UPDATE|SELECT) \(([^)]+)\)/g)) {
        for (const name of names.split(',')) grants.push(['column',target+'.'+name.trim(),privilege]);
      }
    }
  }
  const canonical = grants.map(record=>record.join(' ')).sort();
  if (grants.length !== 76 || new Set(canonical).size !== 76 || digest(JSON.stringify(canonical)) !== grantDigest) {
    throw Error('grant_delta_changed');
  }
  if (group !== recipient) return types;
  return types.concat(grants.map(([kind, object, privilege]) =>
    [kind==='table'?'relation':kind,object,owner,recipient,privilege,false]));
}

// $1 is the reviewed login. $2 is its SQL group. $3 is the destination branch.
// $4 is JSON.stringify(expectedDelta(...)). Always retain original hashes.
// Require a trusted baseline and zero overlaps before accepting a forecast.
// Live identities, view definitions and service boundaries require separate verification.
export function projectedCatalog(contract) {
  if (digest(contract) !== catalogDigest) throw Error('catalog_changed');
  const end = 'FROM candidate c CROSS JOIN class a;';
  if (!contract.trimEnd().endsWith(end)) throw Error('catalog_projection');
  return contract.trimEnd().slice(0,-end.length) + `,
    (SELECT encode(sha256(convert_to(string_agg(item,E'\\n' ORDER BY item COLLATE "C"),'UTF8')),'hex')
       FROM (SELECT item FROM edges UNION ALL
         SELECT jsonb_build_array($2::text,$1::text,'postgres'::text,false,true,false)::text
         WHERE $2::text='lythaus_auth_acceptance') future) AS membership_forecast,
    (SELECT count(*)::int FROM effective_acl e JOIN jsonb_array_elements($4::jsonb) d ON d.value::text=e.item) AS collisions,
    (SELECT encode(sha256(convert_to(string_agg(value,E'\\n' ORDER BY value COLLATE "C"),'UTF8')),'hex')
      FROM (SELECT item AS value FROM effective_acl
            UNION ALL SELECT value::text FROM jsonb_array_elements($4::jsonb)) projected) AS projected_grant_sha256
  ` + end;
}
