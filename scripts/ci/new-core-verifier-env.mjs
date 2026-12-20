import { auditRoles } from '../planetscale/new-core-audit-production-contract.mjs';

const env = process.env;
if (env.PSCALE_BRANCH_NAME !== 'main'
  || (env.PLANETSCALE_ORGANIZATION !== undefined && env.PLANETSCALE_ORGANIZATION !== 'lythaus')
  || (env.PLANETSCALE_DATABASE !== undefined && env.PLANETSCALE_DATABASE !== 'lythaus-new-core')) {
  throw new Error('new_core_verifier_target_invalid');
}
env.PSCALE_ROLE_IDENTIFIERS = JSON.stringify(auditRoles(
  env.PLANETSCALE_SCHEMA_READ_DATABASE_URL, env.PSCALE_ROLE_IDENTIFIERS,
));
