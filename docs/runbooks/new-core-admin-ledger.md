# New-Core Admin readiness read

The production Admin Worker uses the shared identity check to compare the
approved ledger and relation inventory before reporting readiness. The
initial Admin profile has no read on the ledger. The coordinator has no
such runtime check and receives no new permission. Do not alter historical
overlay receipts or give this login the isolated Admin role.

## One-time scope

Target only `lythaus/lythaus-new-core/main` (`87dbkhprjh30` /
`xwkb9quljkzd`), logical database `postgres`. The only durable change is
column SELECT for `version` and `checksum` of `system.schema_migrations`
for `lythaus_production_admin`. Check role ID `llz7lfnin3rf`, baseline
group ACL, exclusive schema coordination, role graph and grantor against the
current provider and approved packet. No other role changes, row changes,
grant option, applied timestamp read, extra schema access or enrollment.
The two additional column ACLs are intentional. Preserve the original
38-column inventory for comparison. Reconcile any subsequent drift report
against the exact two additions. No automatic hash updates.

## Operator procedure

1. Keep production fenced. Require the protected main SHA, green CI, a
   disposable PG17 transaction rehearsal and a fresh provider preflight.
   Use a quiet schema window. Stop if the baseline, exclusivity or independent
   readback path cannot be established.
2. From the exact checkout with locked dependencies, print the transaction
   digest using `node --input-type=module -e "import {packet} from './scripts/ci/new-core-admin-ledger.mjs';console.log(packet)"`.
   Inspect the reviewed transaction before dispatch. Use
   `new-core-admin-ledger.yml` on main with that packet, control SHA and target.
3. Only the owner can authorize the SQL. Review the production environment
   and paste the exact single-use comment from the plan. The grant closes
   29 minutes from dispatch. Allow at least five minutes for execution.
   Rejection or expiration leaves production fenced. Never reuse approval.
4. Confirm actual Admin read denial, the fresh migration-owner eligibility
   check, exact guarded transaction and independent readback under Admin.
   Require all 22 approved migration versions and checksums, no broader ACL
   and no delegation. Repeat the full Worker readiness and human acceptance
   separately. This is not deployment authorization.
5. On lost commit response or other failure, inspect the independent
   readback and provider ACLs before deciding anything else. Do not replay
   the transaction. Keep the fence. Any corrective privilege change requires
   separate explicit approval.
