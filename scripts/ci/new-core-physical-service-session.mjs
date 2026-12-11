import { deletesMatchReviewedGroup } from './new-core-service-hyperdrive-permissions.mjs';

function check(value,code) { if (!value) throw Error(code); }

// inspect is the same reviewed inspector used for direct qualification.
// The caller supplies a client opened through a native Hyperdrive binding.
export async function inspectPhysicalService({client,pin,inspect}) {
  let failed = false;
  client.on('error',()=>{failed=true;});
  try {
    await client.connect();
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await client.query('SET LOCAL search_path=pg_catalog');
    const {checks} = await inspect(client,pin);
    check(Array.isArray(checks) && checks.filter(c=>c.category==='protected data').length===8
      && checks.some(c=>c.category==='reviewed grant') && checks.some(c=>c.category==='application read')
      && deletesMatchReviewedGroup(checks)
      && checks.filter(c=>!(c.category==='deletion inventory' && c.privilege==='DELETE') && c.expected!==null)
        .every(c=>c.actual===c.expected),'physical_service_permissions_unqualified');
    await client.query('ROLLBACK');
    check(!failed,'physical_service_connection_lost');
    return {role:pin.group,authenticatedReadOnly:true,protectedBoundary:true,checks:checks.length};
  } finally { await client.end(); }
}
