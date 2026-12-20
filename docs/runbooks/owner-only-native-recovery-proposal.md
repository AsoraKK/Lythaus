# Recovery review for owner-only testing

**Proposed for founder review on 20 December 2026. No execution authority.**
The current [recovery rules](one-cutover-recovery-policy.md) and
[release guard](new-core-release-guard.md) continue to apply. This proposal
changes no workflow, permission, branch, traffic, billing or evidence status.

## Decision requested

Permit a single, expiring owner test after a verified native New-Core restore.
Use independent automated checks, separate AI technical review and an accountable
founder decision for that test. Defer the independent restore and its second
human review together. The founder can operate the exercise and accept the
residual risk. Record that overlap. The founder cannot supply a second identity.

| Scope | Evidence required | Outcome |
| --- | --- | --- |
| Offline preparation and undeployed versions | Existing source, credential and fence controls | No serving authority |
| Native rehearsal | Exact protected review, supported costs, target isolation, readback, verification and cleanup below | Evidence only |
| Owner-only test | Native rehearsal passed, separate technical assessment, founder approval, fresh owner exception and all other applicable release gates passed | Temporary restricted test only |
| Public release | Both real restores, separate human review of the combined evidence, all production controls and explicit public authorization | Blocked by this proposal |

The independent destination remains unresolved. Retain
`DEFERRED_BY_OWNER_EXCEPTION` only during a valid test and keep public release
blocked. Never emit `VERIFIED` for a deferred exercise. A policy approval,
successful CI, metadata lookup or simulation cannot stand in for a restore.

## Native exercise

1. Pin the protected control commit and exact New-Core primary
   `lythaus/lythaus-new-core/main` (`87dbkhprjh30/xwkb9quljkzd`, `postgres`).
   Capture enforced ingress, SQL writer, queue, schedule, Workflow and delivery
   fences, plus a trusted recovery marker and approved maximum RPO and RTO in
   seconds. Reject unexplained intervening commits or external effects.
2. Use a fresh native-only reservation. The existing two-target inventory is
   insufficient. Before protection or spending, bound prior liabilities,
   compute, disk, retained backup and WAL, transfer, requests, runners, taxes
   and delayed cleanup. Include explicit evidence for any zero line. Limit
   cumulative exposure to USD 10 including previous exercises. Stop without a
   defensible upper bound, named cleanup operator and retention decision time.
3. Bind the exact backup, protection action, child name, window, costs and
   cleanup to the founder's protected operation review. Verify deletion
   protection on both source branch and checkpoint before restore. Require a
   successful backup, start no more than 24 hours before window end, expiry
   strictly after it, and a fresh provider match. Refresh the plan after
   protection. Reject unexpected drift. Keep temporary grants time-limited,
   separated by function and checked before and after use.
4. Allow one nonserving Frankfurt PS-5 child, 26 GiB, no replicas, created
   within the first 15 minutes from that exact backup. Bind the returned child
   ID. Reconcile uncertain responses before any further action. No parent
   writes, serving routes, outbound credentials, email, consumers or schedules.
   Stop new work by minute 105. Confirm removal of the exact temporary child
   and temporary access by minute 120 even on failure. Reconcile protection
   and retention separately. Preserve holds and original evidence.
5. Verify the real child over authenticated TLS. Compare the recovery marker,
   migration checksums, schema, roles, effective grants and denials, protected
   field readability, integrity, object dependencies and pending effects.
   Confirm one existing enrolled administrator, closed enrollment and subject
   continuity. Measure actual loss against the agreed cutoff and elapsed
   time from recovery start to verified readability. Stop on any missing or
   exceeded objective. Keep native review and cleanup deadlines intact.

## Evidence and review

- **Verifier.** Use a separate read-only job from reviewed protected source,
  with no creation, signing or deployment authority. Independently fetch the
  provider lineage and child facts while the child exists. Recompute checks
  and the digest of downloaded artifact bytes. Compare with the producer
  record, then check child absence, revoked access and restored fence state
  after cleanup. Never rely solely on the producer's success flag.
- **Integrity.** Use the existing canonical record hashing and SHA-256
  artifact checks. Bind the source tree, exact release and control commits,
  immutable run and artifact IDs, first attempts, backup and child IDs,
  recovery markers, UTC timestamps and result digests. Bind the verifier
  result and technical review to that same evidence digest. Verify the
  founder's unedited GitHub review against the protected run and authenticated
  account ID. A checksum alone cannot establish identity. Keep raw evidence
  restricted. Publish only sanitized findings and non-sensitive references.
- **Technical review.** The founder opens a separate ChatGPT session with the
  approved sanitized implementation diff, controls, evidence hashes and
  verifier findings. Ask it to challenge origin, independence, privilege,
  leakage, timing, coverage, failures and cleanup. Record the reviewer as AI,
  the model if known, time, reviewed digest, findings and their disposition.
  Resolve failures and review the revised evidence again. Do not give the
  reviewer credentials, database contents, account details or release access.
  It cannot provide human approval or occupy the combined reviewer field.
