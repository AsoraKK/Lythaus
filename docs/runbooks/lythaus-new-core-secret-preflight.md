# Existing Actions secrets: read-only preflight proposal

Status: **READ-ONLY CONTROL WORKFLOW. SCHEMA INSTALLATION EXCLUDED.**
The approved schema candidate is published unchanged at
`050b1d1a3e973b367c28eae9617840e5d4816573` on
`codex/new-core-schema-050b1d1a`. The separate preflight PR contains only the
manual read-only control workflow, inspector, tests, CI test wiring and this
runbook. Publication and merge do not dispatch the preflight or authorize
schema installation.

## Verified GitHub controls

Read-only GitHub metadata returned:

| Item | Observation |
| --- | --- |
| Repository | [Lythaus](https://github.com/AsoraKK/Lythaus/), ID `1010752912`, public, default `main` |
| Authenticated GitHub identity | Repository owner; Codex dispatch under this connection is the same GitHub identity |
| Eligible direct collaborators | Only the owner was returned; no independent dispatcher is verified |
| Existing reviewed environment | `production`; sole required reviewer is the owner |
| Prevent self-review | **false** on the existing environment; the owner can dispatch and approve normally |
| Branch policy | One policy, branch `main` only |
| Administrator bypass | Available in current settings; this proposal never invokes it |
| Dedicated new-core environment | Absent from the complete four-environment inventory |
| Dedicated provisioning branch | HTTP 404 |
| Role-provisioning workflow registration | HTTP 404; do not repurpose or run it |
| Approved schema source | Published at the exact approved SHA on `codex/new-core-schema-050b1d1a`; this branch push matches no push workflows |
| Repository and four environment secret-name inventories | HTTP 403 with the current connection |

The owner reports all three inputs already exist in Actions Secrets. Treat
that as owner-reported presence, not proof that this particular job receives
them or that they point to the new target. No secret values were requested,
printed, extracted or copied. Do not request duplicate secrets in Codex.
Direct navigation to the Actions Secrets settings URL in the available
browser returned GitHub's Page not found screen without an authenticated
browser session. No signed-in shared-browser control tool is callable here.
That UI result and API 403 do not establish absence of the owner's secrets.

## Smallest owner-run route

Use a new **read-only** workflow on protected `main` with the existing
`production` review environment unchanged. This supports repository secrets
and secrets already in that environment. Environment-level values take
precedence if the same name exists at both scopes; the inspector tests the
actual selected value and rejects an old origin, wrong branch or wrong role.

The owner dispatches, then uses **Review deployments → Approve and deploy**.
That button approves this read-only job; it does not deploy a Worker or apply
schema. Do not use **Start all waiting jobs**, the separate admin bypass path.
The job also requires recorded owner approval through the Actions review
history API. No token with approval/dispatch write authority is given to it.

The intended independent-dispatcher/Prevent-self-review-true provisioning
proposal remains blocked with one verified human. This owner-run alternative
uses the policy already present; it does not change or weaken an environment
setting. No production migration workflow or production database URL is used.

## Proposed preflight

The new workflow is
[lythaus-new-core-secret-preflight.yml](../../.github/workflows/lythaus-new-core-secret-preflight.yml).
It has only `workflow_dispatch`; publication cannot start this job. It takes
the reviewed control-workflow SHA, exact schema SHA, the sole permitted target
and a false-by-default read-only confirmation. It refuses reruns, other
actors, unprotected/non-main refs and debug mode.

1. A secret-free job verifies current environment existence, owner reviewer,
   self-review policy and exact main-only branch policy using GET requests.
2. The protected job waits for normal owner review, then checks out the
   control commit and schema candidate separately at their exact SHAs.
3. Install locked dependencies with scripts disabled before injecting any
   provider credentials. Inject only the three existing named secrets into
   the final inspection step; no `$GITHUB_ENV`, secret outputs or artifacts.
4. Validate `PLANETSCALE_API_TOKEN` format as the supported service-token
   ID/token pair and read only the fixed new database, branch and complete
   managed-role inventory. No provider write endpoint is used.
5. Parse each database URL in memory. Before connecting, require the pinned
   origin fingerprint, `postgres`, port 5432, branch `xwkb9quljkzd`, scoped
   migration/verifier usernames and TLS verify-full. Reject a default admin
   or old-target URL before authentication.
6. Connect separately with `default_transaction_read_only=on` from startup,
   short timeouts and TLS certificate verification. Confirm current/session
   role, PG17, read-only state, login attributes and expected database rights.
   The migration connection runs only approved catalog baseline readers and
   six-role membership checks; the verifier confirms scoped login/permissions
   and ledger absence. No migration, grants, bootstrap, data or credential
   mutation is executed, even if all checks pass.
7. Print a fixed JSON report of per-input booleans: accessible, valid format,
   exact target, authentication/metadata authorization, read-only enforcement,
   role profile and baseline. Raw driver/provider exceptions are discarded.

GitHub token permissions are only **contents: read** and **actions: read**.
The automatic job token expires with its normal run lifecycle; no new PAT,
SQL credential, secret scope or persistent authority is required. The hosted
runner/process environment is discarded after the job. Only boolean reports
and public source pins are retained in job logs/summary.

## Exact blockers and smallest next action

- **Main-only review gate:** a run from `codex/new-core-provisioning` cannot
  use `production`. The proposed workflow instead runs from `main`.
- **Workflow registration and source availability:** the new dispatch
  workflow must be registered on the default branch and the exact schema
  commit must be fetchable. The schema branch is published; workflow
  registration happens only after normal review and merge of this PR.
- **Secret scope:** API metadata is denied, so repository/production scope
  cannot be independently confirmed here. If an input is only in another
  environment, this proposal reports inaccessible. Do not move/copy it. A
  separately reviewed read-only job in that existing scope could follow the
  owner gate, provided its own branch policies permit the same control ref.
  If migration/verifier secrets are split across environments, the existing
  schema installer cannot receive both in one job without a separate scope
  or credential-delivery decision. Preflight success must not conceal that.
- **Original protected-main schema pin:** registering a new workflow on
  `main` changes the pinned baseline `ba10cfb16941cd163e345af3c00b9bd739884646`.
  The original schema runner must stop on that difference. The preflight
  reports this explicitly and grants no schema-write authority. Before any
  later schema job, review and approve that changed control/main pin while
  retaining the exact canonical migration candidate and checksums.

Normal PR checks and merge gates apply to this wrapper. A later dispatch is
a separate action using the existing review environment. Never edit secret
scopes, copy credentials, apply schema, change provider settings or deploy
as part of this read-only workflow.

Sources: [GitHub manual dispatch](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow),
[deployment review and bypass](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/review-deployments),
[secret precedence](https://docs.github.com/en/actions/reference/security/secrets).

### Production Admin Stage 2

The separate `new-core-production-admin-stage-2.yml` workflow stages the initial Admin privilege profile on the credentialless `lythaus_production_admin` group. The initial Admin profile is limited to the reviewed diagnostic and read path. Production connectors and traffic retain their existing protected release steps.

Before dispatch, confirm there is no competing schema, ACL, identity or cutover operation. Dispatch from protected `main` with the current reviewed `control_sha`, target `lythaus/lythaus-new-core/main`, `confirm_stage_2=true`, and `stage_1_acl_sha256=4aa673663ea1f299cca6a1c232eab2ae6d6874feab1bb9b1ad0641ef01025ee1`. The pinned read-only grantor receipt is run `47213485902`, job `144636827559`.

The repository owner reviews the `production` environment job with the exact comment generated in the current run summary. The comment binds the control SHA, run ID and Stage 1 fingerprint. The run expires 30 minutes after dispatch. If the window closes, inspect any landed changes before requesting a fresh operation.

The migration credential must authenticate as `lythaus_migrations` over verified TLS to the exact new-core primary. One transaction checks the Stage 1 ACL, group graph and current enrollment, applies the three schema grants and 38 column privileges, and checks the full reviewed ACL fingerprints before commit. The production Admin login still has zero application privileges.

`STAGE_2_COMMITTED` is the success receipt. `stage2_commit_outcome_unknown` requires a read-only catalogue reconciliation before any retry. Compare the staged ACL `6bf74af03febe2e441c8889cebcbb7ba4b2fea8d063ad9c2691ecf2276155cea` and historical grants `697a9ce65e8bcd6761100d14d7bfa89c4c734db792884bc3fd619660a4c12181`, check the group is still unattached, and preserve the administrator, consumed latch and audit event. A Stage 3 decision may follow a separately reviewed read-back of that state.

The [Stage 3 membership procedure](new-core-production-admin-stage-3.md) uses the existing console grantor and requires separate approval for the exact packet and UTC window.

### Production service logins

Select `production-service-logins` to check the original qualification baseline. For the later reviewed permissions, use the separate access audit below. Both require the exact reviewed main SHA, schema SHA `050b1d1a3e973b367c28eae9617840e5d4816573`, target `lythaus/lythaus-new-core/main` and `confirm_read_only=true`. The existing production environment review releases the three checks. Each step receives only its own database URL and the provider metadata credential. It verifies the provider login, hostname-verified TLS, PostgreSQL session identity, primary branch, and the committed ACL and role graph in one read-only transaction.

The step log reports each privilege, its expected value and its observed value. Runtime's product checks retain the existing distinction between prerequisite columns and proposed additions. Jobs checks each column read by the monthly feature flag query on protected main. Privacy checks its authorized membership and audit deletion privileges. Real inserts, updates and deletes run in the disposable PostgreSQL 17 rehearsal.

If an inspection stops before a complete receipt, check its fixed stage label. `owner_review`, `provider_*` and `service_target` precede any database connection. `postgres_connect_and_authenticate` includes the initial network and TLS handshake. `tls_peer` checks the peer after connection. Neither failure alone establishes an invalid password.

`session_boundary`, `graph_fingerprint` and `acl_fingerprint` follow login, peer verification, opening a read-only transaction and the identity check. Reconcile these against the reviewed [coordinator view changes](new-core-coordinator-view-forecast.md) and subsequent grants before considering any credential change. The original fingerprint checks remain strict. Each service step continues on error so all three can run. The final step fails if any inspection failed, even when GitHub shows an individual step as successful.

When the ACL differs, the diagnostic checks the same read-only snapshot against
the [six-view readback](https://github.com/AsoraKK/Lythaus/actions/runs/49040520214)
and the [subsequent ledger reads](https://github.com/AsoraKK/Lythaus/actions/runs/50715734761).
It compares the original permission digest after excluding exact entries only in
the calculation. It checks the intermediate Runtime digests as well.

- `acl_fingerprint_reviewed_changes` means the catalog matches the reviewed sequence.
  Runtime has 17 news and rewards entries and 12 ledger reads. Each service has
  12 type entries from six views. Effective permission tests remain outstanding.
- `acl_fingerprint_unexplained` means the comparison could not account for the
  difference. Review the grant histories before proposing any correction.
- `acl_fingerprint` can also indicate an incomplete diagnostic query.

All three outcomes fail qualification. Never copy current digests into the pins
or change permissions on the strength of a diagnostic label.

The primary catalog on 7 December 2026 showed direct table DELETE privileges on 18 relations for Runtime and 21 for Jobs. Both roles lacked direct DELETE on users, memberships, audit events and legal holds. The blanket deletion check therefore blocks qualification under the current request. Review any intended operational exceptions against the application before changing this policy or the grants. Connector qualification, capacity, recovery and traffic approval remain separate.

### Audit current service access

[Run 52382548164](https://github.com/AsoraKK/Lythaus/actions/runs/52382548164)
authenticated all three logins and stopped at `acl_fingerprint_reviewed_changes`
for each service. Use a fresh dispatch of `production-service-access-audit` to
check the effective permissions at this stage. Keep the original membership
pins. No password rotation is indicated by this result.

The audit checks the workflow SHA and current protected main after owner review.
It requires the exact grant history above, including intermediate digests.
Unknown, partial or additional grants stop inspection before permission probes.
Within the same read-only snapshot it applies the existing clean cutover checks.

- Runtime must be able to read the projected news, rewards and ledger columns.
  Probes return zero rows and product permissions are checked through the catalog.
- Jobs must see the monthly schema absent and all three feature flag reads denied.
  The original service check expects future monthly access. Keep that work separate.
- Effective DELETE access must match each authenticated group's reviewed grants
  exactly. Every protected operation, credential boundary and TRUNCATE denial
  is checked independently. Review any mismatch before proposing a correction.

After rollback, each step emits only fixed labels, counts and booleans.
Check all three receipts for `accessMatches` and `groupDeletesMatch`. Any
mismatch, incomplete inspection or failed rollback fails the audit.
`auditOnly` stays true and `releaseAuthorized` stays false. This evidence
cannot satisfy the original login or connector qualification gates, change
production grants, authorise public traffic or confirm email delivery.
