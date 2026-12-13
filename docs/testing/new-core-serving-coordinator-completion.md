# Coordinator email completion on new-core

The [fixture patch](../../scripts/tests/fixtures/new-core-serving-coordinator-completion.patch) applies to the coordinator's serving tree `7f87794ba454f270bda5257b8af76b1f6c4a7013`. It uses the existing Public challenge-observation endpoint in `2961ad91f9ad62ff3276f87195b0a7a821b559e1`. The original package lock (`4171411bbbe9530516fe1de9c4287fa8daffd967`), Wrangler configuration (`f75e5883f3daf32c241a0ce74a9548e2d6a080f0`), Worker name, routes and `DB_ADMIN_FRESH` declaration remain the serving versions.

The original coordinator stored a digest of the entire encrypted-context payload's plaintext JSON. Public identifies that payload by the digest of its inner private run token. The original email form also relied on query parameters and sent no chosen password for verification. The serving email sender puts the context and challenge in a URL fragment. The serving Public handler requires the mailbox holder's chosen password. Lastly, the original coordinator queried token hashes directly to decide which workflow events to record.

The projection adopts the serving Public tree's fragment-aware landing, context parsing and password checks. The human confirms through the same coordinator route. The coordinator requires a signed Access subject and same-origin submission, and still checks the Public candidate version and source on every call. Public authenticates the coordinator, validates the unexpired run and reports only that run's challenge state. A delivered, eligible initial, resend or reset challenge may proceed. The exact expected replay denial and a second observation confirming consumption precede event insertion. The existing unique event key makes a repeated submission idempotent.

## Disposable receipt

The [PG17 test](../../scripts/tests/new-core-serving-coordinator.pg17.mjs) ran on 8 December 2026 at 20:32 UTC with the actual coordinator and Public handlers, two distinct scoped PostgreSQL logins and synthetic signed Access. The runner verified the 558 grant entries before testing. The initial Admin profile denied acceptance-run creation with SQLSTATE 42501. The disposable overlay then used only two relations from the reviewed column plan. For runs it allowed 28 SELECT columns, 16 INSERT columns and UPDATE on status. For events it allowed INSERT on three columns and SELECT on its two conflict-key columns. The coordinator remained unable to read either challenge table's token hashes. This measures the permissions used for the focused rehearsal and leaves the full coordinator minimum under review.

| Rehearsal case | Observed result |
| --- | --- |
| Fragment landing in the serving Public tree's Chromium | The page cleared the fragment, populated the matching form, showed the password-confirmation field and recorded zero events. |
| Missing signed Access or foreign origin | HTTP 401 or 400. |
| Right token with a different active run, or missing delivery observation | Request denied, no success event on either run. |
| Lost readback after successful initial verification | The token was consumed. The coordinator recorded no event until a retry confirmed the state and the expected replay denial. |
| Initial verification, resend verification and password reset with duplicate submissions | HTTP 200 for the reconciled submissions, exactly six distinct completion/replay events on the intended run and zero on the unrelated run. |

The applied coordinator entry is blob `c130b0d851cfa4cbab60084072d480fce4462618`. The other three blobs match the serving Public tree's landing and pure contract helpers. Wrangler 4.119.0 with Node 22.23.4 produced `index.js` of 301,474 bytes, SHA-256 `dc65291792c7bc4c1fdad50f244efbd83af6644a23c24d61e23a3ac6c55da697`, in an offline dry-run.

To reproduce, use an untouched checkout of the Public SHA and a separate checkout of the coordinator SHA with their lockfile dependencies and the pinned Chromium available. Apply the fixture only to the coordinator checkout. Set `SERVING_PUBLIC_WORKTREE` and `SERVING_COORDINATOR_CANDIDATE` to those directories, then run `node scripts/ci/run-new-core-erasure-pg17.mjs --serving-coordinator`. The runner creates and tears down its loopback-only fixture.

## Remaining release work

The test seeds synthetic delivery and account records. It does not qualify live mailbox delivery, real Access, the complete Keeper observer, controlled expired-resend preparation, Workers routing, or the target connection through hosted Hyperdrive. The patch declines expired or superseded challenges. Its normal completion response preserves the existing HTML response contract. Old-core acceptance runs and messages must remain fenced under the no-import plan.

The read-only live catalogue check at 20:20:16 UTC confirmed the production Admin login has no SELECT on either token-hash column. Keep those denials. Qualify the precise acceptance ledger permissions separately if this coordinator must ship. The production candidate comparator currently disallows coordinator module changes and needs a separately reviewed release-specific path before this candidate can be admitted.
