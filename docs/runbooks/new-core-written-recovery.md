# Populated New-Core recovery observations

This is an audit procedure. The [recovery policy](one-cutover-recovery-policy.md),
[owner scope](owner-only-native-recovery-proposal.md) and
[release hold](new-core-release-guard.md#owner-mail-acceptance-after-the-completed-correction)
still apply. These tools cannot protect a backup, create a child, change
permissions, approve a rehearsal, unlock an account, send mail or open traffic.
Run no provider operation without separate, exact owner authorization.

## Before the reservation

1. Use the exact reviewed, protected main commit in a clean checkout. Install
   the locked dependencies with lifecycle scripts disabled. Use Node 22.23.4,
   Python 3, signed-in GitHub CLI and PlanetScale CLI user sessions. Remove
   service-token overrides. Use an absolute private directory outside the
   checkout (mode 0700, files 0600). Disable tracing and shell recording.
   Never place SQL credentials in arguments, files, evidence, or chat.
2. Verify the expiry and zero grants of the dedicated reader. If needed, the
   signed-in organisation owner can extend the existing service token in place.
   A 30-day example is `pscale service-token update rcthyk45r5cd --org lythaus --ttl 2592000`.
   Recheck expiry and permissions. A replacement ID needs a separate review
   of the pinned policy and protected credential. Never grant general access.
3. Choose one successful, unused 26 GiB New-Core backup. The two-hour window
   must end within eight hours of backup start and before expiry. Confirm
   protected main, all writer and delivery fences, no other branches and no
   existing holds or other protected backups needing reconciliation. Keep
   the enrolled administrator locked. Preserve all pending work.
4. The plan workflow's optional `native_only` input inventories a single
   target. The default still inventories both targets. For the operator
   packet, use the signed-in CLI from this checkout. First run the following
   without the budget option to obtain the scope hash. Then supply evidence
   for all costs and run again. Neither result authorizes spending.

```sh
umask 077
node scripts/ci/one-cutover-recovery-plan.mjs --native-only --operator-cli pscale \
  --control-sha "$CONTROL" --backup-id "$BACKUP" --window-start "$BEGIN" \
  --budget-file "$BUDGET"
```

Use a canonical UTC start with milliseconds. The budget must bind the scope
hash, USD 10 cumulative ceiling, quote and validity times, retention decision
hash and deadline, with a supported upper bound and basis hash for every line
in `budgetEnvelope`. Include prior exposure, WAL, transfer, requests, runners,
taxes and delayed cleanup. Document even zero charges. No upper bound means stop.

Prepare a private JSON packet containing the returned `plan` object, the
complete `budget` object, the named `cleanupOperator` handle and a
`custodySha256` of the independent custody and recovery instructions. Those
instructions must bind exact roles, time limits, RPO and RTO objectives,
isolation, fences, handling of sensitive data, failure cleanup and proof of
retirement. Check the recorded baseline and full grants listing before any
protection or expense. Keep the exact file bytes and review the packet hash.

```sh
REVIEW=scripts/recovery/written-recovery-review.mjs
node "$REVIEW" preflight "$PACKET"
```

## Only during an approved exercise

- Record the approved scope and cleanup operator independently. The owner
  dispatches `new-core-native-recovery.yml` from the reviewed commit on main
  with the exact backup, start and packet SHA-256. The production approval
  comment is `Approve native RUN_ID PACKET_SHA256` with both placeholders
  replaced. Use the first attempt only. Protect only the agreed backup and
  limit temporary service-token rights to `read_branch` and `read_backups`
  on this database under the approved procedure. Coordinate the ten-minute
  observer timeout with the operator.
- Wait for both `native-before` and `native-checkpoint` before creating
  anything. Use a fresh absolute path for `CHILD_FILE`. The first command
  below writes the adjacent `.ready` file and rechecks protected inventory,
  prices and permission scope. Hold its digest independently. Stop if the
  run, baseline, costs, inventory, grants or timings differ. Never create
  early. Only the authorised operator can restore the approved nonserving
  child between start and minute 15. Preserve the creation receipt and
  reconcile its ID against the observed lineage. Never retry an uncertain
  create.

```sh
node "$REVIEW" ready "$RUN" "$PACKET" "$CHILD_FILE"
```

- After `native-lineage`, verify no serving routes, application credentials,
  consumers or schedules. The designated child reader is
  `lythaus-recovery-reader-RUN_ID`, with only `pg_read_all_data`, at most
  30 minutes lifetime and at least two minutes remaining during verification.
  Supply the short-lived TLS connection through an already open private pipe
  on descriptor 3. Record the resulting digest in separate custody. Complete
  the read and independent checks by minute 60. The observation compares
  hashes, migrations, schema, permissions, counters and pending effects.
  Row contents and credentials stay out of the artifacts.

```sh
node "$REVIEW" capture "$RUN" "$PACKET" "$CHILD_FILE" "$READY_SHA256" "$ROLE_ID" <&3
```

- Retire the reader and verify removal while the child still exists.
  Preserve the proof separately. Stop new work by minute 105. Follow the
  agreed cleanup even on error or timeout. Remove only the identified child.
  Reconcile retention, preserve any hold, and restore the agreed expiry.
  Keep the two metadata grants until the observer has recorded
  `native-cleanup`, then revoke immediately. After the run succeeds and
  `native-after` exists, verify zero grants and the sole protected primary
  before minute 120. If any check fails, keep ingress closed and escalate
  cleanup immediately. A later clean inventory cannot prove timely cleanup.

```sh
node "$REVIEW" verify "$RUN" "$PACKET" "$CHILD_FILE" "$CHILD_SHA256"
```

The checker reads GitHub's authenticated run, approval and exact artifact
archives. It checks the two earlier receipts against capture and all five
against the completed run. The local digest chain still needs independent
custody verification. Review actual loss, elapsed recovery time, protected
field readability, object dependencies, administrator continuity, credential
retirement and unchanged fences separately. Preserve the approved evidence
before artifacts expire. A successful comparison has no release authority.
Only reviewed fresh evidence can support a new pin and separate owner mail
decision. Keep the original evidence immutable and invited access closed.
