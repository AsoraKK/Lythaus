# Read-only forecast for the sign-in coordinator

This check prepares the scope of a later permission review. It cannot install a view, issue a grant, change membership, create a connector or release traffic.

## Before dispatch

Require the [dedicated credential check](https://github.com/AsoraKK/Lythaus/actions/runs/48998186147/job/150708362747) and the [empty group procedure](new-core-coordinator-group.md), including a fresh readback showing the empty group present and the absence test false. Stop on any ambiguous submission or readback. The only target is PlanetScale `lythaus/lythaus-new-core/main`, database ID `87dbkhprjh30`, branch ID `xwkb9quljkzd`, logical database `postgres`. Confirm the public coordinator role ID `zz9u4vjqr8j6` still has no provider inheritance or replication. Exclude competing schema, role or credential changes.

On the reviewed protected main commit, use the [existing read-only workflow](../../.github/workflows/lythaus-new-core-secret-preflight.yml) with inspection `coordinator-view-forecast`, the exact control SHA, default schema SHA, the target above and read-only confirmation. Leave the private delivery input empty. The owner must review the production environment job on its first attempt with the exact run-specific comment printed by the planning job. Stop on a changed head or failed approval. The inspector uses the migration owner's existing verified TLS connection in one read-only repeatable-read transaction. No service credential is injected.

## Interpreting the result

If the reader stops, the log reports a fixed stage label. The two provider checks surround the read-only migration session. A failure at `provider_before` precedes the SQL connection. A failure at `provider_after` or `review_after` invalidates the result. Never reuse a failed run's approval.

The [proposal](../../database/planetscale/proposals/new-core-auth-acceptance-views.json) is review data from #1172. The production reader parses its fixed digest and projects catalog records. It never executes the statements. It checks the migration owner, seven source relations, default privileges, unused group, unprivileged login, reserved view names and preserved enrollment. A missing permission or mismatched baseline stops the forecast. Keep the 17 Runtime grants and existing Jobs and Privacy checks intact.

PostgreSQL 17 creates a composite type and an array type for each view. The reviewed catalog includes PUBLIC USAGE defaults on these twelve types. That changes every service fingerprint without granting public SELECT on a view. Expect 12 more catalog records each for isolated Admin, production Admin, Jobs, Privacy and Runtime. The coordinator projection includes those 12 plus 76 privileges. The membership forecast is a separate candidate for the one inherited edge without SET or ADMIN. No membership changes in the views step.

A successful summary contains only counts, public identifiers and hashes. The summary describes the observer's snapshot. It cannot certify live service sessions. Require independent review of current and projected hashes, Admin boundaries, schema and effective rights before any write. Reject drift, stale receipts or unexpected role edges. A future installation must check all six full results and unchanged membership hashes before commit, verify the six definitions, owners and options, then obtain independent readback. A later membership decision needs its own verification and approval. Do not copy synthetic fingerprints into production configuration.

## Separate review for the six views

The [forecast job](https://github.com/AsoraKK/Lythaus/actions/runs/49016778554/job/150768711788) succeeded on attempt 1 at `4ed814d30ed49aa60fdb14aa49f7df7bd8b2c508`. The review applied only to the catalog read. The job wrote its JSON to the signed-in [run summary](https://github.com/AsoraKK/Lythaus/actions/runs/49016778554). Retain the complete original JSON for review. A successful conclusion alone cannot supply the six sets of hashes.

The owner returned the [forecast summary](receipts/coordinator-view-forecast-49016778554.json) from that run. Its compact JSON in original field order has SHA-256 `71b98b72baafcf2eab055a6150f29d38fdcd39a26a626e682ae96c2d3512b927`. The protected workflow verifies the original job and review metadata. The API omits the summary body, so the transaction must also reproduce the full receipt on the target. A changed field stops the operation before SQL installation.

The [installation workflow](../../.github/workflows/new-core-coordinator-views.yml) requires a manual owner dispatch on the reviewed protected main SHA. Use the target above, the exact forecast hash and packet `215c9bb41689ad8d441027e15170f90d1c5278abddbde426eb54efc4838d9959`. The production reviewer must exclude concurrent schema, role and credential changes for the entire window. Review the five GRANT statements, six view definitions, Admin boundaries and all six before and projected hashes. Check the signed-in summary against the receipt independently. Stop on any discrepancy.

Only approve attempt 1 with the exact generated comment. The 30-minute window starts at dispatch and excludes its end. The [control](../../scripts/ci/new-core-coordinator-view-control.mjs) rechecks the main SHA, both reviews and window. The [runner](../../scripts/ci/new-core-coordinator-view-install.mjs) verifies the provider identity and the migration owner's TLS connection to the pinned primary. No human Admin or coordinator password is used.

The [transaction](../../scripts/ci/new-core-coordinator-view-transaction.mjs) compares the full projection again before executing the five fixed grants and six view definitions. It verifies the resulting permissions, view definitions, unchanged memberships, administrator and closed enrollment before commit. An independent [read-only connection](../../scripts/ci/new-core-coordinator-view-readback.mjs) must reproduce the result. Require both `COORDINATOR_VIEWS_COMMITTED_WITHOUT_MEMBERSHIP` and `COORDINATOR_VIEWS_VERIFIED_WITHOUT_MEMBERSHIP` with identical packet and forecast hashes. If the commit reply is uncertain, examine the independent result. Stop and reconcile on any failure or missing result. Never retry the write automatically.

This operation changes the type fingerprints for all five existing roles. Future connector qualification must use the projected digests after independent readback and retain the original grant and membership checks. The coordinator login remains outside the group. Membership needs a separate decision. No step creates a connector, changes a Worker, opens Admin enrollment or handles old-core data. The forecast found 22 ordinary slots. The physical load gate remains open.

For offline validation with the pinned local PostgreSQL 17 image and Node 22 dependencies, run `node --test scripts/tests/new-core-coordinator-view-control.test.mjs scripts/tests/new-core-coordinator-view-forecast.pg17.mjs`.
