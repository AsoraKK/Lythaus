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

## Subsequent waitlist packet

Use the same New-Core primary and existing production Admin role. Preserve
all 42 original grants and both ledger reads. The separate workflow
`new-core-admin-waitlist.yml` checks role membership, exclusive use, owners,
ledger contents and the full grant inventory under the schema lock. Only a
fresh READY state can proceed. The four statements add marketing USAGE,
10 waitlist SELECT columns, five status and timestamp UPDATE columns and
eight INSERT columns on the audit log. Listing also writes an audit event.
No permission to alter audit history, modify retention holds, read lookup
hashes or access acceptance data is included.

1. Verify the exact protected main tree and green CI. Rehearse
   `node --test scripts/tests/new-core-admin-ledger-sql.test.mjs scripts/tests/new-core-admin-waitlist.test.mjs`
   with `PG_STAGE2_BIN` set to disposable PostgreSQL 17 binaries. Inspect
   the rendered SQL and compute the packet hash from the reviewed source
   with `node --input-type=module -e "import {packet} from './scripts/ci/new-core-admin-waitlist.mjs';console.log(packet)"`.
2. Keep writers fenced. Confirm no concurrent role, credential or schema
   work and dispatch once with that hash, exact control SHA and target
   `lythaus/lythaus-new-core/main`. The owner reviews production using the
   exact plan comment within the 29-minute run window. A ledger approval
   cannot approve this packet.
3. Require ADMIN_WAITLIST_DENIAL_VERIFIED, GRANT_SUBMITTED and a fresh
   ADMIN_WAITLIST_VERIFIED from the actual Admin login. The last step
   checks column permissions, reads zero rows and plans both writes without
   execution. If any receipt is missing, reconcile catalog state read-only
   before proceeding. Never replay an ambiguous submission.
4. Independently verify the exact grant delta and denied operations. Run
   the protected account audit. Before enabling the handler verify matching
   protected field encryption keys and exercise application audit writes
   under the separate owner-only writer controls. Keep the private case
   viewer read-only.
