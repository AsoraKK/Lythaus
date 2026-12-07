# Production Admin Stage 3 membership

Review and merge are separate from live authorization. This console procedure uses the existing database-owner grantor on the new-core primary. Stage 2's migration login owns the application objects. Only `postgres` holds the existing group administration edge needed here. The Stage 3 renderer has no database client or dispatch operation.

| Reviewed scope | Value |
| --- | --- |
| PlanetScale destination | `lythaus/lythaus-new-core/main`, database ID `87dbkhprjh30`, branch ID `xwkb9quljkzd`, logical database `postgres` |
| Starting receipt | `STAGE_2_COMMITTED`, [run 47296820202, job 144918361562](https://github.com/AsoraKK/Lythaus/actions/runs/47296820202/job/144918361562), protected control `c94cc74d50a94af1c0a1459cc9df9e224d57d3f7` |
| Staged object ACL | `6bf74af03febe2e441c8889cebcbb7ba4b2fea8d063ad9c2691ecf2276155cea` |
| Historical grants | `697a9ce65e8bcd6761100d14d7bfa89c4c734db792884bc3fd619660a4c12181` |
| Schema definition | `69769fb59964a84355d5cc24e8f6c1a23595076a3d1d5f39e45add3e58dff90e` |

The transaction makes one durable change. The login inherits the group's three schema grants and 38 column privileges directly in its own session. The membership gives it neither role-switching nor delegation authority.

```sql
GRANT lythaus_production_admin TO pscale_api_llz7lfnin3rf WITH INHERIT TRUE, SET FALSE, ADMIN FALSE GRANTED BY postgres;
```

## Prepare the packet

Codex prepares all three SQL files offline from a clean checkout of the reviewed source. Use the repository's locked dependencies and the same clean, detached `worker-source` checkout used by Stage 2, at `276b43265584ec0dc158e67cbdb13cb58ece75db`. From the checkout root run the following in Bash. `approved_start_utc` denotes the specific UTC start proposed for owner approval, in `YYYY-MM-DDTHH:MM:SSZ` form. The renderer sets expiry exactly 30 minutes later. Redirection below only writes local SQL files.

```bash
node scripts/ci/new-core-production-admin-stage-3.mjs before > stage3-before.sql
node scripts/ci/new-core-production-admin-stage-3.mjs transaction "$approved_start_utc" > stage3-membership.sql
node scripts/ci/new-core-production-admin-stage-3.mjs after > stage3-after.sql
sha256sum stage3-before.sql stage3-membership.sql stage3-after.sql
```

## Future live procedure

1. Codex verifies that protected main contains the exact reviewed tree, the Stage 2 receipt is still successful, and the database and branch IDs match. Check for competing schema, ACL, identity or cutover work and hold those operations through readback. Use the existing signed-in PlanetScale operator and verified provider connection. The operator must be able to assume `postgres`; no application or migration secret is used to authorize the grant. [New-core main](https://app.planetscale.com/lythaus/lythaus-new-core/main) · [PlanetScale console](https://planetscale.com/docs/postgres/web-console)
2. On the verified primary, run the complete `stage3-before.sql` in a read-only session. Require one row, all seven booleans true and a nonempty enrollment digest. Retain the digest privately for comparison. This checks the entire staged ACL, schema, exact role graph, effective column rights and original closed enrollment. A missing row, a false check or drift stops execution.
3. Present the owner with the exact control SHA, three packet hashes, target IDs, grantor, login, group, grant options, UTC start/end and successful before readback. Obtain **separate live approval** for that single transaction. If a pin or window changes, prepare a new packet for review.
4. During that window, the authorized operator selects **Console**, branch **main**, logical database **postgres**, and the **primary** in the existing new-core database. Verify the packet hash. Submit the **entire** `stage3-membership.sql` once, in one submission on one connection. Require the final `COMMIT` acknowledgement. The transaction takes the shared migration advisory lock, rechecks the staged state, attaches the login, verifies both fingerprints and the graph, and compares enrollment digests before commit. A failed guard aborts the transaction. Roll back an open failed transaction and disconnect.
5. Codex opens a fresh, independent read-only primary session and runs `stage3-after.sql`. Require one row, all seven checks true and the same enrollment digest as before. Record the control and packet hashes, target, timestamps, commit acknowledgement and sanitized check results. Close the operator session. Report Stage 3 only after this readback.

If the response is lost, the window expires, or commit is uncertain, stop. Use fresh read-only before/after packets. Exactly the reviewed attachment and the matching enrollment digest confirm the landed state. The exact before state confirms the absent edge. Any other result needs investigation. A retry or reversal needs its own approval; reversal would remove only the one reviewed membership and require the before readback again.

## What the readback proves

- The sole new role membership has `grantor=postgres`, `inherit_option=true`, `set_option=false` and `admin_option=false`. The credentialless group's original administrative edge is intact. The login cannot assume the group or `postgres`.
- The login's effective application columns match the complete Stage 2 list. Table-wide authority, application function execution, sequence use and schema creation remain denied. The existing object ACLs and schema definition retain the pinned fingerprints.
- The single active administrator still resolves to its locked, credentialless principal. There is one consumed latch and one matching completion event. The digest compares the full membership, principal, latch and completion event without returning their contents.
- Fresh authentication with the existing protected application credential, Hyperdrive qualification, signed production identity and the production browser session are separate acceptance steps.

## Direct credential qualification after Stage 3

The 4 December 2026 operator receipt records one submission at 10:17:40 UTC, a final `COMMIT`, and a separate primary readback at 10:18:16 UTC. The active administrator, consumed latch and completion event matched the preflight. The approved SQL SHA-256 was `ee56eb11961b628bf12742e4c14b5b6e3178b1bdf405f8f5bd3379f369a22372`.

The first direct inspection reached its seven-minute job timeout after owner review and produced no credential verdict. The corrected checker prepares its catalog SQL before opening a database connection. A `catalog_prepare` failure points to the local SQL source or receipt checks. [Timed-out job](https://github.com/AsoraKK/Lythaus/actions/runs/47325005218/job/145013875875)

After the correction is merged, start a fresh [protected preflight workflow](https://github.com/AsoraKK/Lythaus/actions/workflows/lythaus-new-core-secret-preflight.yml) on `main`. Supply its exact reviewed merge SHA as `control_sha`, `schema_sha=050b1d1a3e973b367c28eae9617840e5d4816573`, `target=lythaus/lythaus-new-core/main`, `confirm_read_only=true`, and `inspection=post-stage-3-direct-admin`. The existing owner dispatch and production environment review apply.

The protected job authenticates with the existing production Admin URL, verifies the TLS peer and primary, and checks the session identity, Stage 2 catalog fingerprints, Stage 3 membership options, effective columns and restricted privileges. It reads the administrator membership and samples up to one moderation case. Only check status and public identifiers leave the job. A successful direct result qualifies the database credential. A dedicated production Hyperdrive, a Worker read through that connector, and the signed production identity comparison require separate evidence.

On 4 December the [account Hyperdrive inventory](https://dash.cloudflare.com/e5b7ae46e04698f507b7e4b3d4ef1af0/workers/hyperdrive) contained six configurations. Only the isolated configuration `7e39fc4a286147988ed12df7a6322616` used the new-core branch, and none used `pscale_api_llz7lfnin3rf`. Before any separately approved creation, recheck the inventory for a dedicated production configuration, use the protected credential and verified origin CA, require hostname verification and disabled caching, and verify a request through the actual Worker before production sign-in. Preserve the isolated connector for its existing Worker.

## Rehearsal evidence

On 4 December 2026 the read-only before check passed on the actual new-core primary. The following local command exercised the exact membership statement on disposable PostgreSQL 17.12 with 22 pinned migrations, synthetic identity state and the canonical bootstrap function. Set `PG_STAGE2_BIN` to the local PostgreSQL 17 binary directory. The harness creates and tears down its own loopback cluster.

```sh
node scripts/tests/new-core-production-admin-stage-2.pg17.mjs --stage-3
```

The original production fingerprints were rejected on the fixture. The positive run substituted only four fixture-specific catalog digest literals. The console grantor committed exactly one graph change. The login read membership and moderation and exercised the rate-limit insert/update path inside a rolled-back synthetic transaction. Ten SQL operations were denied, including role switching, delegation, direct identity and audit writes, and bootstrap. The canonical bootstrap returned closed under its privileged fixture caller. Membership, principal, latch and audit rows were identical before and after. Wrong grantor, conflicting lock, expired/future windows and replay were rejected. A forced exception after the grant rolled the edge back.