- **Founder.** Review the native attestation and unresolved independent
  recovery risk. Require the existing exact native evidence review and a
  fresh restricted release authorization. Bind the latter to the final
  protected release SHA, distinct first-attempt release and migration run
  IDs, evidence digest, approval reference, owner identity and UTC bounds
  of at most 24 hours. Never dispatch an obsolete migration to obtain an ID.
  If a necessary operation has no safe reviewed path, keep the test blocked.

## Enforcement and expiry

Use the existing [owner exception](../../scripts/ci/owner-recovery-exception.mjs)
only for `independent_recovery_destination`. Keep the
[combined reviewer check](../../scripts/ci/one-cutover-recovery-policy.mjs)
unchanged. A separate reviewed implementation must prove that requests
outside the enrolled owner boundary are denied on every route, service and
preview, including direct API access. Require scoped test identities,
controlled deliveries and isolated test events. Leave ordinary consumers and
public writers fenced. Retain credential, capacity and release checks.

Require negative tests for stale or changed evidence, swapped targets, AI
recorded as human, edited approvals, reused attempts, failed cleanup, missing
native review and public activation under an exception. Before enabling
writes, prove automatic expiry and emergency refencing. On expiry, evidence
drift, unauthorized access or a failed check, stop test writes and deliveries,
reconcile accepted effects and retain evidence. Recover within New-Core only.

## Approval boundary

Founder approval of this exact proposal permits preparing its implementation
for protected review. It grants no spending, operation, exception or deployment
by itself. Any change to this proposal requires review of the revised text.
The public route still requires the independent encrypted restore, separate
custody, a distinct human reviewer, full live acceptance and a new release
decision.

## Restricted release amendment

**Approved for preparation and code review only on 20 December 2026.**
The existing activation lock, production rollout and public recovery rules
remain unchanged. This section supersedes the migration-run requirement above
only in the proposed restricted review when no migration is needed.

1. Preserve [native run 50636675247](https://github.com/AsoraKK/Lythaus/actions/runs/50636675247)
   and its original protected backup identity, restored child, timing and
   marker comparisons. Preserve the subsequent cleanup record separately.
   Removing protection left a century-long expiry. The owner authorized
   replacing the temporary backup and deleting it after verification.
   **The replacement was never restored.** Keep the failed retention finding
   with its resolution. A digest of the detached record binds the review to
   these exact facts. Keep the records and artifacts in restricted custody.
2. The [review code](../../scripts/ci/new-core-owner-review.mjs) requires
   separate AI findings and disposition, an authenticated founder review
   of the full plan digest, distinct first-attempt run IDs, the protected
   source and a successful reviewed PlanetScale account audit on that SHA.
   Use the existing account audit only when a direct read-only check confirms
   all 22 migration checksums. On drift stop and seek destination-specific
   review. Never dispatch the retired migration or use a release rerun.
3. Read the finite successor from the provider before and after verification.
   The window must close before its expiry, within eight hours of its start,
   within 24 hours of verified native recovery and within 24 hours of approval.
   Never extend retention or substitute another checkpoint automatically.
   Reconcile every intervening change. Compare the full primary inventory,
   access and schema digests, write counters, server start and statistics
   reset marker. Verify closed Admin enrollment and the existing identity.
   Compare live deployment and Access pins, firewall rule, delivery pauses,
   zero schedules and the account change history since the checkpoint.
   Only the four observed undeployed uploads may appear as changes. Treat
   missing, delayed or unexplained evidence as a hold. A snapshot alone
   cannot prove that no transient write was accepted.
4. The four [staged predecessors](https://github.com/AsoraKK/Lythaus/actions/runs/50651111480)
   cover six bindings on five New-Core pools. Preserve the enrolled Admin
   parent on its exact physical Worker and the dedicated coordinator identity.
   Keep every deployed source path fenced. Require fresh immutable candidates
   built with the reviewed restrictions before activation. A verified
   predecessor or secret name cannot certify a replacement credential.
5. The [request boundary](../../scripts/owner-check/restricted-entry.mjs)
   uses the existing signed human Access verifier on the Admin origin. Pass
   only trusted release configuration. Require the single audience, owner pin,
   fresh signed subject, version tag and window. Keep all in-handler identity,
   authorization, moderation and privacy checks. Deny direct public and
   service-token requests. Refuse new requests automatically at expiry and
   suppress late responses. Keep schedules and Workflows stopped and retry
   unexpected queue deliveries without acknowledging them.

The draft runs in tests only. It changes no serving entry point, route, secret
or workflow. The four staged predecessors lack this boundary. Before a later
activation review, verify restricted routing through the existing Access
application, deny all alternate entry points, enforce controlled recipients
and test events, and prevent in-flight writes and deliveries across expiry.
Discarding a late HTTP response cannot undo committed work. Require real
key compatibility and superseded credential denial, owner-only acceptance,
and the exact expiring founder authorization. Keep independent recovery
outstanding and the public release blocked. Fail to maintenance with New-Core
only.
