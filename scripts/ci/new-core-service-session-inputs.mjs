import { readFileSync } from 'node:fs';
import { PRODUCT_PRIVILEGE_REQUIREMENTS } from './product-privilege-preflight.mjs';
import { TARGET } from './lythaus-new-core-isolation-review.mjs';

const read = file => readFileSync(new URL('../../database/planetscale/verification/' + file,import.meta.url),'utf8');
export const contract = read('new-core-managed-production-contract.sql');
export const permissions = read('new-core-service-login-permissions.sql');
export const branch = TARGET.branch;
export const requirements = PRODUCT_PRIVILEGE_REQUIREMENTS;
