# Disposable Admin origin timeout trial

The Cloudflare-hosted trial is blocked before setup. The Lythaus account inventory at 06:37:08 UTC on 7 December 2026 returned nine Workers, seven Hyperdrive configurations, five Worker custom domains and three Worker routes. Neither named trial Worker nor the named trial pool exists. The two trial hostnames had zero matching DNS records, Worker custom domains or routes. The reviewed names and resource boundaries are in the [reservation packet](https://github.com/AsoraKK/Lythaus/blob/09cabb11291f1b50511f3214830cd44a24a7d83d/docs/evidence/production-admin-disposable-gate.md). The account’s existing Lythaus Workers serve the product, coordinate authentication or host the reserved isolated Admin. A synthetic-only TLS origin and disposable pool are needed for the Hyperdrive phase.

## Reproduced failure

The original synthetic activity Worker waited for the reply to `BEGIN READ ONLY` before setting the origin transaction timeout. In a disposable PostgreSQL 17 test, a loopback relay withheld that reply and retained the real origin connection after client disconnect. The independent observer saw an idle open transaction. The Worker returned 503 at 752 ms. At 5,005 ms the observer still saw one open transaction and zero active statements. The fixture then closed its retained connection and independently confirmed it was gone. [Original fixture](https://github.com/AsoraKK/Lythaus/blob/09cabb11291f1b50511f3214830cd44a24a7d83d/scripts/tests/fixtures/admin-window/pool-target.mjs)

Batching an explicit `BEGIN` with the timeout settings still allowed an aborted transaction to remain open after a statement error with the lease retained. The observer now counts both a non-null transaction start and either idle-in-transaction state, including aborted transactions.

## Fixture correction

The disposable activity Worker now sends its fixed SQL statements in one PostgreSQL simple-query message. The server executes them in one implicit read-only transaction and ends that transaction on completion or error. The client verifies idle protocol state before and after the batch, all command tags, the primary, synthetic database and scoped role. It retains the 750 ms verified round trip and five-second end-to-end deadline. This change applies only to the synthetic activity Worker. [PostgreSQL simple-query transaction semantics](https://www.postgresql.org/docs/17/protocol-flow.html#PROTOCOL-FLOW-MULTI-STATEMENT)

The network-isolated fixture makes one request per independent fault and checks that exactly one client connected. It uses two primary samples at least 15 seconds apart, checks the 22 ordinary slots and keeps an independent observer throughout. The relay either withholds the first SQL reply or stalls SQL inside the transaction. It deliberately retains the origin while the observer checks active SQL, open transactions and advisory locks. Every remaining diagnostic session must be idle outside a transaction. Only then does fixture teardown close the retained connection. The `DISPOSABLE_ORIGIN` lines in the signed-comparison CI job give timestamps, request counts, response time and origin readback for each fault.

The Cloudflare gate still requires real edge A/B selection and removal, origin readback through the actual disposable Hyperdrive and a complete end-to-end controller rehearsal. There is no production approval run. Pool waiting-client counts remain unknown.

## Signed membership handler

The draft above `cc8299cef4274f105e8310d5648615eed1986290` applies the implicit transaction to the actual signed membership handler. It starts a three-second work budget when the handler receives the request. Acquiring the dedicated client and receiving a verified result share a 750 ms limit. The connection is retired before returning. The outer controller must include its own admission and forwarding time in the five-second deadline.

One fixed PostgreSQL simple-query message sets read-only transaction and timeout settings, checks the primary database, branch and both role identities, and attempts the transaction-scoped advisory lock. Membership is read on that connection only after database admission. A denied admission sets the membership query's row limit to zero. The test independently inspects the executed PostgreSQL plan under lock contention and requires zero scans of the membership relation. SQL receives no Access assertion, email, subject or identity key.

The signed handler's default entry point is exercised against a disposable PostgreSQL 17 primary with synthetic assertions. The repeated faults use a loopback relay which retains the origin lease after client disconnect. An independent observer checks active statements, open or aborted transactions and advisory locks while that lease remains. The fixture tests a lost first SQL reply, a stalled statement and controller cancellation. The ordinary success, signed nonmember, wrong database, missing assertion and binding mismatch checks run in the same suite.

The committed diagnostic policy is disabled. The fixture's native transport and Access key set are local. Hosted Cloudflare edge selection, one-use permit enforcement, controller-to-handler cancellation and time accounting, monitoring on the actual Hyperdrive, restoration of the original deployment, and the intended production subject still require their respective receipts.
