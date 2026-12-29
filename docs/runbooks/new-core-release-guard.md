# New-Core release guard

## Continuous administrator access

Use [the control panel](https://admin.lythaus.co/) with the existing human Cloudflare Access session.
Every approved Admin GET checks the signed canonical audience, session expiry, original subject key,
active administrator membership, revocation and principal state on New-Core. The handler enforces its
own role checks. An administrator does not acquire the application owner role. Session expiry requires
a new sign-in. A closed testing policy does not. Neither the browser nor an RPC caller can supply a role.

Normal reads use database read-only transactions. The only writable statements in this path are the
rate counter and existing append-only read audits. The internal reporting service revalidates the
administrator and reads only its existing projections. Protected POST operations still require the
separate testing and mutation controls. Public access, ordinary deliveries, enrollment and background
work remain closed. Remove the human Access grant or revoke membership to suspend access.

For the reviewed Admin transition, use the existing forward workflow on exact protected main with
`admin_release=true`, `stage_only=false` and `inventory_only=false`. Dispatch historical branch
reconciliation on the same commit and require it and all four other release checks to pass. The founder
reviews production once with `Deploy Admin RUN_ID FULL_SHA`. This authorizes publication of the
restricted report reader, enrolled Admin Worker and canonical control panel only. No scheduled backup
is substituted into a testing approval. Check the health of existing finite native backup coverage,
written primary, privileges and enrolled administrator before publication. No restore is claimed.
The application recovery exception, its 24-hour rehearsal requirement and public gates remain unchanged.

Verify exact inherited secrets by binding scope and source version, immutable modules, all six bindings,
disabled alternate URLs, canonical routes and anonymous denial before and after publication. Stop on
drift or a partial release, retain the application fence and reconcile actual IDs before proceeding.
Recover with a reviewed New-Core correction. Update reviewed deployment receipts for future releases.
An owner-test opening must still match the full deployed Worker and browser set and its own approvals.
Treat a human panel visit as acceptance only after the protected deployment has passed.

## Corrective staging

The restricted crossover is complete. [Placement](https://github.com/AsoraKK/Lythaus/actions/runs/50800971310)
and [opening](https://github.com/AsoraKK/Lythaus/actions/runs/50804611346) are historical evidence.
The 21 December 2026 owner interval closed at 14:20 UTC. Public activation remains blocked.

1. Use an exact reviewed main commit with successful main CI. Compare
   `infrastructure/cloudflare/new-core-forward-parent.json` with the four
   current immutable deployments and the expired authority object. After
   each authorized change, review the new receipt before advancing these
   pins. Never substitute the latest upload for an active version.
2. Dispatch `new-core-forward-stage.yml` with the full commit and
   `stage_only=true`. The founder reviews production on attempt one with
   `Stage code only RUN_ID FULL_SHA`. The job checks the primary, migrations,
   credentials' effective permissions, administrator and pending effects
   in read-only sessions. It fingerprints the current inventory without
   requiring accounts, sessions or application data to be empty.
3. The four builds inherit the exact deployed secret bindings on their own
   Workers. Only the restricted owner proof is regenerated for the new
   commit after checking the same owner, audience and both mailbox identities.
   Reject any change to the deployed settings or database assignments.
   A partial upload stays undeployed. Reconcile recorded version IDs and
   review any discrepancy before another attempt.
4. Staging has no deployment, policy write, mail or route operation. Keep
   ingress restricted. A corrective placement still requires a separately
   reviewed release with a current recovery point covering accepted writes,
   a fresh matching database inventory, an explicit founder decision and
   version-specific readback. Do not replay the one-time placement or opening
   workflows against a populated database. A failure leaves the fence in place.
   Rebuild compatible prior code against current bindings and keys if needed.

### Retirement

Use the physical Worker IDs in the reviewed parent and the registry.
Preserve the enrolled Admin Worker even though its provider name ends in
`new-core-test`. Reject snapshots that would route Admin to its predecessor.
Before retiring the predecessor, recheck all service callers, routes, domains,
previews, schedules, queues, Workflows and external probes. Preserve sanitized
deployment and module receipts. Require explicit removal approval and re-read
the canonical routes and all six immutable bindings immediately afterwards.
Retire each obsolete connector only after its last required reference and
session is gone. Treat the separate ten-slot New-Core pool independently.

Apply the [post-switch recovery and retirement requirements](one-cutover-recovery-policy.md)
to acknowledged writes and pending work. A table fingerprint alone cannot
establish a restore. Retain required incident material in verified custody.
Do not retry historical mail, replay stale events or infer clearance from
empty queues. Review any new owner window separately. Public prerequisites
remain unchanged.

## Historical initial staging

Initial provisioning used `new-core-private-stage.yml` on an empty destination.
Do not run it against a populated primary. The job is limited to undeployed
versions. Its approval cannot enable an application window. It compares effective
permissions across all five logins with their roles and checks the reviewed
operations. Additional dynamic SQL and feature paths still need qualification.
Use `node scripts/ci/new-core-candidate-build.mjs --check` for local compilation,
fixture credentials and a binding round trip. Each upload requires provider
readback of the actual module, settings and six Hyperdrive assignments.

For an offline integration run, use a clean dependency install and run
`node --experimental-strip-types scripts/ci/new-core-candidate-build.mjs` once.
With `PG_STAGE2_BIN` set to local PostgreSQL 17 binaries and
`LYTHAUS_LOCAL_OWNER_TEST=1`, run
`node --experimental-strip-types --test scripts/tests/new-core-admin-ledger-sql.test.mjs`.
The fixture uses ephemeral identities, a loopback database and local Workerd.
It intercepts Access signing-key lookup, password screening, Turnstile and
outbound email. It exercises Public, Admin, Jobs and the dedicated coordinator,
including registration, replay rejection, refresh, password reset, old-session
and old-password denial, logout, retention settings, comment replay denial
and emergency closure. A separate synthetic published post tests interactions.
New submissions stay withheld under the existing authorship rules.
This does not verify a detector, real mail, external credentials or live SQL.

The local run found and corrected a retention row lock that required direct
update access. Lock the active account and keep the existing security-definer
function as the sole retention writer. Admin reports use a second check of
the same signed human assertion, audience and epoch in the Runtime service.
Only activity fields and aggregate verification and delivery metrics cross
that boundary. No credential rows, session data or new grants are required.
The administrator continues to be denied owner-role-only operations.

The restricted coordinator uses a read-only PostgreSQL transaction even for
an expired run summary. It receives no mailbox addresses. Public and Admin
receive no readiness token. The staging job compares a fresh primary marker
with the projection of the accepted native receipt. It reports changes to data,
sequences, grants, checksums, schema, writes, boot or statistics reset. The
projection excludes snapshot time and WAL position. A match alone cannot
establish uninterrupted writer exclusion. Reconcile any differences before
admission and leave activation locked.

### Fenced placement

At 22:34 UTC on 20 December the New-Core primary confirmed zero of three
selected Admin decision reads and zero of twelve Runtime ledger reads.
The migration digest matched all 22 files. All five logins inherited their
expected roles. A single locked administrator and no application sessions,
ordinary outbox rows or mail rows were observed. The two other visible
clients were local, privileged and idle. This sample cannot prove ongoing
writer exclusion.

The protected Admin actions workflow selects the combined packet only by
its exact digest
`d214cee42248a3323775c402d451b1f53a277f647a971cf5f9fd5c69a76dcb90`.
Require separate production review. The only Admin reads added on
`moderation.decisions` are outcome, policy_version and decided_by. Runtime
receives SELECT on the twelve columns used by the subject-filtered
`/api/reputation/me/ledger` query on `trust.reputation_events`. This is
column access across rows. The authenticated handler must continue to bind
the subject from the validated session. No role gains a mutation privilege.
Check the denials and exact preceding grants before either change and verify
both effective permission sets afterward.
Stop on partial rights or additional privileges. The handler uses the default
audit timestamp and refuses an out-of-order review cycle.

Use the approved first-attempt run as `decisionReadRunId` and include
`decisionReadPacket` in the release plan. Stage after that run. Bind the
observed full `currentAcl` to the plan. In the same read-only snapshot,
independently reproduce the original permission digest by reversing only the
fifteen reviewed column reads in memory, checking the exact grantor, recipient,
grant options and effective rights. Both digests must match. Every other
recovery comparison stays exact. A restore of an earlier checkpoint would
need a separate reviewed replay of the permission change before use.

Use the canonical production release mode `owner_testing_fenced` only for the
four reviewed versions. Keep all other modes on the existing release guard.
The record must bind `action` to `FENCED_PLACEMENT_ONLY`, the five exact
security and CI run IDs in dispatch order as strings in `checks`, and the
actual modules, settings, version IDs, intervals and external evidence.
Require exclusive control of database clients and deployments for the window.
Set `exclusiveChangeWindow` true only after confirming that control and the
direct-client inventory. Require `openIngress`, `enableBackground` and
`authorizeWrites` false. Do not fill gaps in proof with operator assertions.

Prepare the inline payload with
`node --experimental-strip-types scripts/ci/new-core-owner-dispatch.mjs --prepare RECEIPT_DIRECTORY REVIEW.json`.
The input contains the plan without a release run ID and the independent
review files as JSON. Only the pinned digest projection from the accepted
restore is carried forward. Supply the compact output unchanged to
`release_resume_context_json`. After dispatch, use `--comment PAYLOAD.json RUN_ID`
on the same command to bind the production approval to this plan and run.
No protected dispatch is valid with open findings, stale recovery evidence,
unverified credentials or an unqualified capacity envelope.

The job rebuilds the exact modules and rechecks the primary before every
deployment. It places Jobs, coordinator, Public API and the enrolled Admin,
in that order, with queues and schedules disabled and no admission object.
Treat an ambiguous response as a possible completed change. Stop, reconcile
all immutable deployment IDs, and prepare a reviewed forward correction.
Never retry a partial run blindly or restore an old version. Do not open
routes, change Access, publish Pages or enable owner writes in this job.
Check the custom domain, the default Pages domains and immutable aliases
for unauthorized access before publishing any restricted browser assets.
The public release and separate encrypted recovery remain outstanding.

For a fenced placement readback, run
`node --experimental-strip-types scripts/ci/new-core-owner-placement.mjs PLAN.json`
in the protected environment. It uses the provider's deployment list,
physical Worker identities, both immutable version APIs and the reviewed
module, setting and binding digests. It demands one 100% selection per
service and the same deployment on a second read. Its receipt still reports
the predecessor Admin service and pending route cutover. It cannot authorize
serving, claim retirement, or change ingress.

Build Flutter with the pinned SDK and locked packages using
`flutter build web --release --no-pub --no-web-resources-cdn --output build/owner-local-renderer --dart-define=ENVIRONMENT=production --dart-define=RESTRICTED_OWNER=true --dart-define=API_BASE_URL=https://app.lythaus.co/api --dart-define=AUTH_URL=https://app.lythaus.co/api`.
Build the existing control panel and the marketing project separately. Set
`PUBLIC_API_BASE_URL=https://app.lythaus.co` and the reviewed public
`PUBLIC_TURNSTILE_SITE_KEY` when building account pages. In a fresh build
directory run `node scripts/ci/new-core-owner-web.mjs` from the repository root
with that site key. The app output includes only the five account flows and
their shared assets alongside Flutter. Leave the marketing deployment alone.
The fixture-only `--check` output must never be published.
To exercise the assembled release locally, repeat the disposable test with
`LYTHAUS_LOCAL_OWNER_BROWSER=1` as well. Playwright serves only the local
web files and intercepted Worker requests. It checks parallel dashboard
loads, the protected overview denial, a real Flutter form submission, the
secure session cookie and refresh after reload. It does not authenticate a
real owner or contact a mail provider.

The existing human Access application must cover the app host and same-origin
API before opening ingress. Preserve the private host until its replacement is
verified. Keep Admin on its enrolled physical Worker. Reverify coverage, deny
alternate hosts, and prove the signed owner subject and the two mailbox pins.
The admin-only secret binds the owner, app audience, protected MX observation
and recipients. The active policy must match all four immutable versions.
No active policy means no application access. Its R2 version is checked on
admission and before commit. Removing it fences new work. Reconcile in-flight
claims against the outbox and database audit before retrying any uncertain effect.
Queue retries, disabled schedules and stopped Workflows remain in force.

### Separate restricted opening

The founder accepted only scheduled checkpoint `r1xiwtlstl6h` as the proposed
unrestored option, with zero added expenditure. At 22:42 UTC on 20 December the
provider still reported success for New-Core main, completion at 20:01:10.036 UTC
and expiry on 22 December at 20:00:07.485 UTC. The live database counters
(31 inserts, 7 updates, 0 deletes), boot time and reset marker matched the native
baseline. Five queue consumers were paused, no Jobs schedule or admission object
was present and no unfinished Workflow was observed. Keep the open findings
until the protected checks and exclusive writer coordination are verified.
Neither this acceptance nor a merge authorizes live testing.

Wait for owner availability. After a successful placement, reconcile its
`placementDigest` against the four actual deployments. Keep admission empty
through all route and browser changes. Protect the default and immutable Pages
addresses before publishing. Move only the existing private human Access
application to `app.lythaus.co` with its audience and owner policy unchanged.
Keep canonical Admin behind its existing human Access and application controls.
Move the Admin route and direct Admin domain to the enrolled physical Worker.
Remove the old test route. Route `app.lythaus.co/api/*` to Public. Preserve the
coordinator route. The reviewed firewall expression removes only the canonical
Admin host from the existing block and keeps direct API hosts fenced.
Check both direct hosts, aliases and every service before any policy write.

Use the original placement payload unchanged with one additional top-level
`window` object. Set `action` to `OPEN_OWNER_ONLY`, include the exact numeric
`placementRunId`, the read-back `placementDigest`, the two production deployment
IDs in `pages` (app, control), and the unchanged staging MX record in `observed`.
Require `publicTraffic`, `ordinaryBackground` and `ordinaryDelivery` false.
Require `allowControlledWrites`, `allowTestMail` and `exclusiveChangeWindow` true.
Use UTC millisecond timestamps for `authorizedAt` and `expiresAt` inside the
reviewed interval, allowing time for verification before the start.

Dispatch `new-core-owner-window.yml` on the same reviewed main with that packet.
Render the separate production review using
`node --experimental-strip-types scripts/ci/new-core-owner-window.mjs --comment PACKET.json RUN_ID`.
This job cannot deploy, change routes, grant database permissions or resume queues.
It rechecks both approvals, the primary, administrator, immutable versions,
Pages, Access, denials and mailboxes. It writes one future-dated policy only
under exclusive change control. The storage REST operation has no atomic
create-only guarantee. Exclude other policy writers for the operation.

If storage confirmation fails, reconcile the exact object immediately.
Emergency stop removes only `restricted-application/current.json` from
`lythaus-audit-archive-dev`. Verify absence and denial. Leave claims and audit
evidence intact. An unrelated object must be investigated before removal.
The Workers check expiry even if the policy object remains. Reconcile accepted
transactions and delivery before further action. Do not retry a failed opening
or assume that a denied response reversed a write.

## 21 December cutover

Run 50715734761 verified the original denials, applied the combined grant
and verified both sets of reads. Run 50716058250 checked 4,619 effective
permission entries with no missing roles, gaps, drift or unsafe results.
The 02:44 UTC primary sample showed no other clients, open transactions
or prepared transactions. The updated permission digest was
`ac0a0083411e2de56cfed47a63cc8686c8a60b992a87a0027dde427d52c306d0`.
Reversing just the reviewed reads in memory reproduced the rehearsal digest.
The staging run then stopped at provider classification before any upload.
The classifier missed Gmail inbound MX hosts. Run 50736911090 later
verified the reviewed permissions but stopped before upload. Two Google
mailboxes cannot establish independent delivery.

Only the restricted owner stage and opening accept Google paired with
Zoho or Microsoft. The reviewed Zoho targets are `mx`, `mx2`, `mx3`,
`smtpin`, `smtpin2` and `smtpin3` under `zoho.com`. Confirm the independent
MX families again at opening and require the original ordered observation
and both pinned recipients. Reject mixed, unknown and duplicate providers.
This does not certify delivery or continuous writer exclusion. Public
acceptance still requires Google and Microsoft and its own delivery proof.

Verify the exact repair receipt and the separate scoped credential run
50716769874 against their original protected main
`6001852b9c8fcf1d6ace9e0ed9e48b9e1dce2169`. Require their successful first
attempts and original approval comments before use. No other operation gains
this exception. Recheck the credential challenge against the original run
and the actual installed secret. Keep qualification, staging, placement
and opening bound to the corrected executable release.

After the original scheduled admission limit, the only supported replacement
is an explicitly reviewed, zero-cost scheduled New-Core main checkpoint.
The plan must provide the exact provider metadata in `scheduledCheckpoint`,
matching `successorId`, start and finite expiry, and `additionalCostUSD` of zero.
Bind the decision to prior ID `r1xiwtlstl6h`, the full new checkpoint,
zero additional cost and the authorized interval. Include that selection in
the technical review and exact protected founder approval. Never select a
backup automatically or change retention. This path rechecks the provider
record and primary state, preserves the eight-hour age and 24-hour rehearsal
limits, and grants no authority to open the application on its own.

## Recovery decision and capacity

The seven-finding review and the six-finding reassessment remain separate.
The latter closes only B01. Hash the inline review using recursively sorted
object keys, unchanged array order, compact UTF-8 JSON and one final LF.
Bind the evidence, exact interval and candidates before review. The protected
founder decision also covers the review hash and the resulting dispatch ID.
The review function has no deployment authority. Keep public recovery blocked.

Native run 50636675247 restored the historical checkpoint only. The finite
successor j7z5mg1ow3t9 expired at 2026-12-20T21:04:10.079Z. The separate
scheduled option r1xiwtlstl6h requires explicit acceptance in the exact protected
decision, fresh metadata, unchanged primary markers and continuous writer
exclusion. Its eight-hour bound ends at 2026-12-21T04:00:07.979Z. Neither
successor was restored. Do not extend retention or choose another backup.

Preserve failed runs 50306485412 and 50313565776 alongside 50333845283.
The latter covered up to 35 clients and 880 read-only rounds. The cooperating
transactions compete for three shared advisory locks. This bounds admitted
transactions only. With five pools, the isolated pool, direct clients, responders
and reserved slots, 46 of 50 connections are modeled. There are four spare
slots until the isolated ten-connection pool is demonstrably drained and retired.
Verify actual backend counts, waiters, memory, latency and emergency access
under the final bounded workload. Keep the public physical gate intact.

## Incident ledger, 20 December

At 20:49 UTC six legacy canonical assignments remained behind the firewall.
Five consumers were paused and Jobs had no schedules. The private Admin retained
both destination assignments. The first local compiled check rejected a plaintext
owner pin. The corrected build requires an Admin-only secret. No release window,
provider write, production SQL change or rotation is recorded by these tests.

Run `node scripts/ci/new-core-release-guard.mjs staging` for an offline preview
of the four Worker configurations. It checks all six Hyperdrive assignments
against the reviewed manifest and excludes routes, cron schedules and queue
consumers. It prints only the intended bindings. This does not disable existing
provider triggers. Maintain the external writer fence. Resolve placeholders,
verify the actual origin, secrets, storage and service bindings and check the
complete immutable provider version before any activation.

The production schema checks use the same branch-qualified New-Core verifier
and five service identities as the account audit. The reviewed service logins
are sufficient when `LYTHAUS_NEW_CORE_ROLE_IDENTIFIERS` is absent. Any supplied
mapping must match the reviewed identities. Resolve mismatches before retrying.
Never copy a legacy credential into a New-Core secret. The Admin diagnostic
checks this target before reading provider metadata. Candidate readiness checks
also inspect immutable bindings. The ADR-003 and budget probes require protected
main, production review, canonical endpoints and an authorized release. A
successful read-only audit does not open traffic or authorize email delivery.

Seven source-only manual workflows remain disabled for incident evidence.
They cover the prior waitlist deploy, identity preflight, native restore,
verifier grants and statistics, and product privilege preflight and grants.
Keep them disabled. Confirm this independently in GitHub Actions before
retiring secrets. The repository test checks their dispatch-only shape.
It cannot establish live enablement. The disposable CI cluster name is a
fixture and must never supply a production branch ID.

## Credential checks before owner testing

Run **New-Core private candidate staging** with the reviewed protected main
SHA and `stage_only=true`. Review that exact first attempt in production.
It checks the provider primary, the existing locked administrator and the
empty credential, session, encrypted mail, waitlist and outbox tables in
read-only sessions. If these checks fail, preserve all rows and stop. The
migration role is used only for the aggregate read. Keep the fence in place.

This operation uploads four versions **outside deployments**. It applies the
canonical Admin module and two approved bindings to the physical Worker
`89391a349e454b3994bd43299c6386ed`. Only the subject key is inherited from
accepted version `21cb95cb-2240-40c1-b454-121a89184918`. The private owner
route continues serving its original version. No rename, Access change,
new resource, password write or change to a serving deployment is allowed.
Keep the distinct former Admin Worker fenced. A later reviewed routing
change must preserve the accepted physical ID, resolve the canonical route
and custom domain, and qualify the existing human before retiring it.

New ES256, password, field, lookup, mail and acceptance keys exist only in
runner memory and the scoped version bindings. Readiness, Turnstile and
mailbox inputs remain existing dependencies. They are not attested as
rotated. Require a separate review before deploying any version. Check
the exact module, credentials, service origins and all six bindings again.
On partial upload, preserve version IDs and investigate the first mismatch.
Reconcile the latest versions and update the reviewed pins before any new
attempt. Do not deploy an incomplete set or mix its keys with another run.
The activation lock, recovery gates and incident rotation flag remain unchanged.

The [restricted owner amendment](owner-only-native-recovery-proposal.md#restricted-release-amendment)
is for code review only. Its output cannot authorize deployment or attest rotation.

### Technical review hold, 20 December 2026

The [received AI record](receipts/restricted-review-50636675247.json) reports
seven open blocker groups. The canonical owner release checks the exact record
before the existing release lock. Keep the original files intact. A new
assessment needs its own protected review and updated evidence binding.
An AI assessment cannot grant deployment authority or human approval.

From a trusted checkout, run
`node scripts/ci/new-core-review-evidence.mjs <incident-runbooks> <review-directory>`
against the restricted incident directory and the three original assessment
files. The verifier checks the native document as bytes, the separate review
files, archived facts and retention, operator and operation digests, and all
four ZIPs. Keep these inputs outside the repository. The receipt only records
hashes, time and review status. A successful custody check leaves release closed.

The rehearsal established historical recovery only. The untested successor
expires at 2026-12-20T21:04:10.079Z. Stop before then. Never extend, substitute,
repeat the restoration, dispatch a migration or reopen a writer to satisfy a
check. Obtain a new reviewed recovery decision if the window lapses.

The verifier requires fresh primary measurements around provider readback.
It checks the deployed configuration separately from staged versions, validates
the physical Admin parent and checks pre-transition routes, domains, consumers
and Workflow instances. The four historical uploads remain pinned. A further
set of four must be independently bound to a distinct reviewed staging run,
including the exact module, settings, Worker, version and change-event digest.
No deployment or route change is accepted in that staging interval.
Reconcile privileged direct clients and every mutation boundary separately.

The restricted review checks both canonical Access applications at each
readback. Both must admit the same sole human as the private application
and reference the same configured service principal, followed by default
denial. The protected runner needs the existing `CF_ACCESS_CLIENT_ID` for
comparison only. Bind `accessServiceDigest` to the SHA-256 of compact JSON
`[providerTokenId, updated_at, expires_at]` from the exact provider response.
Never log the client ID, secret or human identity. A pre-incident update,
expired token or unknown selector blocks the review. A newer timestamp does
not prove rotation, working credentials or revocation.

The standard smoke job expects service access to the Admin API. An owner
read must reject that credential. Preserve both checks in their separate
scopes. Keep normal activation locked until the restricted path is integrated.
Do not run the broad Access rotation operation for this isolated replacement.
It can change unrelated policies and provisioning. Require protected review
of the exact token, scope and consumers, validation of the replacement,
and denial of its predecessor after the overlap before crediting rotation.

### In-place Access secret replacement

Run the narrow mode of `cloudflare-rotate-lythaus-access-credentials.yml` on
protected main. Leave `rotate` false. The operator passes the repository
Actions public key as `repository_seal_key` in the format `key_id:key`. The
protected job verifies its SHA-256 pin before making changes. Stop on drift.
Review the two Admin applications, all other app references, saved policies,
groups, current client ID, predecessor revision 20 and the writer fence.
The production reviewer enters `Replace Access secret RUN_ID MAIN_SHA` with
the exact dispatch identifiers. The old credential expires immediately.
There is no change to Access rules, SCIM, the subject key or administrator.

The protected runner seals the replacement directly to GitHub's repository
public key. Only the sealed GitHub API request is retained as a one-day
Actions artifact. Treat the artifact as public ciphertext. No plaintext goes
to GitHub artifacts or the operator. The local operator uses the existing
repository admin session to run
`node --experimental-strip-types scripts/ci/new-core-access-install.mjs --install-reviewed RUN_ID MAIN_SHA`.
The installer matches the first-attempt review, current main, repository
key, archive digest and original secret timestamp. It updates only the
repository secret `CF_ACCESS_CLIENT_SECRET`. Confirm the replacement with
the challenge in a fresh protected process. An installation check alone
cannot verify service authentication. Check positive service access and
predecessor invalidation separately, preserving denial on human endpoints.

If rotation or installation is uncertain, hold traffic. Read token revision,
prior expiry, run result and secret metadata before taking action. Never retry
a completed replacement or restore an exposed credential. The restricted plan
binds `accessRotationRunId`, `accessInstallationChallenge` and
`accessRotationDigest` (SHA-256 of compact JSON containing the audit event
ID, exact provider timestamp and service UUID in that order). Only that one
successful POST to the pinned rotation resource may accompany the two groups
of four uploads. All other provider writes still require reconciliation.

### Historical read-only scope

The original restricted handler admitted only signed owner GET requests for
Admin health and moderation cases. It checks the enrolled subject and gives the
handler only the two database bindings and identity configuration. It rejects
all mutation, delivery, RPC and background paths. Its prior uploads cannot
serve the restricted application. Keep them at zero weight. Deployment must deliver the approved version
set from a trusted source after assignment, prove all direct entry points deny
bypass, preserve the enrolled Admin Worker through routing, and govern real
transactions and outbound effects through completion. Never supply policy
or version IDs from the incoming request.

The proposed read envelope is one request per isolate and one transaction
holding the shared nonblocking transaction advisory lock across participating
readers. Contending clients can still use a connection before rejection.
Use serial Admin and Privacy reads, a four-second transaction timeout, a
three-second statement timeout and a five-second admission margin at every
boundary. Keep ordinary delivery and schedules paused. This proposal does
not supersede the held-backend gate. Before any restricted access, measure
live contention, emergency slots, timeout recovery and route latency under the
reviewed bound. Retain the historical capacity failures and the distinct
progressive results. The full public recovery and performance rules still apply.

The next private staging operation first verifies all four undeployed versions
from [run 50651111480](https://github.com/AsoraKK/Lythaus/actions/runs/50651111480).
This set supersedes the earlier versions after rotation of the readiness token.
Their physical IDs, module bytes, full settings, source and run must match.
The deployed versions and the accepted Admin parent are checked separately.
During upload only a verified replacement can advance the latest version for
its own Worker. A partial or changed set stops the next attempt. These checks
do not authorize routing, deployment or reuse of the previous release tag.

For a protected metadata check while writers are fenced, run Production auth
incident audit on the reviewed main commit with `lifecycle_only=true` and
`send_probe=false`. Review the single production job for that commit. It
uses the same two Cloudflare reads as acceptance, without SQL or mail. The
result cannot certify registration, delivery or consumer readiness.

The protected GitHub acceptance collector uses the existing
`CLOUDFLARE_API_TOKEN` for [queue metadata](https://developers.cloudflare.com/api/queues/methods/list/)
and [event subscriptions](https://developers.cloudflare.com/api/queues/subscriptions/methods/list/).
The coordinator returns the observed mailbox, account and session results
with status `PROVIDER_CHECK_REQUIRED`. Only the protected collector can finish
that observation. It binds the release and run, reads the provider directly
and verifies the complete evidence against the candidate. A missing or
ambiguous subscription blocks the run. There is no second token to create.
Keep Cloudflare API tokens out of all Worker versions, including the coordinator.

The protected deployment resolves the actual version IDs and runs
`node scripts/ci/new-core-release-guard.mjs resolved` before staging or
resuming acceptance. The guard checks the managed credential names, types,
Worker scope and database bindings on each immutable version. An ordinary
owner deployment must still defer the coordinator. Both test mailboxes
belong only on a managed coordinator. Verify provider independence during
mail acceptance. Remove obsolete public mail and login credentials from
replacement versions. Preserve the enrolled Admin subject key and closed
enrollment. Supply the same fresh field key to Public and Admin using the
separately approved rotation procedure. No other Worker receives that key.

A binding name cannot establish a token's permissions, prove secret rotation
or prove key equality. Require scoped provider readback, application round
trips and revocation evidence before attesting completion. Keep the source
isolated and the credential completion variable false until then.

Staging, release checks and the production account audit derive the destination
identity from the approved 22-migration prefix and the six reviewed coordinator
views. Keep the migration-only inventory of 103 relations separate. The
production verifier also checks the digest of the live view definitions,
owners and options. Verify effective grants and candidate readiness under the
actual service logins separately.

After confirming the protected source, live schema and ledger, set both
`PRODUCT_INTEGRITY_DATABASE_RELATION_COUNT` and
`PRODUCT_INTEGRITY_DATABASE_SCHEMA_FINGERPRINT` in the production environment.
For this revision the pair is `109` and
`4f715ee14f3335a1da14993fc1facdff0f63216e7900e0c37ecdee09a91f3607`.
Keep release dispatches fenced during the update. Read both values back and
reject stale or mixed pairs. These settings authorize no deployment.

Run `node scripts/ci/new-core-release-guard.mjs manifest` to check the proposed
destination in `infrastructure/cloudflare/new-core-serving-bindings.json`.
It must match the pinned account, database, branch, logical database and six
bindings on four Workers. Only Admin and Jobs share the Privacy connector.
The coordinator must use its own connector even though its binding is named
`DB_ADMIN_FRESH`. The manifest requires `activationAuthorized: false`.
Validation grants no permission to activate or roll back a release.

Run `node scripts/ci/new-core-release-guard.mjs config` from the repository root.
The release and production migration workflows reject missing or retired inputs.
The current baseline is intentionally blocked until its active registry, production
Hyperdrive contract, Worker configurations and workflow database selectors have
been reconciled with the verified destination. Keep old receipts in evidence
storage outside the active inputs. Do not import the historical unbound staging
pins as production targets.

Before each Wrangler version deployment, including fallback and zero-weight
staging, the guard reads every requested immutable version through Cloudflare.
It requires the exact Worker-specific New-Core Hyperdrive set.
These checks supplement the provider origin, permissions and recovery gates.
Passing them alone cannot authorize traffic.

If a prior version fails verification, keep the affected surfaces fenced.
Build a reviewed corrective version with New-Core bindings and reconcile
accepted writes and outbound effects before resuming. Never reactivate a
retired deployment. Binding-free maintenance and isolated unbound qualification
use their own protected paths outside these production activation workflows.

Run `node --test scripts/tests/new-core-release-guard.test.mjs` for the
configuration, readback, rollback and workflow wiring regressions.

The retired migration entrypoint only refuses dispatch. Its historical text
under scripts/tests/fixtures/retired is for regression tests only. Never
restore that file as an executable workflow. The old administrator bootstrap
and reassignment procedures receive no database administrator credential.
Preserve the existing mapped administrator and closed enrollment. Any new
migration or administrator repair requires destination-specific review.

Keep activation locked until real pool tests, both protected restores, key
rotation, asynchronous isolation and signed access checks pass. A successful
offline configuration check cannot establish any of those results.

The [private Admin check](new-core-private-admin.md) covers only the isolated
human read path. Its stage, deployment and capacity receipts grant no
authority to activate canonical versions or resume writers.

The production account audit uses the destination inventory and read-only
verifier. Use the PostgreSQL catalog to inventory application relations and
columns even when the verifier has no access to the underlying records.
The ledger still requires its two independently approved column reads.
Reject conflicting login pins for all five pools.

The two Admin waitlist checks require more than a readable address and a
writable status. Verify the exact listing and transition columns, marketing
schema usage and the append-only audit fields used by both handlers. Deny
lookup hashes, retention overrides and changes to existing audit events.
The two acceptance tables belong to the dedicated coordinator. Verify its
76 reviewed privileges, the six view definitions and separation from human
Admin. Neither login may read the raw mail provider identifier. The
coordinator uses only its reviewed digest view for that observation.

On failure, inspect the sanitized verifier stage and SQLSTATE in the audit
artifact. The separate baseline inventory cannot satisfy a failed verifier.
No audit operation repairs permissions, reopens enrollment or enables writes.
A private Admin pass cannot make this broader audit pass. Never approve an
older account audit that still names the retiring target.

## Destination recovery

The executable release check and the recovery evidence reader use the same
read-only New-Core provider lookup. Match database `87dbkhprjh30`, main
branch `xwkb9quljkzd` and the selected backup's source before accepting
evidence. Reject conflicting backup selectors. Check the 24-hour window from
the start of the backup as well as completion and expiry. Neither an old
source record nor a successful credential lookup is a restore.

Require the native restore and its review before enabling writers. A fresh
owner-only exception can address only independent recovery, on its bound
SHA and runs. It cannot authorize a public release or change network access.

### Fenced email correction

Only the four versions in [the placement receipt](../../infrastructure/cloudflare/new-core-forward-placement.json)
may replace the [deployed parents](../../infrastructure/cloudflare/new-core-forward-parent.json).
The 23 December 2026 decision for `leh6abb8axpg` expired at 16:00 UTC without
placement. Preserve its receipt. That checkpoint was never restored. The
24 December attempt [51575735193](https://github.com/AsoraKK/Lythaus/actions/runs/51575735193)
stopped at the first written-primary comparison before any deployment. Preserve
the original staging receipt and all four parent versions. The diagnostic
controller was merged in #1312. Its successor must have #1312 as its only
parent with exactly the reviewed reconciliation files.
Use the existing protected `owner_testing_fenced` workflow. Rebuild the modules
and require byte equality. Keep the original executable SHA on the versions.

Use only a completed scheduled New-Core main checkpoint that the founder
explicitly accepts by ID for this placement. No automatic selection or
retention change. Record it as unrestored. The historical rehearsal is older
than 24 hours. The exception applies only to placing these versions behind
closed ingress. It grants no writes, delivery, opening, retirement or public
recovery waiver. Check the written primary against the unchanged staging
snapshot, including the administrator, grants, counters, pending deliveries
and transaction pressure, before each deployment and after the last one.

For a read-only comparison, dispatch `new-core-forward-stage.yml` on protected
main with its exact `control_sha`, `stage_only=false` and `inventory_only=true`.
Use the production comment `Inspect written state <run-id> <control-sha>`.
This mode skips the build and upload, has no Cloudflare credentials and
reports two independent read-only samples, sanitized server and counter
measurements, projection digests and provider event metadata.
The reference is the sanitized projection from staging run 51280971920.
Its canonical digest must match the unchanged placement receipt. Inspect
any discrepancy under the fence. Never repin a changed measurement to pass.
An inventory match grants no placement authority. A fresh protected audit,
review of the changed context and separate founder approval still apply.

[Read 51598412137](https://github.com/AsoraKK/Lythaus/actions/runs/51598412137)
detected a changed postmaster start and insert and update counts. Treat the
cause as unresolved until the new read establishes both the provider event
and stable primary state. The only eligible new projection is the complete
original projection with a later boot and zero inserts and updates. Its hash
must also equal that failed read's observed digest. All other values, including
deletes, reset marker, 102-table inventory, grants and effects, must match.
Both event histories must be readable and complete. Require a completed
New-Core main restart or maintenance interval covering the observed boot.
No conflicting change or partial history is accepted. A provider maintenance
window alone does not establish continuous exclusion or recovery readiness.

Reconcile the event and counters with the founder before proposing placement.
Require a scheduled checkpoint started after the event completed. Never
substitute a checkpoint or authorize a new window automatically. Include the
successful protected inspection's exact `restart` object in `decision.restart`
for renewed technical and founder review. Placement verifies the run, provider
event and current projection at their enforced boundaries. Any subsequent
write or new boot stops the release. This exception covers fenced placement only.

After checkpoint completion run the protected PlanetScale audit on the new
controller SHA. Set `decision.checkpoint` to the exact provider metadata in
the placement receipt's format. Add `auditRunId`, `auditArtifactId`,
`auditDigest` and `expiresAt` to `decision`. Use an exclusive UTC interval
of at most 270 minutes ending before retention expiry and no later than eight
hours from checkpoint start. Stop with at least two minutes remaining.

Generate `correctionPlan(sha, approvedAt, checks, decision)` using the protected
main SHA, agreed UTC start and five successful run IDs in workflow order.
Submit the complete new plan and `releaseContext(plan)` for separate technical
review after the audit and CI and by the agreed start. The continuation JSON
contains only `action` (`CORRECTIVE_FENCED_PLACEMENT`), `approvedAt`, `decision`
and `files` (the new inline review, findings and disposition). A changed
decision invalidates that review. Use `correctionApproval(plan, raw, runId).comment`
for the founder's separate production review. Confirm exclusive coordination
for that interval. Keep the expired admission object unchanged. Stop on drift
or uncertain response, reconcile actual versions independently and leave the
fence in place. Never retry blindly or roll back to a retired binding.

### Owner mail acceptance after the completed correction

[Production run 51686605707](https://github.com/AsoraKK/Lythaus/actions/runs/51686605707)
completed the four corrective placements. Its approval ended with placement.
Keep all six New-Core assignments and the closed public boundary. Do not
dispatch another placement to test delivery.

**Opening remains blocked.** The only pinned rehearsal projection is from
20 December. It cannot satisfy the [24-hour owner recovery rule](owner-only-native-recovery-proposal.md)
for the written database. A scheduled backup or a new timestamp cannot
renew it. Require fresh, verified recovery evidence covering the written
state and a reviewed pin, or a separately reviewed owner-only policy change.
This compatibility change grants neither. Do not dispatch while this hold
remains. Independent recovery and public release keep their separate gates.

Use the [populated recovery checklist](new-core-written-recovery.md) for
native observations and operator review. These checks leave the hold in
place. Never substitute a local comparison for reviewed recovery evidence.

After the hold clears, use the existing protected owner window workflow.
Use `correctedTarget()` for the pinned versions, Pages, deployment digest
and original ordered mailbox observation. Use `correctedPlan(decision,window)`
on reviewed main to bind the current audit, exact accepted unrestored
checkpoint, capacity scope, timing and recovery decision. Submit that context
for a separate opening review. The packet contains `decision`, `window`,
`projection` and `files`. Never reuse the placement assessment. Use the
existing `--comment` mode with the new first-attempt run ID for the founder.
Keep exclusive coordination throughout. The approved source of the Workers
differs from both Pages and the controller. Check every identity separately.
Only the exact expired policy may be replaced. The preflight rechecks its
bytes immediately before writing. This requires exclusive access to the
object throughout the interval. On uncertain write or readback, keep ingress
closed and reconcile the object before any other action.

Confirm one queued unattempted intent and no ambiguous deliveries. Never
replay that old intent. Within the authorized interval request verification
once for the existing test account. The resend transaction supersedes the
old challenge, cancels pending mail and records a fresh outbox reference.
Verify the signed Jobs claim, provider acceptance, mailbox receipt and
one successful verification. Reject the old link and a second use. Check
outbox and provider state before any retry. Do not log addresses or tokens.
Confirm refencing and reconcile transactions and delivery at closure.
Ordinary queues, schedules and public traffic stay disabled throughout.

## Rotation evidence

The former subject-rebind implementation pins a retired database origin.
The Admin entry point rejects its route before processing Access or database
bindings. Keep the protocol and its fixtures offline for historical review.
The activation runner rejects retired targets before provider or SQL access.
Never use a rebind to compensate for a missing subject key. The serving
bundle check scans all four compiled entry points in addition to configuration.

The Access service-token workflow proves only its own replacement. Keep
`LYTHAUS_CREDENTIAL_ROTATION_COMPLETED` false until the incident record
accounts for the database logins, JWT and session keys, field protection,
password pepper, mail, coordinator, challenge, operator and service access.
Preserve the enrolled Admin subject key on its attested Worker lineage.
Validate candidate key compatibility with controlled records and denial
of superseded credentials. Never infer matching values from binding names.
Keep admin enrollment closed, anonymous ingress blocked, queues paused and
schedules disabled until separately reviewed activation.
