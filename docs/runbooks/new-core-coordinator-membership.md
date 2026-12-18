# Connect the dedicated sign-in coordinator to its permission group

The change is one PostgreSQL 17 membership on PlanetScale `lythaus/lythaus-new-core/main`, database ID `87dbkhprjh30`, branch ID `xwkb9quljkzd`, database `postgres`. Only public managed role ID `zz9u4vjqr8j6` can inherit `lythaus_auth_acceptance`. It acquires the existing 76 privileges, including the reviewed acceptance run and event operations and projected reads. It cannot assume or administer the group. Human Admin, closed enrollment, service grants, provider credentials and serving bindings stay unchanged.

## Evidence and review

1. Verify the [direct login receipt](https://github.com/AsoraKK/Lythaus/actions/runs/48998186147/job/150708362747) and [installation and independent readback](https://github.com/AsoraKK/Lythaus/actions/runs/49040520214/job/150845650726). The latter must show six views, 76 grants, no service membership and the [reviewed forecast](receipts/coordinator-view-forecast-49016778554.json) with digest `71b98b72baafcf2eab055a6150f29d38fdcd39a26a626e682ae96c2d3512b927`. Stop on a conflicting attempt, changed credentials or a different provider identity.
2. From a clean checkout of the reviewed protected main SHA, render `node scripts/ci/new-core-coordinator-membership.mjs check` offline. It classifies both states in one read-only result. The independent installation readback establishes the initial state. If continuity is uncertain, use a fresh owner Console session and require `READY` before seeking approval.
3. Render `node scripts/ci/new-core-coordinator-membership.mjs transaction YYYY-MM-DDTHH:MM:SSZ` offline with the exact UTC start. Hash both complete UTF-8 outputs with LF endings using SHA-256. Submit the hashes, protected SHA, target, role ID, receipts and 30-minute window to the owner for a separate, single-use approval. Confirm exclusive coordination of role, schema and credential changes. Merging the renderer authorizes no database operation.

## Execution and reconciliation

Use only the existing authorized owner Console session after approval. Recheck protected main and the window. Submit the complete matching transaction once. It requires the database owner, the migration lock, the original enrollment, six matching view definitions, exact privileges for all six classes and the expected membership graphs. Only the coordinator graph may change. Any error before commit requires rollback or disconnection.

Reconnect independently and run the complete check. Record only the status, time, protected SHA and packet hashes. `MEMBER_VERIFIED` confirms the database change. `READY` means the change is absent. On any uncertainty, including a missing commit reply, reconcile with this same read before any further decision. Stop on `STOP_DRIFT`, errors or ambiguity. Never repeat the transaction automatically. Any reversal requires a separate review.

A subsequent protected unbound connector run requires its own approval and must authenticate the real dedicated login over verified TLS and test allowed and denied reads. Its expected fingerprints are staging inputs only. This procedure does not create a pool, run acceptance traffic, qualify capacity, move a binding or authorize retirement.

For a failed connector run, retain the reported stage, reason and optional SQLSTATE. A missing role or membership requires a fresh owner check. Identity, grant, graph, ACL or view drift requires reconciliation against the reviewed packet. Never change pins to match an unexplained failure. After any attempted creation, reconcile Cloudflare inventory and provider audit before considering another operation. Only a confirmed preflight stop establishes that creation was never attempted.
