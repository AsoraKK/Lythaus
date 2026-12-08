# New-core service workflow rehearsal

The clean cutover preserves the existing applications and imports no old-core records. This review uses disposable PostgreSQL 17, generated service credentials and synthetic accounts. The two database proposals for public routes are separate from the erasure proposals. All proposal files are under `database/planetscale/proposals` outside the committed migration manifest.

## Starting permissions

The [protected check](https://github.com/AsoraKK/Lythaus/actions/runs/47844505529/job/146716686316) reported 228 Runtime, 190 Jobs and 140 Privacy privileges on new-core. The rehearsal authenticates as each service, checks the signed-in and effective role and inherited group, verifies the recorded effective grant lists by SHA-256, and runs two fresh clusters. A second pass temporarily removes seven direct Runtime DELETE grants and one Jobs DELETE grant. The exact retained lists are checked again afterward. The synthetic service logins are never used outside the local server. The [test runner](../../scripts/ci/run-new-core-erasure-pg17.mjs) uses the CI job's existing PostgreSQL 17 image or binaries selected by `ERASURE_PG_BIN`.

## Reviewable changes

| Change | Evidence and limits |
| --- | --- |
| Reserve the deleted account state for Privacy | Runtime completes email recovery and sign-in with the original account UUID. Runtime and Jobs cannot insert a deleted identity, change status to deleted or set the deletion timestamp. Privacy completes an unheld erasure. |
| Give Jobs `EXECUTE` on `trust.lock_reputation_subject(uuid)` | The actual terminal step, replayed against the baseline, fails with PostgreSQL `42883` and leaves the balance intact. The helper locks the selected subject and returns status. Jobs can call it, Runtime and Privacy cannot, the caller cannot delegate execution, and rollback releases the lock. The helper has a fixed search path. No new service table privileges are needed for it. |
| Allow the two existing public reads | Runtime requires `USAGE` on `editorial`, `SELECT (id, title, post_id, published_at)` on `editorial.publications`, and `SELECT (id, user_id, reward_id, reward_level, reward_title, redeemed_at, status)` on `trust.reward_redemptions`. |
| Preserve eligible reward redemption | The independent POST proposal adds only `INSERT (id, user_id, reward_id, reward_level, reward_title)` on `trust.reward_redemptions` to Runtime. Status and redemption time remain server-controlled. |

Each missing read was reproduced through the corresponding entitled or signed-in handler with HTTP 500 and SQLSTATE `42501`. Each proposed permission was removed individually in the disposable database and the operation failed again. With the reads in place, the news board returned published content and enforced entitlement; reward history returned only the signed-in account's records. Both GETs returned HTTP 200 private JSON. On the independent write proposal, a real eligible redemption and its replay both returned 201 with one persisted record. Schema creation, unrelated editorial columns, column-wide table access, reward UPDATE and DELETE, and admin bootstrap remained denied. The three handlers and checked-in Public API variables match the [last recorded serving source](https://github.com/AsoraKK/Lythaus/blob/2961ad91f9ad62ff3276f87195b0a7a821b559e1/apps/lythaus-public-api/src/index.ts). This comparison uses source and a deployment receipt; rechecking the serving deployment belongs to the release preflight.

## Optional DELETE cleanup

| Service | Unmatched grants removed only in the second fixture | Application workflows compared |
| --- | --- | --- |
| Runtime | `feed.feed_events`, `feed.user_inbox` | Signed feed response includes the seeded post; Jobs removes subject inbox and feed rows during erasure. |
| Runtime | `feed.notifications`, `feed.notification_devices`, `feed.notification_preferences` | Notification list/dismissal, device registration/revocation and preference update. |
| Runtime | `social.profiles`, `system.idempotency_keys` | Signed profile edit and preference update with idempotent replay. Privacy removes the target's profile during erasure. |
| Jobs | `system.outbox_events` | Two real scheduled passes retain the dispatch row and send the event once. |

None of the eight had a demonstrated physical DELETE on its own service binding in the exercised workflows. Retain them pending separate review of dormant consumers, optional configurations and indirect calls. The other service-specific DELETE rights and Privacy's protected deletion authority are outside this revoke comparison.

## Release boundary

A hold already in effect blocks redaction and final identity erasure. A hold between the committed Jobs redaction of posts and comments and Privacy's transaction preserves the remaining identity records. It cannot restore content already redacted. The control account's rows and objects are checked independently. The release must account for an external object deletion that has already been admitted when a hold commits. PostgreSQL and R2 do not share an atomic transaction.

Nine object scenarios send deletion requests through a local workerd Worker to disposable R2 storage. Barriers commit a new hold after the storage Worker receives a request, during an outstanding bucket delete, or drop its acknowledgment after the key has been removed. The tests inspect the remaining bytes independently and resume a fresh workflow instance using its previously completed steps. Standard approved media, quarantine uploads, private exports, beta media and the retention cleanup are covered. A prior hold preserved every key. An overlapping hold allowed the one admitted key to disappear; subsequent keys and unrelated accounts were preserved. In the lost-reply case without a hold the retry confirmed the missing key and completed. The beta scheduled sweep also skipped held keys.

The [private recovery implementation and disposable tests](new-core-private-erasure-recovery.md) exercise the admitted-delete race through the draft Public, Jobs and Admin paths. The extra SQL proposal gives the private coordinator its own scoped group, records hold outcomes, and grants Privacy a single aggregate status routine. Neither GET permissions, redemption INSERTs nor the optional DELETE comparison is part of that change. The 16 deferred privileges remain outside this proposal.

A working fixture or a green pull request cannot authorize database changes. Qualification of each production connector, shared connection capacity, the signed production Admin identity, and fresh recovery evidence remain separate cutover gates. Old-core and its legal hold remain under the existing release and retirement controls.
