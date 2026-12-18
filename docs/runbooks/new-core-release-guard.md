# New-Core release guard

Run `node scripts/ci/new-core-release-guard.mjs config` from the repository root.
The release and production migration workflows reject missing or retired inputs.
The current baseline is intentionally blocked until its active registry, production
Hyperdrive contract, Worker configurations and workflow database selectors have
been reconciled with the verified destination. Keep old receipts in evidence
storage outside the active inputs. Do not import the historical unbound staging
pins as production targets.

Before each Wrangler version deployment, including fallback and zero-weight
staging, the guard reads every requested immutable version through Cloudflare.
It requires the exact Worker-specific New-Core Hyperdrive set. The coordinator
remains denied until its dedicated qualified connector ID is added by review.
These checks supplement the provider origin, permissions and recovery gates.
Passing them alone cannot authorize traffic.

If a prior version fails verification, keep the affected surfaces fenced.
Build a reviewed corrective version with New-Core bindings and reconcile
accepted writes and outbound effects before resuming. Never reactivate a
retired deployment. Binding-free maintenance and isolated unbound qualification
use their own protected paths outside these production activation workflows.

Run `node --test scripts/tests/new-core-release-guard.test.mjs` for the
configuration, readback, rollback and workflow wiring regressions.
