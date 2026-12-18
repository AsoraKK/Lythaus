# Private New-Core pool check

This test cannot authorize activation. Keep the production writer fence and
the database network restriction in place. Inspect current usage and confirm
that one temporary Worker and one single-step Workflow fit the approved
account allocation. Do not add a plan or buy capacity.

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

This measures six concurrent connections and SQL error recovery. It does
not test the 35 pooled sessions, responder reservations, queue and user
traffic, production Worker versions, failover or application latency.
