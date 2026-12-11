# Forecast the two production Runtime GET grants

This protected check is for `/api/news-board` and `/api/rewards/me` on `lythaus-new-core/main`, database `87dbkhprjh30`, branch `xwkb9quljkzd`, logical database `postgres`. It uses the existing migration credential in a repeatable-read, read-only transaction. It reads provider metadata and the PostgreSQL catalog.

The proposed SQL grants `lythaus_runtime` USAGE on `editorial`, SELECT on four columns of `editorial.publications`, and SELECT on seven columns of `trust.reward_redemptions`. The forecast verifies the file's SHA-256, ownership, grant authority and effective recipient. It checks whether enabling schema access would also expose existing table, routine, sequence or standalone type privileges.

The protected forecast uses two separate authenticated sessions after one environment review. The migration owner checks grant authority first. Runtime then verifies its original ACL and membership fingerprints and executes both projected reads with `LIMIT 0`. Both must return PostgreSQL permission denial `42501`. Each step receives only its own SQL credential. The forecast requires a successful job with both `RUNTIME_GET_GRANTOR_VERIFIED_READ_ONLY` and `RUNTIME_GET_GRANTS_ABSENT`. Inspect the complete job before considering any grant.

After review and merge, the owner can dispatch **New-core existing secret read-only preflight** on `main`. Use the current protected `control_sha`, `schema_sha=050b1d1a3e973b367c28eae9617840e5d4816573`, `target=lythaus/lythaus-new-core/main`, `confirm_read_only=true` and `inspection=runtime-get-grantor-forecast`. Approve the **Forecast the new-core Runtime GET grants** production job only after checking its run and SHA. This workflow uses the existing recorded owner review. [Protected workflow](../../.github/workflows/lythaus-new-core-secret-preflight.yml)

A successful summary records `RUNTIME_GET_GRANTOR_VERIFIED_READ_ONLY` and proposal SHA-256 `ab5029692042c25c4ba59ae75c2d2d11fab8182263cf1bbf695c4b0ce3c2f66f`. Any missing or already-held target privilege, changed recipient or additional schema access stops the forecast. A later grant decision requires a fresh preflight and separate approval. Runtime then needs a separate authenticated readback and actual Worker-path qualification. [Proposed SQL](../../database/planetscale/proposals/new-core-runtime-news-rewards-reads.sql.proposal)

## One reviewed application

[Forecast run 48872600385](https://github.com/AsoraKK/Lythaus/actions/runs/48872600385/job/150292904323) verified the migration owner and both Runtime denials on protected main `119e7795b2c3872b0267342c8860e93971fae438`. This receipt cannot authorize a grant.

After code review, merge and separate approval of the live packet, the owner dispatches [Grant new-core Runtime News Board and Rewards reads](../../.github/workflows/new-core-runtime-get-apply.yml) once on protected main. Supply the exact reviewed `control_sha`, `packet_sha256=ab5029692042c25c4ba59ae75c2d2d11fab8182263cf1bbf695c4b0ce3c2f66f`, `target=lythaus/lythaus-new-core/main` and `confirm_reads=true`. No redemption INSERT, membership change, Worker, connector or traffic change is included.

Use the run Summary to copy the entire generated line into **Review deployments → production → Comment** for **Grant only the twelve new-core Runtime read privileges**. Check the run ID, packet and commit before selecting **Approve and deploy**. The 30-minute window starts at dispatch. A blank or reused comment fails closed.

Require an independent Runtime denial receipt first. Under the schema lock, the migration owner rechecks the branch, grant authority, recipient and original ACL, executes the three pinned statements in one transaction, and verifies the exact delta and current main before commit. Compare the ACL and membership fingerprints in `RUNTIME_GET_COMMITTED` and `RUNTIME_GET_GRANTS_VERIFIED_READ_ONLY`. The latter uses a fresh Runtime login. A failed or missing commit receipt remains uncertain even if the readback step runs. Never rerun the write. If either receipt is missing or inconsistent, stop and reconcile using the separate read-only workflow below. Production route acceptance remains separate.

## Independent Runtime readback

After an approved grant attempt, select `inspection=runtime-get-readback` with the same target, schema and read-only confirmation and the current reviewed control SHA. Review **Verify only the new-core Runtime GET grant packet** in the production environment. The checker uses the dedicated Runtime secret and a read-only transaction on the verified primary. It reads no application rows.

`RUNTIME_GET_GRANTS_VERIFIED_READ_ONLY` requires exactly twelve ACL entries granted by `lythaus_migrations` to `lythaus_runtime` without grant option. Removing those entries from the catalog fingerprint must reproduce the original reviewed fingerprint. The membership graph and credential restrictions must also match. Both real column lists must be readable. The receipt carries the complete resulting ACL fingerprint for subsequent connector review.

`RUNTIME_GET_GRANTS_ABSENT` identifies the original ACL and stops the job. A partial grant or any other catalog change also stops it. After an uncertain write, reconcile the outcome before considering another attempt. Verify Worker traffic and redemption writes under their own acceptance criteria.
