# New-core physical connector qualification preparation

The private service probe is a buildable candidate, not a deployed or qualified
service. `buildPhysicalServiceWorker()` embeds the reviewed service inspector and
its SQL contracts. Each invocation uses one native Hyperdrive binding and one
read-only transaction for the primary/session identity, role graph, ACL
fingerprints, representative reads and protected erasure boundary. It returns
only a bounded result. It does not attest the Cloudflare origin TLS settings or
the actual connector ID: obtain those from separate provider readbacks. The
broader DELETE inventory is not evidence that optional revokes were applied.

Before any separately approved physical invocation, pin the exact built module
digest, each new connector ID and its independently read origin, role, CA,
verify-full setting and disabled cache. Verify the protected private delivery
path has no public route, workers.dev, preview, serving traffic or unintended
bindings, and verify those conditions again after cleanup. The one-use secret
must remain private. A successful direct login does not replace the native
Worker result. Test each of Runtime, Jobs and Privacy separately and reconcile
the worker/version and attachment inventories after each test. The actual
provider-origin TLS and physical role remain unverified until these readbacks.

The separate load Worker defaults to disabled. One invocation holds one
read-only transaction for at most twenty one-second waits after checking its
role and primary. `runPhysicalAdmission` is an adapter-based draft, not a
protected deployment or a production-ready transport: its adapters must be
reviewed and bound to the exact Worker versions, five connector IDs, run and
trusted origin/pool observations. The controller bounds each observation to
five seconds, each launch to ten seconds, completion to 30 seconds and cleanup
to 25 seconds. It aborts on failure; `load_cleanup_unconfirmed` requires
independent origin reconciliation. A hosted adapter must honor the supplied
abort signal, refuse new dispatches after cancellation, and bound and reconcile
every remote invocation. A late request or an HTTP abort is not proof that the
database transaction ended.

The missing hosted adapter must bind a protected run and immutable Worker
version to each provider-read-back connector ID; invoke only its matching
private service binding; authenticate and timestamp a primary query of actual
active origin sessions grouped by the five pinned roles; and collect complete,
fresh pool waiter/error observations for those same connector IDs. It must
independently verify no unintended route, preview or attachment exists before
and after the run. Missing, stale, partial or unattributable observations stop
admission. This repository currently contains no such trusted hosted adapter or
protected deployment and invocation workflow.

The requester must separately approve the exact Worker build and connector IDs,
private staging and cleanup, restart window, bounded load, monitoring, response
slot test and any associated cost before execution. Require a separately approved restart to 41 maximum connections and
verify 38 ordinary slots afterward. The existing Admin diagnostic pins 22 and
must run before restart or receive a separately reviewed update.

Require two baseline samples at least 15 seconds apart. During admission stop on
missing primary or pool observations, a sampling gap over 15 seconds, or any
checkout error or waiter. At baseline require at most five other clients and no
tagged workload transactions. Count idle service-pool connections toward total
occupancy. Require 35 sessions with 10 active isolated and five active for each
production role in the same primary sample. Preserve three free ordinary slots
except during the separately authorized responder probe.

While the workload is active, open three separately authenticated direct
read-only transactions. Each verifies the primary, TLS and ordinary slot class.
The observer must see all three distinct responder backend PIDs, all 30 tagged
active origins and 38 total clients in a single fresh sample. The controller
closes the responders immediately, then checks that the workloads finished,
the responder PIDs disappeared and no tagged transaction remains. If no
responder adapter was supplied, the outcome remains `NOT_TESTED`. A pool
waiter observation is an independent input throughout.

On disposable PostgreSQL 17, maximums of 25, 40 and 41 admitted respectively
17, 30 and 30 of the 30 concurrent workload sessions, and 0, 2 and 3 of three
ordinary responders. These are local direct-database results, not physical
Hyperdrive evidence. Cloudflare documents origin pool limits as soft, so a
successful request count alone cannot establish origin overlap. [Cloudflare
connection pooling](https://developers.cloudflare.com/hyperdrive/configuration/tune-connection-pool/)
