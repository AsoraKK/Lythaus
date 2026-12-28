import {createHash} from 'node:crypto';
import packet from '../../database/planetscale/proposals/new-core-auth-acceptance-views.json' with {type:'json'};
import {ledgerReads, rereviewSql} from './new-core-admin-actions-sql.mjs';
import {receipt, forecastSha256} from './new-core-coordinator-view-control.mjs';
import {expectedDelta} from './new-core-coordinator-view-projection.mjs';
import {forecastDigest} from './new-core-coordinator-view-readback.mjs';
import {branch, contract} from './new-core-service-session-inputs.mjs';
import {connectorEntries, runtimeCatalog} from './new-core-service-session-runtime.mjs';

// Evidence for a failed preflight only. Never authorize a grant or replace the original pin.
// Reuse the read-only snapshot and exclude only exact entries from the digest calculation.
export async function matchesReviewedChanges(client, pin, current) {
  const {group, roleId, classAclSha256, forecastGraphSha256} = pin;
  const role = group.slice('lythaus_'.length);
  if (!['lythaus_runtime','lythaus_jobs','lythaus_privacy'].includes(group)
      || forecastDigest(receipt)!==forecastSha256 || current===classAclSha256) return false;
  const prior = receipt.roles[role];
  if (prior.graph!==forecastGraphSha256) return false;
  const catalog = runtimeCatalog(contract);
  const types = expectedDelta(packet,group);
  const matches = async (delta,expected) => {
    const {rows} = await client.query(catalog,['pscale_api_'+roleId,group,branch,JSON.stringify(delta)]);
    const row = rows[0];
    return rows.length===1 && row.primary_session===true && row.candidate_boundary===true
      && row.class_boundary===true && row.graph_sha256===forecastGraphSha256
      && row.grant_sha256===current && row.original_acl_sha256===expected
      && row.packet_entries===delta.length && row.distinct_entries===delta.length;
  };
  if (role!=='runtime') {
    return current===prior.projected && prior.before===classAclSha256 && matches(types,classAclSha256);
  }
  // Runtime first received 17 news and rewards grants, then the six views, then 12 ledger reads.
  if (connectorEntries.length!==17 || ledgerReads.length!==12
      || createHash('sha256').update(rereviewSql).digest('hex')!==
        'd214cee42248a3323775c402d451b1f53a277f647a971cf5f9fd5c69a76dcb90') return false;
  const ledger = ledgerReads.map(name=>['column','trust.reputation_events.'+name,
    'lythaus_migrations',group,'SELECT',false]);
  return await matches(ledger,prior.projected)
    && await matches(ledger.concat(types),prior.before)
    && await matches(ledger.concat(types,connectorEntries),classAclSha256);
}
