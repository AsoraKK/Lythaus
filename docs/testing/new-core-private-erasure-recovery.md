# Private recovery during object erasure

The [disposable rehearsal](../../scripts/tests/new-core-private-erasure-recovery.pg17.mjs) uses synthetic bytes, disk-backed local R2 and PostgreSQL 17. It exercises a proposed deletion protocol. The serving applications still use their existing storage paths.

## Before deleting an original

1. Give each original object a single-use storage key. Every writer and deleter must participate, including previously issued upload URLs, retries and sweepers. A durable record prevents reuse even after object removal. Leave any object whose writers cannot be fenced in place.
2. Journal the intent and the original R2 version. Read the original bytes, calculate their length and SHA-256, and write a private copy under an opaque, per-intent key with create-only semantics. A second reader must retrieve the copy and verify its bytes, its own R2 version, and its recorded association with the original version. Persist the receipt before admitting a delete. Reconcile ambiguous writes against that intent.
3. Verify the original version again. Serialize admission with hold creation for that subject. A committed hold prevents admission. If it commits while an admitted deletion is outstanding, retain the private copy even after the hold is released. A fresh reader can recover the verified bytes privately for reconciliation. Recovery never writes back to the source or to a public route.
4. Record each private PUT before issuing it. If that call times out and the copy is absent, keep the original and the intent; the PUT might still arrive. The same receipt governs later reconciliation. After an uncertain delete, inspect both the pinned copy and the original. A missing source without a prior delete admission, or an unexpected version, requires investigation. The rehearsal lists operations still unresolved after five minutes. Production needs an alert and an assigned responder.

The version check and the writer fence serve different purposes. The Workers R2 API deletes by **key**. A final HEAD cannot prevent a subsequent writer from replacing the bytes before deletion. An ETag alone cannot distinguish two separate writes of identical bytes. [Workers R2 API](https://developers.cloudflare.com/r2/api/workers/workers-api-reference/) · [R2 consistency](https://developers.cloudflare.com/r2/reference/consistency/)

## Private custody and expiry

The proposed destination is a dedicated private EU bucket in the existing account, `lythaus-erasure-recovery-eu`. The rehearsal uses a local bucket. Production approval would require proving that public access, custom domains and `r2.dev` are disabled, that normal app and presigning credentials cannot read or modify the vault, and that no ordinary Worker binds it. The serving Public API, Jobs and Admin already use the private-export bucket for other purposes. A prefix there would share their authority. [R2 public access controls](https://developers.cloudflare.com/r2/buckets/public-buckets/)

Use a dedicated copy service, a separately authorized private evidence reader, and narrowly limited cleanup access. Keep record contents, customer identifiers, object names and keys out of logs. Private readers must verify the journal receipt again on retrieval. The local binding model does not establish the production IAM policy.

The proposed ordinary retention interval is **24 hours after confirmed source removal**. Clean up per intent only after expiry, a fresh hold check, and matching private object identity. Verify absence after the private delete. A routine bucket-wide expiry could destroy held evidence. For interrupted copies where no source deletion was admitted, first prove the original remains intact and identify the temporary copy. Ambiguous cases require reconciliation. A hold that overlapped the source operation survives automatic expiry; disposal requires separate adjudication. Retain only the minimal non-reuse and completion metadata after ordinary cleanup. A production sweep, its retry interval and its overdue-work alert still need an operational owner.

The private copy is the last copy. In the proposed protocol the order between a hold and its final purge is decided at **private purge admission**. Earlier hold requests block that purge. If a hold request arrives after admission, record it durably and report it as pending. Reconcile the outstanding delete before committing the hold. A lost delete reply keeps the subject fenced. Other subjects' holds can proceed. If the purge completed, the later hold cannot recover its bytes. A production adoption decision must explicitly accept that boundary or require a different custody policy.

## Source paths requiring integration

| Existing path | Why private-copy protection alone is insufficient |
| --- | --- |
| [Alpha uploads](../../apps/lythaus-public-api/src/authenticity-alpha.ts), [beta uploads](../../apps/lythaus-public-api/src/authenticity-beta.ts) and the [PUT signer](../../packages/media/src/index.ts) | A signed upload URL writes directly to a quarantine key. Previously issued and in-flight PUTs must be accounted for before marking any such key single-use. |
| [Public media upload](../../apps/lythaus-public-api/src/index.ts) and [Jobs derivative creation, cleanup and retention](../../apps/lythaus-jobs/src/index.ts) | Create-if-absent protects a currently occupied key. Its name can become available after deletion. Other cleanup and retry paths can also issue a raw delete. |
| [Beta display writes](../../apps/lythaus-jobs/src/authenticity-beta.ts) and [private exports](../../apps/lythaus-jobs/src/privacy-export-storage.ts) | A retry can write to the same deterministic key. Inventory writers, readers, issued signatures, queued work and callbacks before converting any family. |

The fixture accepts objects up to 16 MiB. Larger objects require a bounded, tested streaming verifier before eligibility. The rehearsal cannot establish hosted durability or timing, a 24-hour production cleanup SLA, recovery during account loss, or protection for already deleted content. Production also needs to integrate durable pending hold intake, alert on unresolved purges and assign reconciliation to an operator. The new-core release recovery gate covers database, application keys and dependent objects separately.
