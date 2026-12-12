import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { PRODUCT_PRIVILEGE_REQUIREMENTS } from './product-privilege-preflight.mjs';
import { TARGET } from './lythaus-new-core-isolation-review.mjs';

const read = file => readFileSync(new URL('../../database/planetscale/verification/' + file,import.meta.url),'utf8');
export const contract = read('new-core-managed-production-contract.sql');
export const permissions = read('new-core-service-login-permissions.sql');
export const branch = TARGET.branch;
export const requirements = PRODUCT_PRIVILEGE_REQUIREMENTS;
const proposalHash = name => createHash('sha256').update(read('../proposals/new-core-runtime-'+name+'.sql.proposal').replaceAll('\r\n','\n')).digest('hex');
export const getProposalHash = proposalHash('news-rewards-reads');
export const redemptionProposalHash = proposalHash('reward-redemption');
