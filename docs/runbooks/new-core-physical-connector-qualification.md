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
Worker result. Test Runtime, Jobs, Privacy and the coordinator separately and reconcile
the worker/version and attachment inventories after each test. The actual
provider-origin TLS and physical role remain unverified until these readbacks.

Keep Runtime's GET check separate from redemption. The protected GET readback
accepts only the original role graph and ACL plus the one schema and eleven
column privileges. Verify this state before considering the separate five
redemption INSERT privileges. The release connector requires both sets. It
checks both proposal digests, all 17 distinct ACL entries including grantor,
recipient and grant option, the original ACL after excluding exactly those
entries and the unchanged membership graph. Both projected SELECTs must
execute with zero rows. Any intervening permission change requires review.
No qualification code can apply either proposal.

The installed views add twelve PostgreSQL type entries to every class.
The packaged Runtime, Jobs and Privacy checks require their full projected
ACLs and original membership graphs from the [reviewed forecast](receipts/coordinator-view-forecast-49016778554.json).
Removing exactly those twelve entries from the comparison must reproduce each
pre-installation ACL. Runtime also checks that excluding those entries and the
17 approved Runtime grants reproduces its original login contract. These are
read-only comparisons. The checks never modify an ACL or accept the old state.

## Dedicated sign-in coordinator

The [coordinator permission proposal](../../database/planetscale/proposals/new-core-auth-acceptance-views.json) contains only the five grant statements and six security-barrier view definitions from the PG17 fixture. To reproduce the statement digest, join its lines with LF and append one final LF. The [comparison test](../../scripts/tests/new-core-service-hyperdrive-coordinator-packet.test.mjs) expands each grant and matches the 76 permissions to the direct inspector. The view digest covers PostgreSQL's stored definitions, owners and options and requires a separate readback.

The [installation job](https://github.com/AsoraKK/Lythaus/actions/runs/49040520214/job/150845650726) committed the six views and 76 privileges and verified them in a new session with no service membership. Do not repeat the installation. Follow the [separate membership procedure](new-core-coordinator-membership.md) before qualifying the dedicated login.

The coordinator keeps the binding name `DB_ADMIN_FRESH`. Its dedicated
Hyperdrive name is `lythaus-new-core-production-auth-acceptance`. Use only
the provider role `lythaus-production-auth-acceptance` and protected
`production/LYTHAUS_NEW_CORE_AUTH_ACCEPTANCE_DATABASE_URL`. Do not dispatch
the coordinator option until the private credential, SQL permission group,
view installation and membership have their own approvals and readbacks.
The managed role ID, exact class ACL and membership graph fingerprints must
be reviewed on protected main. The three expected values in this draft
describe the required state after the grant. Require a fresh owner
readback and the protected direct login checks. The coordinator connector
ID remains unset until an independently verified creation receipt exists.

The migration owner must own the six projected views. Pin the 76 exact
privileges, view definitions and options independently of the class ACL.
Run eight zero-row reads and confirm denial of the password hash, both
challenge hashes, raw delivery reference, membership and raw audit reads.
The provider preflight must classify the new connector as absent twice.
If creation is later approved, require two readbacks with zero attachments
and a separate reviewed connector ID pin. A lost acknowledgement always
requires reconciliation. Never substitute the Admin origin login.

## Simultaneous admission

The separate load Worker defaults to disabled. One invocation holds one
read-only transaction for at most twenty one-second waits after checking its
role and primary. `runPhysicalAdmission` is an adapter-based draft, not a
protected deployment or a production-ready transport: its adapters must be
reviewed and bound to the exact Worker versions, six connector IDs, run and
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
active origin sessions grouped by the six pinned roles. Collect one timestamped
observation of waiting clients and errors per connector at or before each
primary sample. Both readings must be at most 15 seconds old at admission.
An aggregate zero cannot compensate for an absent pool. The adapter must
independently verify no unintended route, preview or attachment exists before
and after the run. Missing, stale, partial or unattributable observations stop
admission. The [pool observer](../../scripts/ci/new-core-physical-pool-observer.mjs)
is a candidate for the observation step only. Supply the approved six IDs,
a dedicated analytics reader, and the separately authenticated primary observer.
For each ID it reads Cloudflare Analytics SQL across the preceding 15 seconds
and checks both pool states and completion events before sampling the primary.
It rejects missing, sampled, truncated, stale or unattributable results, any
waiter and any event except a completed query. The older of the two streams
determines the sample time. An idle pool with no events stops the check.
It cannot establish provider ingestion completeness. The protected invocation,
real time delivery guarantee and independent attachment checks remain open.

At 00:47:44 UTC on 12 December 2026 neither existing new-core connector
returned any pool rows or events in the preceding 15 seconds. An earlier
15-minute read included sampled pool records. These observations cannot
qualify admission. Establish a timely unsampled source before requesting load.

The requester must separately approve the exact Worker build and connector IDs,
private staging and cleanup, restart window, bounded load, monitoring, response
slot test and any associated cost before execution. Require a separately approved
restart to 46 maximum connections and verify 43 ordinary slots afterward.
The existing Admin diagnostic pins 22 and
must run before restart or receive a separately reviewed update.

Require two baseline samples at least 15 seconds apart. During admission stop on
missing primary or pool observations, a sampling gap over 15 seconds, or any
checkout error or waiter. At baseline require at most five other clients and no
tagged workload transactions. Count idle service-pool connections toward total
occupancy. Require 35 sessions with 10 active isolated and five active for each
production role in the same primary sample. The five production logins belong
to Admin, Runtime, Jobs, Privacy and the sign-in coordinator. Require all 35
tagged transactions alongside five other clients including the observer at
both peak measurements. Preserve three free ordinary slots
except during the separately authorized responder probe.

While the workload is active, open three separately authenticated direct
read-only transactions. Each verifies the primary, TLS and ordinary slot class.
The observer must see all three distinct responder backend PIDs, all 35 tagged
active origins and 43 total clients in the very next primary sample. The controller
closes the responders immediately, then checks that the workloads finished,
the responder PIDs disappeared and no tagged transaction remains. If no
responder adapter was supplied, the outcome remains `NOT_TESTED`. A pool
waiter observation is an independent input throughout.

On disposable PostgreSQL 17, maximums of 25, 41, 45 and 46 admitted respectively
17, 33, 35 and 35 of the 35 workload sessions, and 0, 0, 2 and 3 of three
ordinary responders. At 46 a second run used concurrent TLS connections and
the primary observer to verify overlap and cleanup. The fixture simulates all
six pool observations. Physical Hyperdrive admission remains unproven.
Cloudflare documents origin pool limits as soft, so a
successful request count alone cannot establish origin overlap. [Cloudflare
connection pooling](https://developers.cloudflare.com/hyperdrive/configuration/tune-connection-pool/)
