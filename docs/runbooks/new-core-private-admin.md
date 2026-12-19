# Private New-Core Admin acceptance

## Workload decision, 19 December 2026

This decision covers a single enrolled human on the existing isolated host. It
permits only the Flags screen and same-origin health and case reads. Each
request uses at most one database connection at a time. A health check releases
Admin before consulting Privacy. The SQL transactions enforce read-only mode
and a three-second statement timeout. No rate-limit writes, enrollment, job
triggers, authentication issuance or moderation actions are exposed here.

[Run 50333845283](https://github.com/AsoraKK/Lythaus/actions/runs/50333845283)
completed 880 short read-only rounds across five dedicated production pools
at 5, 10, 15, 20, 25 and 35 clients. The 35-client level overlapped for
18.549 seconds. The controller measured 8.27 rounds per second and repeat
p95 of 2185–3104 ms including deliberate failure, rollback and a further read.
An independent observer saw 25 pooled backends and 30 connections including
the observer, with at least 17 ordinary slots free in samples. Idle
transactions returned to zero. Waiting clients occurred in every pool.
These measurements support this bounded read path only.

Preserve [the failed physical hold](https://github.com/AsoraKK/Lythaus/actions/runs/50296859408)
and the failed burst runs [50306485412](https://github.com/AsoraKK/Lythaus/actions/runs/50306485412)
and [50313565776](https://github.com/AsoraKK/Lythaus/actions/runs/50313565776).
Client overlap cannot establish 35 held backends, sustained endpoint latency
or emergency access. Leave the physical gate in force for broader release.
Retain 10 isolated slots until every consumer is detached and provider session
drainage is verified. The current model budgets 35 pooled, five direct, three
responders and three reserved of 50. After verified retirement, the model
budgets 25 pooled plus the same allowances, leaving 14. Before substituting
a five-pool model for the historical gate, require a separate reviewed
decision, physical pool saturation and recovery, concurrent responder access,
background overlap, cold and warm endpoint measurements and feed p95 below
200 ms. Treat pool limits as soft.

## Single-use deployment

Verify the production host fence, scheduler and queue pauses and source
network isolation independently. The protected workflow
`new-core-private-admin.yml` requires the exact reviewed main SHA. Review the
plan's single-use comment including its run and module digest within 29
minutes of creation. Its scope is non-serving stage, full verification and
activation on `admin-new-core-test.lythaus.co` alone. The controller refuses
a changed source, previous deployment, version inventory, Access selector,
issuer, audience, module, route, logging, preview setting or connector.
The SQL step checks the destination primary and all 22 ledger entries under
the actual Admin login before testing the enrolled principal and case query.
It cannot migrate or grant. The Worker inherits the enrolled subject key
from its pinned serving parent on the same Worker ID. No key is exported.
For the phone layout repair require version 7 from run 50468960550 as the
sole serving parent. Compare its complete binding set, including the
production Admin and Privacy connections. Keep all earlier versions inactive.
Before dispatch, run `node scripts/owner-check/build.mjs` then
`node scripts/owner-check/mobile.mjs <module-sha256>` with the local
Playwright WebKit browser. This checks bundled assets against fixtures.
The live human sign-in remains a separate step.

Keep all four production Workers fenced. The isolated version is outside
the six production bindings. The expired October independent recovery
exception grants no authority here. Native restore, independent recovery
or a valid reviewed exception for its exact scope, and the other release
gates still apply before enabling writers.

On a missing response, read the active deployment, immutable version, route
and Access configuration directly. Stop on ambiguity. If the active child
fails, block the isolated host and prepare a reviewed New-Core correction.
Never replay an unverified deployment or reopen bootstrap.

## Human acceptance

1. Confirm that anonymous GETs to the page and both API endpoints challenge
   through Access. Confirm only the existing human can enter.
2. In a fresh private window open https://admin-new-core-test.lythaus.co/flags
   and sign in as the existing owner. Look for “Private New-Core check · Read
   only” and a loaded case list. Select Refresh. A failed request must never
   display a successful empty result.
   On a phone the owner header must appear above the heading. Check that the
   case list fits the viewport and that no empty column headings or stale
   rows appear. The rest of the control panel is intentionally unavailable.
3. Verify the actual version, source, timestamp and list shape using the
   signed session procedure in `new-core-isolated-admin-setup.md`. Correlate
   the window with Admin and Privacy pool events. Record only status,
   deployment IDs, aggregate latency, counts and booleans. An owner report
   and aggregate pool traffic alone cannot certify the entire session.
4. Keep the original isolated pool and enrolled Worker in custody pending
   separate consumer, drainage, key continuity and retirement review.
