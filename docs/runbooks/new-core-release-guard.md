# New-Core release guard

Run `node scripts/ci/new-core-release-guard.mjs staging` for an offline preview
of the four Worker configurations. It checks all six Hyperdrive assignments
against the reviewed manifest and excludes routes, cron schedules and queue
consumers. It prints only the intended bindings. This does not disable existing
provider triggers. Maintain the external writer fence. Resolve placeholders,
verify the actual origin, secrets, storage and service bindings and check the
complete immutable provider version before any activation.

The offline projection derives schema identity from committed migrations
and the six coordinator views in the verified proposal. It checks the
proposal digest before projecting names. Independently validate live view
definitions, ownership, grants and the migration ledger. Keep the base
migration contract separate. A migration-only fingerprint in production
variables is insufficient for this destination. Verify both identity fields
on each candidate and require successful readiness under the actual logins.

Run `node scripts/ci/new-core-release-guard.mjs manifest` to check the proposed
destination in `infrastructure/cloudflare/new-core-serving-bindings.json`.
It must match the pinned account, database, branch, logical database and six
bindings on four Workers. Only Admin and Jobs share the Privacy connector.
The coordinator must use its own connector even though its binding is named
`DB_ADMIN_FRESH`. The manifest requires `activationAuthorized: false`.
Validation grants no permission to activate or roll back a release.

Run `node scripts/ci/new-core-release-guard.mjs config` from the repository root.
The release and production migration workflows reject missing or retired inputs.
The current baseline is intentionally blocked until its active registry, production
Hyperdrive contract, Worker configurations and workflow database selectors have
been reconciled with the verified destination. Keep old receipts in evidence
storage outside the active inputs. Do not import the historical unbound staging
pins as production targets.

Before each Wrangler version deployment, including fallback and zero-weight
staging, the guard reads every requested immutable version through Cloudflare.
It requires the exact Worker-specific New-Core Hyperdrive set.
These checks supplement the provider origin, permissions and recovery gates.
Passing them alone cannot authorize traffic.

If a prior version fails verification, keep the affected surfaces fenced.
Build a reviewed corrective version with New-Core bindings and reconcile
accepted writes and outbound effects before resuming. Never reactivate a
retired deployment. Binding-free maintenance and isolated unbound qualification
use their own protected paths outside these production activation workflows.

Run `node --test scripts/tests/new-core-release-guard.test.mjs` for the
configuration, readback, rollback and workflow wiring regressions.

The retired migration entrypoint only refuses dispatch. Its historical text
under scripts/tests/fixtures/retired is for regression tests only. Never
restore that file as an executable workflow. The old administrator bootstrap
and reassignment procedures receive no database administrator credential.
Preserve the existing mapped administrator and closed enrollment. Any new
migration or administrator repair requires destination-specific review.

Keep activation locked until real pool tests, both protected restores, key
rotation, asynchronous isolation and signed access checks pass. A successful
offline configuration check cannot establish any of those results.

The [private Admin check](new-core-private-admin.md) covers only the isolated
human read path. Its stage, deployment and capacity receipts grant no
authority to activate canonical versions or resume writers.

The production account audit uses the destination inventory and read-only
verifier. Its role map uses the same four production login pins as the pool
checks. Reject any conflicting configured map. The pre-existing contract
checks still require full application grants and a reviewed schema identity.
A private Admin pass cannot make this broader audit pass. Never approve an
older account audit that still names the retiring target.
