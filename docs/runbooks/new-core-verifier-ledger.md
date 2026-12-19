# New-Core verifier ledger read

Audit [50476102477](https://github.com/AsoraKK/Lythaus/actions/runs/50476102477)
stopped with SQLSTATE 42501 in the catalog phase. The dedicated verifier
has schema usage and lacks both migration ledger reads. The approved scope
for preparation is one direct grant on the destination primary
`lythaus/lythaus-new-core/main` (`87dbkhprjh30`, `xwkb9quljkzd`, `postgres`).

```sql
GRANT SELECT (version, checksum) ON system.schema_migrations TO lythaus_verifier;
```

No other grants, data changes, group membership, access to application
records, applied timestamps or grant option are part of this operation.
The separate Admin workflow retains its own login, packet, SQL and review.
Do not use historical verifier setup scripts.

## Rehearsal and execution

1. Keep application writers fenced. Require a quiet schema and role window
   until readback. Stop on any conflicting operation. Set `PG_STAGE2_BIN`
   to the absolute directory containing disposable PostgreSQL 17 binaries.
   Run `node --experimental-strip-types --test scripts/tests/new-core-*-ledger*.test.mjs`.
   Require the full rehearsal with no skips and green CI on protected main.
2. Inspect the single transaction and digest from the exact merged checkout
   with locked dependencies. Use `node --input-type=module -e "import {packet} from './scripts/ci/new-core-verifier-ledger.mjs';console.log(packet)"`.
   Dispatch `new-core-verifier-ledger.yml` once on main with that control SHA,
   target and packet. Only the owner may approve the production environment
   with the complete plan comment. The run expires 29 minutes after creation.
   Allow at least five minutes to execute. Recheck provider and GitHub identity
   immediately before the transaction. Never re-run an expired or failed job.
3. Require a real verifier session, an exact role graph and no additional
   application privileges. Check all 109 catalog relations and six acceptance
   view definitions using PostgreSQL metadata, independent of the caller's
   visibility in `information_schema`. Require the initial SQLSTATE 42501.
   The separate migration owner must see the exact 22 approved checksums,
   take the schema advisory lock and ledger lock, and verify the two direct
   column ACLs before commit. Partial access, delegation and replay fail.
4. Independently read back the 22 approved pairs under the verifier and
   recheck the restricted scope and metadata. If a commit reply is lost,
   reconcile that readback and the primary ACLs before any further action.
   Retain only sanitized run, source, packet, stage and result details.
   Stop on drift. Any correction requires a new reviewed operation.

The grant and catalog inventory do not certify the complete production
audit. That check separately requires migration postconditions, effective
service permissions, catalog checks and data invariants. Preserve the prior
failure and every release gate until independently verified. This workflow
cannot deploy, rotate credentials, enable writers or authorize public traffic.
