import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { PRODUCT_PRIVILEGE_REQUIREMENTS } from './product-privilege-preflight.mjs';
import { TARGET } from './lythaus-new-core-isolation-review.mjs';
import { expectedDelta } from './new-core-coordinator-view-projection.mjs';
import packet from '../../database/planetscale/proposals/new-core-auth-acceptance-views.json' with {type:'json'};
import summary from '../../docs/runbooks/receipts/coordinator-view-forecast-49016778554.json' with {type:'json'};

const read = file => readFileSync(new URL('../../database/planetscale/verification/' + file,import.meta.url),'utf8');
export const contract = read('new-core-managed-production-contract.sql');
export const permissions = read('new-core-service-login-permissions.sql');
export const branch = TARGET.branch;
export const requirements = PRODUCT_PRIVILEGE_REQUIREMENTS;
const proposalHash = name => createHash('sha256').update(read('../proposals/new-core-runtime-'+name+'.sql.proposal').replaceAll('\r\n','\n')).digest('hex');
export const getProposalHash = proposalHash('news-rewards-reads');
export const redemptionProposalHash = proposalHash('reward-redemption');
export const reviewedViewTypes=expectedDelta(packet,'lythaus_jobs');
if (createHash('sha256').update(JSON.stringify(summary)).digest('hex')!=='71b98b72baafcf2eab055a6150f29d38fdcd39a26a626e682ae96c2d3512b927'
  || summary.packetSha256!==packet.statementsSha256 || reviewedViewTypes.length!==12) throw Error('view_forecast_changed');
export const projectedServices=Object.fromEntries(['jobs','privacy','runtime'].map(role=>['lythaus_'+role,summary.roles[role]]));
