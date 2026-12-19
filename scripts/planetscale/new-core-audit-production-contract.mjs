import { pathToFileURL } from 'node:url';
import { branchQualifiedDatabaseTarget } from '../ci/planetscale-0021-target-identity.mjs';
import { capacityLogins } from '../ci/new-core-physical-capacity-budget.mjs';
import { TARGET } from '../ci/lythaus-new-core-isolation-review.mjs';

export function auditRoles(raw, configured) {
  try {
    const target = branchQualifiedDatabaseTarget(raw);
    const url = new URL(raw);
    if (!url.password || target.role !== 'lythaus_verifier' || target.branchId !== TARGET.branch
      || target.originFingerprint !== TARGET.origin || target.sqlDatabaseName !== 'postgres'
      || target.origin.port !== 5432) throw Error();
    const logins = capacityLogins();
    const expected = {
      lythaus_runtime: logins.runtime, lythaus_admin: logins.admin,
      lythaus_jobs: logins.jobs, lythaus_privacy: logins.privacy,
    };
    if (configured) {
      const supplied = JSON.parse(configured);
      if (!Object.keys(expected).every(key=>supplied[key] === expected[key])) throw Error();
      if (Object.hasOwn(supplied,'lythaus_auth_acceptance') && supplied.lythaus_auth_acceptance !== logins.coordinator) throw Error();
    }
    return { ...expected, lythaus_auth_acceptance: logins.coordinator };
  } catch { throw new Error('New-Core audit requires the pinned verifier and production identities'); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const roles = auditRoles(process.env.PLANETSCALE_SCHEMA_READ_DATABASE_URL, process.env.PSCALE_ROLE_IDENTIFIERS);
  process.env.PSCALE_ROLE_IDENTIFIERS = JSON.stringify(roles);
  await import('./audit-production-contract.mjs');
}
