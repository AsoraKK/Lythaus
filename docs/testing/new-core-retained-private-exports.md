# Four production pools with private export originals

The 8 December serving configuration disables standard image uploads, image processing, and alpha and beta intake. Beta storage remains enabled. Runtime, Jobs, Privacy and Admin still need their own scoped database connections. The proposed Jobs variable `PRIVATE_EXPORT_RETAIN_ORIGINALS=true` permits ordinary private account exports with the existing private R2 bucket when the recovery service is absent. It is unset in every checked-in Worker configuration.

The existing draft without the variable accepts an export with HTTP 202 and emits one outbox event. Replaying the queue message acknowledges both deliveries and starts one export. The actual workflow builds the passport, then fails at `store-export-and-complete-request` with `recovery_service_unavailable`. Neither DB manifest nor downloadable object is published. The owner's export download returns 404. The recorded 558 privileges were sufficient to reach this failure.

## Storage and admission

The live configuration read on 8 December identified `lythaus-private-exports-dev` in WEUR with default jurisdiction. The Cloudflare API returned zero custom domains, a disabled managed public domain, and zero lock rules. Its enabled `exports/` lifecycle deletes objects after 2,592,000 seconds. The separate bucket-wide rule aborts incomplete multipart uploads after 604,800 seconds. The rehearsal uses the distinct `new-core/retained-exports-v1/` prefix. It contains a subject, request and immutable manifest UUID in each generation. Recheck the bucket policy, private read/write authority and competing writers immediately before operational approval. No production object was retrieved as part of the bucket-configuration inspection. [Existing private exports bucket](https://dash.cloudflare.com/e5b7ae46e04698f507b7e4b3d4ef1af0/r2/default/buckets/lythaus-private-exports-dev/settings)

Privacy reserves the object under the existing request and account locks, records its expected SHA-256 in the manifest, and appends the independent `retained_export_reserved` request event. The caller completes that short transaction before R2. Storage uses a create-only PUT, followed by independent retrieval and verification of bytes and manifest identity. The final short transaction rechecks the account, records the verified object version and completes publication. A completed request gives its owner seven days to download. A retry keeps that expiry. The normal download checks the generation key and its byte digest. A different owner or expired request cannot fetch the bytes. There is no additional database login, schema or R2 policy change in this option.

## Erasure and reconciliation

For a subject with a retained or in-flight export, account deletion locks the account and revokes its sessions. A current hold yields `blocked`. Otherwise the deletion stays `processing` and records `private_storage_reconciliation_pending` before redaction or final deletion. It preserves original bytes, the account data and the absence of a completion tombstone. A missing manifest still has its independent reservation event. Other accounts can continue using the service. A delayed PUT that committed after account lock can leave a private, unpublished object with its request and reservation intact. The 24-hour private-copy purge runs separately and can remain off.

The Privacy operator can measure the backlog without listing individual objects or subject IDs:

```sql
SELECT EXISTS (
         SELECT FROM privacy.legal_holds h WHERE h.subject_id=r.subject_id AND h.active
       ) AS active_hold,
       count(*) AS pending_reservations, min(e.created_at) AS oldest_reservation
FROM privacy.request_events e JOIN privacy.requests r ON r.id=e.request_id
WHERE e.event_type='retained_export_reserved'
  AND NOT EXISTS (
    SELECT FROM privacy.request_events c WHERE c.request_id=r.id AND c.event_type='retained_export_reconciled'
      AND c.metadata->>'manifestId'=e.metadata->>'manifestId'
  )
GROUP BY 1;
```

The proposed Privacy operator reviews the backlog daily and triages each new pending erasure within 24 hours. This is a review interval. Check applicable deletion deadlines before enabling the option. Under private access, compare **all** reservation events, completed version receipts and manifests with a fully paginated R2 inventory limited to `new-core/retained-exports-v1/`. Derive each expected object key from the subject, request and manifest IDs. Independently retrieve and hash the bytes, compare the returned storage version to the completed receipt when one exists, and establish current holds and writer status. A missing manifest, unexpected object or lost or delayed PUT belongs in the reconciliation inventory. A single missing-object response cannot discharge an admitted write that could still finish. Return only aggregate counts and ages to ordinary reporting.

A proposed separately approved, time-bounded protected batch could reuse the reviewed recovery-copy protocol with one scoped, short-lived direct database connection and narrow private object access. This would avoid a permanent fifth pool. Its adoption of these retained generations, authorization boundaries, primary headroom and end-to-end behavior still require rehearsal. Before any destructive storage operation it must fence outstanding writers, durably claim the exact generation, independently verify a private recovery copy and serialize admission with hold capture. Hold-overlap cases retain the protected bytes. A verified ordinary purge, independent absence readback and a durable disposition allow the batch to retire the matching manifest and record `retained_export_reconciled` for that exact manifest ID. Known held bytes stay private. Reconciliation never restores a public URL. Resume the original deletion request as a fresh attempt after all its generations are reconciled. Until a closer is reviewed and tested, physical erasure of these retained originals can remain pending indefinitely. The option is unsuitable for any deletion deadline the operator cannot meet.

## Disposable results

Run `node scripts/ci/run-new-core-erasure-pg17.mjs --four-pool` against disposable PostgreSQL 17. The runner verifies the 228 Runtime, 190 Jobs and 140 Privacy privileges before creating any recovery schema or role. Its full existing suite also exercises the enabled recovery implementation on separate grant configurations. Source storage is local Miniflare R2. Public requests use synthetic signed identities. Database bindings connect to the local cluster under three separately authenticated service logins.

| Case | Observed result |
| --- | --- |
| Current upload admission | Standard upload and beta intake returned 404. Alpha returned 429 for the valid request under its paused policy. A stale standard-media event delivered to the disabled processor requested Queue retry and left no consumer-inbox claim. Drain or fence these messages and their DLQ on their source before switching. |
| Opt-in private export | The same accepted request completed. The signed owner's normal download returned 200, `private, no-store` and the manifest SHA-256. A different owner and an expired link returned 404. A lost storage reply and a fresh workflow replay kept one manifest and the original R2 version. |
| Expiry, late hold and tampering | Logical expiry removed download access. The scheduled expiry pass left the original bytes intact. Replayed erasure requests recorded one pending event. Held and unrelated objects were preserved. A PUT that crossed a hold and account lock left a private object without a completed export or erasure tombstone. A corrupted object was denied to the requester, and removal of its manifest did not discharge its reservation. |
| Existing Rewards and news | The unchanged current grants cannot read the Rewards history and news board. The separate read proposal gives Runtime editorial schema usage and four publication plus seven redemption SELECT columns. The independent five-column redemption INSERT proposal is required for eligible redemption and idempotent replay. The test verifies other writes remain denied. No monthly Rewards feature or optional DELETE revoke is part of this path. |

No real Hyperdrive connection load, hosted storage durability, live erasure disposition or public release acceptance is inferred from this rehearsal. Restore inventory must include the reservation and completion events, manifests, private bytes and version mappings for these objects.
