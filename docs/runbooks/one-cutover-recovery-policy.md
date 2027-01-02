# One-cutover recovery policy

## Forward recovery from 18 December 2026

Only trusted New-Core checkpoints may be restored. Preserve administrator
enrollment and required evidence separately. Ordinary accounts must register
again. Never import prior sessions, identity mappings, messages or credentials.
Keep writers, scheduled jobs and deliveries fenced during recovery. Require
both isolated restores and reconcile accepted writes and external effects
before resuming. Previous application code requires fresh binding verification
under the [release guard](new-core-release-guard.md). Treat earlier source
rollback instructions as historical evidence only.

## Old-Core retirement decision

The founder adopted [PR #1311](https://github.com/AsoraKK/Lythaus/pull/1311)
for this retirement. The [source was removed](retirement/edge-removal.md)
on 2 January 2027. The following requirements document that decision and
grant no further access, changes or deletion authority.

1. Finish the fenced correction before changing provider resources. Verify
   all six New-Core bindings on the actual four serving versions, canonical
   routes, administrator continuity and the closed boundary. Preserve the
   enrollment and subject key on `lythaus-admin-api-new-core-test`.
2. Demonstrate that neither normal operation nor failure recovery uses any
   Old-Core resource. Verify a current finite New-Core recovery point covering
   accepted writes against the primary inventory, ledger, grants, pending
   effects, key availability and dependent objects. Record its restore status
   truthfully. If removing the source would lose any required operational
   state or recovery capability, stop. A matching inventory alone cannot
   establish a restore.
3. Require a separately authorized, evidence-only [aggregate inspection](retirement/hold-counts.sql)
   of the isolated source. Verify the organization, database, branch and
   read-only session. Pin the reviewed statement, use a catalog-only search
   path and stop on mismatch. Keep quarantine in place for application roles. No
   ordinary backup, restore, application connection or bulk export. Missing
   visibility, an error or no row means **unknown**. Check privacy holds,
   inconsistent flags, waitlist holds, dependent locations, related requests,
   incident indicators and retention deadlines. Counts cannot decide which
   evidence must survive. Reconcile the incident scope with a named custodian
   and disposition authority even when all hold counts are zero. Incident
   indicators check event labels only. Neither a zero indicator count nor an
   unexpired retention date establishes the disposition of a record.
4. Before releasing any dependency, preserve only required records, metadata,
   audit trails, object versions and necessary key access in restricted
   custody outside the deletion scope. Verify completeness, authenticated
   readability, retention and retrieval. Document custody transfers, deadlines
   and release authority, or an explicit finding that nothing must be kept.
   Stop if any dependency, hold or incident decision remains unresolved.
5. With explicit removal approval retire the former Admin Worker after
   confirming zero callers, routes, previews, schedules, monitoring and
   recovery references. Verify zero attachments and sessions before removing
   each of the five obsolete pools. Reconcile direct clients, replication,
   credentials and outstanding retries. Document the longest enabled
   schedule and retry horizon, observe zero source reads and writes across
   it and resolve delayed and dead-letter work. Retain historical receipts.
   Recheck the six destination bindings and fence after each change.
6. Require one final irreversible decision naming `lythaus/lythaus-core`
   (`hzhe0cbn6rxi`), every branch including `main` (`vqa2g2xc9wsl`), any
   required protection change, provider backup consequences, custody evidence
   and billing. [Database deletion removes access to backups](https://planetscale.com/docs/postgres/backups).
   No ordinary source backup is a substitute for verified custody.
   Re-read identities and settings first. Stop on drift or
   ambiguous results. Verify removal, charges and New-Core health independently.

With this amendment accepted, the post-write native and independent encrypted
restore tests remain mandatory for writer recovery and public release, but
do not by themselves require keeping an isolated, unusable rollback source.
This changes no opening, application acceptance, security, recovery or public
release gate. Never use the source for fallback.

### Read-only retirement evidence

[Run 53328536615](https://github.com/AsoraKK/Lythaus/actions/runs/53328536615)
captured the pre-removal evidence. The source step requires the former
database to exist. A missing source is now expected. Do not dispatch
`retirement-readback.yml` as a production health check.
The destination step used the existing New-Core release checks for the
latest successful finite backup, enrolled administrator, migration ledger,
permissions, effects and current primary inventory. A snapshot taken after
backup completion cannot prove that the checkpoint includes later writes.
Reconcile changes and dependent objects separately. No restore is performed.

The separate source step receives only provider and GitHub API credentials.
It checks the database and branch IDs and pinned isolation rule with three
GETs. It cannot run the [hold query](retirement/hold-counts.sql). Keep
counts and records decisions out of public logs. A successful run supplies
metadata only. No run authorizes removal or a change to quarantine.

## Clean cutover proposal for review

**8 December 2026 · NO-GO.** The proposed read-only assessment covers one clean traffic switch from `lythaus-core/main` (`hzhe0cbn6rxi/vqa2g2xc9wsl`) to `lythaus-new-core/main` (`87dbkhprjh30/xwkb9quljkzd/postgres`). Both restores use real new-core state. Old-core records, pending work and credentials stay on old-core with its legal hold and dependent objects. The executable proposal rejects the withdrawn import template. Protected main's existing release decision continues to govern. [Protected verifier](https://github.com/AsoraKK/Lythaus/blob/b45aba74405bf76276c7ec32fce0054ecfa6e287/scripts/ci/verify-production-recovery-readiness.mjs) · [Six-binding cutover plan](https://github.com/AsoraKK/Lythaus/blob/c005e0fafe1efd1c0ca28c68bd98062f194d3f95/docs/runbooks/new-core-clean-production-cutover.md)

### Evidence for a destination-only decision

| Decision | Evidence the independent reviewer would need |
| --- | --- |
| Define the recovery point | Before rehearsal, agree a UTC cutoff, maximum data loss (RPO) in seconds and maximum time to validated service readability (RTO) in seconds. For the new-core native backup and the consistent encrypted logical export, record each actual recovery point and its provider or transaction marker. If the markers differ, reconcile every intervening committed change against a reviewed transaction or application record, or demonstrate that a verified write fence held across both points. An unexplained interval fails the comparison. |
| Restore both copies | Obtain separate operation, time and spend approval before handling real data or creating a hosted target. Restore a fresh protected native backup by exact ID. Independently retrieve, decrypt and restore the manifest-pinned new-core package from private EU R2 bucket `lythaus-cutover-recovery-eu`. Use separate disposable targets with no serving bindings, credentials for external delivery, active queues, Jobs or email. Bind the receipts to the exact new-core primary, target IDs, package and manifest hashes, object versions, and protected producer's commit, run, attempt and artifact digests. Keep dumps, keys and row contents private. |
| Prove each restored state | At its recorded point, compare relation counts and integrity checks, foreign keys, sequences, migration and grant fingerprints, pending work, and the provisioned service state. Verify one existing active administrator, one total membership, the locked credentialless audit principal, one consumed latch and one completion event. Retrieve required object versions and exercise approved protected-field reads with recoverable application keys wherever the destination contains such fields. Record measured coverage for empty tables separately. Preserve holds on destination material and demonstrate shared storage isolation for the retained source hold. If the four-pool export design is enabled, cover private bytes and object versions under `new-core/retained-exports-v1/` in `lythaus-private-exports-dev`, each manifest ID and digest, the corresponding reserved and completed `privacy.request_events`, outstanding erasures and holds. Verify lifecycle and recovery of these dependencies independently of the encrypted database archive. Reject any unexplained difference or external dispatch. |
| Measure freshness and recovery | Require each backup's recovery point and each successful restore check to be within the preceding 24 hours at decision time. Require a valid, protected native backup and retrievable locked R2 object through the approved window. For each path, measure the gap in seconds from its proven recovery point through the agreed cutoff. Credit an idle interval only when a fence or complete transaction record proves no missing commits. Measure recovery time from starting retrieval or provider restore to the successful integrity and readability checks. Record both measured pairs against the pre-agreed numeric limits. A missing time, stale evidence, negative interval or exceeded limit yields NO-GO. |

Choose a recovery point that includes the required schema and grants. On the disposable target, demonstrate how the operator restores private connectivity and how the restored application reads with its intended restricted role over verified TLS. Record the resulting role, target and verification outcome. Keep credentials out of both the archive manifest and the evidence packet.

For retained source objects, reconcile the hold inventory with applicable bucket lifecycle and lock rules, including dependent versions. Pausing application writers leaves provider expiry timers running. Require evidence that the held versions remain recoverable through the approved retention period before resuming destructive consumers.

PlanetScale native backups and same-account R2 offer two recovery paths. A Cloudflare account lockout or outage can prevent R2 retrieval even with the decryption keys. Independent recovery remains unverified. Any future exception must be reviewed specifically for this residual risk. A separate implementation review must preserve every other public release gate, source hold and writer fence.

### Approval, expiry and recovery after the switch

1. The protected release workflow would bind the clean operation to one reviewed release SHA, transition digest, exact source and destination IDs, recovery packet digest, canonical workflow and run ID, attempt 1, and a UTC window of at most 24 hours. An independent reviewer verifies both destination restore receipts, differences between their recovery points and the measured objectives before owner action. Kyle then accepts the lockout/outage risk for that packet and separately approves that exact traffic change and window. Keep the protected environment review and use only the future run's generated approval text.
2. The approved window includes its start and excludes its end. Recheck the pins, receipts, provider scope, gate results and approvals before each mutation. Expiry, live drift, a failed or cancelled attempt, a mismatched or reused receipt, or a changed SHA, run or window closes that decision. Recovery evidence tied to a different operation cannot authorize this one. Any later attempt needs a newly reviewed packet and fresh approvals. While fenced, a pre-write abort can restore the six source bindings together. After an acknowledged or uncertain destination write or external effect, hold writes and recover forward.
3. After the switch, validate fresh native and encrypted R2 restores of new-core against a recorded post-switch cutoff that includes acknowledged writes. Verify those writes, held objects, application readability and deduplicated pending work within the accepted RPO/RTO. Separate production Admin sign-in and live application acceptance from that recovery proof. Decide retirement separately after observing zero old-core application reads and writes throughout the longest enabled schedule and retries, reconciling direct clients and hold custody, and obtaining owner approval.

### Rehearsal resources and decision

On 8 December at 19:39:37 UTC an authenticated reader queried only aggregates on the new-core primary. The database was `postgres`, its cluster identity contained `xwkb9quljkzd`, and the four tables had no row-level security. There were 22 migrations, one total membership, one active administrator, one consumed latch, and one completion audit. A distinct signed production request still needs to prove the intended person maps to that membership.

A second reader aggregate at 20:05:02.603536 UTC found zero active destination holds, export manifests, privacy requests/events/subject locations, media objects/variants/upload sessions, outbox or mail-outbox records, and non-null encrypted values across the 13 inventoried columns. Row-level security was disabled on all 17 queried tables. Recount at the actual recovery point. The receipt must distinguish a verified empty inventory from a successful decryption of a real field. Even with empty fields, privately recover and verify the application key versions, particularly the Admin subject key. These database counts cannot establish the contents of separate buckets or the disposition of held source objects.

The authenticated PlanetScale metadata read found one branch, `main`, with deletion protection disabled. The automatic native backup `whhw6kcl8kfb` completed at 19:46:00.506 UTC on 8 December. Its provider record matched branch `xwkb9quljkzd`. The backup was unprotected, had no restored branches and expires on 10 December at 19:43:06.139 UTC. Its size was 9,265,457 bytes compressed and 51,419,725 bytes uncompressed on a 26-GiB volume. The 24-hour recovery gate reaches its age limit on 9 December at 19:46:00.506 UTC. Re-list backups at admission, then read the selected ID individually. Before asking for a protected rehearsal run, pin the newest suitable snapshot, its actual data recovery point, and the approved protection change and retention cost. Both database branch and selected-backup deletion protection must be verified. [New-core backups](https://app.planetscale.com/lythaus/lythaus-new-core/main/backups)

1. The recovery operator proposes two distinct nonserving Frankfurt AWS PS-5 ARM single-node targets. For the next proposed rehearsal use `clean-native-20261209-a` for the exact native snapshot and `clean-r2-20261209-a` for a fresh logical restore. Check name availability and reconcile any existing name by ID before creation. Pin the real branch IDs once assigned. Prove zero Worker bindings, external sign-in or deliveries, cron, queues, email and cleanup. Restore scoped role and key configuration privately. Omit live application passwords from the archive.
2. Use a repeatable-read, read-only export on new-core under the approved recovery identity. Record the actual snapshot marker, schema and grant digests, data/relationship inventories and required versioned object and key references. Keep the existing administrator, the closed bootstrap, and any held objects private. Encrypt before upload to existing private EU Standard bucket `lythaus-cutover-recovery-eu` in account `e5b7ae46e04698f507b7e4b3d4ef1af0`. Use an exact unique object key under `held/` for held or unclassified material, or `routine/` for classified unheld material. Recovery depends on the private decryption identity and versioned application keys. The operator verifies custody separately from scoped upload and download access. On 8 December a refresh of the existing EU dashboard required Cloudflare sign-in. The earlier private-bucket and synthetic transfer receipts establish neither current archive access nor a real-data restore. [R2 custody and retention](https://github.com/AsoraKK/Lythaus/blob/c005e0fafe1efd1c0ca28c68bd98062f194d3f95/docs/runbooks/new-core-r2-recovery-rehearsal.md#destination-and-access)
3. Verify the R2 object version, ciphertext before and after download, authenticated decryption, dump, manifest, independent restored inventories and scoped application reads. Verify both native and logical restores against their selected new-core recovery points, measure time through validated readability and record actual loss through the common cutoff. Report missing measurements as unknown. If a hold overlaps the operation, preserve it with its dependencies. Keep source writes, storage and recovery access intact. On an ambiguous create or upload, re-read the exact resource before any retry. On failure keep disposable targets fenced, reconcile evidence and obtain exact-ID cleanup authority.
4. Capture the two receipts under a reviewed protected rehearsal producer. Bind the packet to its canonical run, exact commit, first attempt, downloaded artifact and evidence digests. The existing protected native runner admits only old-core and the 0021 role/schema contract. The named new-core producer has no protected-main workflow yet. The production branch has no approved new-core packet or fresh native or real-data R2 restore receipt. A synthetic exercise and an earlier authenticated 365-byte R2 transfer establish neither RTO nor RPO for the destination. [Protected native contract](https://github.com/AsoraKK/Lythaus/blob/b45aba74405bf76276c7ec32fce0054ecfa6e287/scripts/ci/planetscale-native-restore-contract.mjs) · [Disposable restore](https://github.com/AsoraKK/Lythaus/actions/runs/48112638009/job/147642255580)
5. At decision time the trusted reader pins the workflow number from the reviewed v2 packet, release SHA, run ID, transition digest, window and both restore receipts. The primary and backup ID metadata are re-read from new-core. The rehearsal artifact includes the intended ordinal, transition digest and window. GitHub must show that the subsequent release adds only the one-use packet and its native evidence files. A changed application or release workflow requires another rehearsal. A verified write fence requires matching inventories. An alternative requires a complete transaction record with zero missing commits. An independent reviewer signs the validated artifact before two separate owner decisions in the UTC window. The release summary generates the exact statements. An altered SHA, operation, attempt, ordinal, window or archive invalidates that decision. The proposed assessment reports the residual Cloudflare outage and lockout risk as independently unverified. It has no deployment output. Integration at the actual public-release, freeze and activation gates requires separate review and a separate owner decision.

**Resource estimate.** On 8 December the authenticated Frankfurt catalog returned USD 5/month per single-node PS-5 ARM, 10 GiB included, and USD 0.149/GiB-month for gp3 disk above 10 GiB. Two 26-GiB targets for two hours each cost an estimated USD 0.04046 for compute and disk at 730 hours/month, or USD 0.043953 over a conservative 672-hour month. Native protection and WAL retention, transfer, R2 operations and storage, runner use, tax, overruns and prior cumulative liabilities remain unpriced. The existing USD 10 cumulative exercise guard stays in place. It cannot authorize this operation. Any held material requires a durable retention decision and separate funding beyond the short target TTL. [PlanetScale Postgres pricing](https://planetscale.com/docs/postgres/pricing) · [R2 pricing](https://developers.cloudflare.com/r2/pricing/)

**Read-only producer preparation.** The draft `new-core-recovery-plan.yml` invokes the same destination-only metadata planner as the local operator. It requires the current protected SHA, an exact backup ID, a proposed UTC start, an owner dispatch and production environment review. It can return inventory, reservation names, rates, public token policy and blockers. A completed inventory never produces a recovery receipt or admission. The protected metadata reader's capability is unverified until that workflow lands through normal review. If a metadata read is denied, the existing signed-in PlanetScale owner's GET-only CLI can produce the same sanitized inventory. Avoid modifying a token to obtain this report.

On 8 December the signed-in owner path returned four unprotected live backups for new-core. The restore token `rcthyk45r5cd` had zero access entries and expires 1 January 2027 at 08:52:20.131 UTC. A protected job had already verified its private delivery. No token value is part of the plan. Select the narrow, privately delivered execution credential and independently verify its effective access to these exact resources before any restore. [Private delivery receipt](https://github.com/AsoraKK/Lythaus/actions/runs/46846451020/job/143339890702)

For the 9 December planning example 06:00–08:00 UTC, the cleanup decision falls at 07:45 UTC. Those two hours are a proposed reservation, not measured RTO or an approved release window. RPO and RTO are both unmeasured. Re-read the current backup and candidate names at admission. The optional budget file accepts upper bounds and evidence digests bound to the exact SHA, snapshot, regional rates, targets, retention inventory and window. Review each underlying cost source before agreeing a ceiling. Do not enable protection now without a bounded retention end, authority to act on it and a qualified restore path. A fresh snapshot will be required if its recovery point becomes stale.

```powershell
node scripts/ci/one-cutover-recovery-plan.mjs --operator-cli <existing-pscale-executable> --control-sha <exact-reviewed-sha> --backup-id whhw6kcl8kfb --window-start 2026-12-09T06:00:00.000Z
```

The current approval covers draft preparation only. A future protected rehearsal needs a single resource, time, custody and spend decision after its operator path is qualified. A successful same-account R2 restore still depends on Cloudflare account and service availability. Public activation requires the separately reviewed release gate and explicit cutover approval. Production Admin acceptance, six bindings off old-core and old-core retirement each need their own evidence. [Withdrawn import proposal for historical reference](https://github.com/AsoraKK/Lythaus/blob/c0fdcbd4ff9121e622129fd718e41f4c3e0a0530/docs/runbooks/one-cutover-recovery-policy.md#historical-import-proposal)
