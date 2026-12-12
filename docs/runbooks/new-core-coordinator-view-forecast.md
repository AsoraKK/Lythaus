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
