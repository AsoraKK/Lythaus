# Private New-Core pool checks

This test cannot authorize activation. Keep the production writer fence and
the database network restriction in place. Inspect current usage and confirm
that one temporary Worker and one single-step Workflow fit the approved
account allocation. The default smoke scope uses one instance. Full scope
requires its own 35-session approval and six instances in one batch. Do not
add a plan or buy capacity.

Dispatch the private pool check at the reviewed protected main commit. The
existing production reviewer must approve the exact one-use comment printed
by the plan job within 30 minutes of dispatch. Only the first attempt may run.
The job never reads a direct database credential or accepts a SQL payload.

The runner creates a randomly named module with only a Workflow entrypoint.
One instance opens six overlapping read-only transactions using the pinned
Admin, Runtime, Jobs, Privacy, coordinator and isolated Admin connectors.
The two production Privacy bindings use the same connector. Each transaction
checks its primary, role and connection limits, exercises a
deliberate division by zero and checks recovery after rollback. Expect one
SQLSTATE 22012 per session. No accounts or business records are read.
Only aggregate timings and fixed status codes leave the probe.

[PlanetScale ends TLS at its proxy](https://planetscale.com/docs/postgres/connecting).
The backend pg_stat_ssl flag cannot attest this connection. Before upload the
runner negotiates TLS directly with the pinned endpoint, verifies the server
certificate and hostname, and closes without sending any credentials. Before
upload and again before invocation, each Hyperdrive must match its pinned
origin, login, CA certificate, verify-full mode, cache policy and pool size.

Require a successful result, deployment readback and confirmed cleanup.
An interrupted upload, missing readback or cleanup error requires manual
reconciliation using the printed resource name, run ID and immutable version.
Inspect deployments, bindings, schedules, ingress and instance status before
removing any orphan. Do not retry an ambiguous invocation. Terminate only a
matching instance and remove its Workflow before its Worker. Confirm both are
absent, no new routes exist and database sessions have drained.

The default scope measures six concurrent connections and SQL error recovery.
For full scope first verify a successful smoke result, healthy idle primary,
47 ordinary slots with at least 38 free or reusable by the six pools, no
pending operations and the active writer fence. Use one batch only. Five
instances each open one connection per role. A sixth opens the remaining
five isolated Admin sessions. All perform bounded read-only waits and one
deliberate SQL error per session. Require 35 unique run-scoped hashes and
at least five seconds of overlapping server timestamps. Verify Cloudflare
waiters and failures and PlanetScale pressure and cleanup independently.
Neither scope tests emergency responder logins, real queue and user traffic,
production Worker versions, failover or application latency.

Use the separate burst scope to measure 35 concurrent clients performing
three independent short read-only rounds each. No client holds an open
transaction while waiting for a different pool to acquire a connection.
Client lifetimes must overlap according to database timestamps. The run
records round-trip latency including rollback and read recovery. Do not
substitute this for feed latency or the full physical backend test. Preserve
failed full runs, including checkout waits and disconnects. The same account,
health, headroom, authorization, cleanup and observability checks apply.
