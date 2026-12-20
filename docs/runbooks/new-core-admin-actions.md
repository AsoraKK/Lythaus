# New-Core Admin action review

The proposed change is limited to `lythaus_production_admin` on
`lythaus/lythaus-new-core/main` (database `87dbkhprjh30`, primary branch
`xwkb9quljkzd`, logical database `postgres`). No role membership, login,
enrollment, schema, row, secret, route or deployment changes are in the packet.

## Handler reconciliation

Start from the 42 initial privileges, two [ledger reads](new-core-admin-ledger.md)
and 24 waitlist privileges checked in runs `50504475488` and `50505204122`.
This is a source review against that baseline. The workflow checks the live
catalog and actual login again. It does not certify HTTP acceptance.

| Admin handler family | Reviewed scope and remaining limits |
| --- | --- |
| Health, readiness, human Access, rate limiting, Flags and Cases | Keep the existing reads, limiter writes and separate Privacy connection. Require the sole active, unrevoked administrator with a locked, undeleted bootstrap principal and enrollment audit event. Keep bootstrap, diagnostic enrollment and subject rebind closed. |
| User search | Add seven reads for display name, creation time, handle lookup and effective tier. Existing ID and status reads suffice. No email, lookup hash, account change or session access. |
| Post and comment decisions | Lock the case and current content. Keep event and review-cycle comparisons, declaration policy, publication checks, content transitions, enforcement, activity, audit and outbox in the same application transaction. No body edits, deletion or changes to decision history. |
| Pending appeals and adjudications | List pending outcomes, read assignment conflicts, training and vote snapshots, append adjudications and effects, update current outcomes, resolution timestamps and provenance. Retain the trained editorial role, self-review and assignment exclusions. An administrator may list pending appeals. The grant cannot make that person an adjudicator. |
| Profile decisions and profile appeals | Blocked. Both lock the account row. The appeal branch also tests full profile-table SELECT. Keep both locks and deny broad profile and user update rights. A separate safe lock design needs review. |
| Reopening resolved cases | Blocked. Requires extra decision history reads and an explicit audit `created_at` write. Preserve the eight-column append boundary, the database timestamp and review-cycle ordering. |
| Audit listing | Separate review required for reason, correlation and metadata reads. The packet adds no audit privilege and leaves UPDATE, DELETE and TRUNCATE denied. |
| Waitlist | Preserve list, status transition and audit only. Waitlist contact creation, updates, deletion, invitations, hold changes and associated email operations remain outside scope. Decryption still requires the correct field key. |
| Users, auth summary and mail health | Listing, detail, invite, edit, resend, session revocation, deletion, suspension and tier changes depend on additional account, idempotency, credential, session or mail data. No such authority is included. Search is separate from the full directory. |
| Owner overview, activity measurement and account support | Preserve owner checks. Overview requires acceptance and aggregate visibility columns. Measurement needs the restricted aggregate routine. Support access, lookup and history retain separate identity, private service, activity history and audit requirements. |
| Reviewer qualifications, editorial publication and feature controls | No qualification edits, vote manipulation, publication inserts or flag writes. Reading training state does not permit training a reviewer. |
| Privacy requests, legal holds and clearance | Keep `DB_PRIVACY_FRESH` and its existing operator controls. Deny Privacy reads through the human Admin login. |
| Community queue, evidence and triage, monthly context review, support feedback, authenticity alpha and beta | Preserve feature, policy and schema guards on all list, detail, image, advice, retry and review paths. No optional feature activation or additional data access. |

## Review and execution

1. Inspect [the renderer](../../scripts/ci/new-core-admin-actions-sql.mjs) and print
   the complete transaction offline with
   `node --input-type=module -e "import {transactionSql} from './scripts/ci/new-core-admin-actions-sql.mjs';console.log(transactionSql)"`.
   It contains 31 grants adding two schema USAGE privileges and 70 SELECT,
   68 INSERT and 29 UPDATE column privileges. Packet SHA-256 is
   `a3b88cc03f0a8eee928e49f650275a14f99c9f2784a25e50655c4dcbe3e7fba1`, computed on the UTF-8 transaction without a trailing newline.
   The activity helper returns only the ID on the affected paths. It reads
   that ID and three deduplication columns. The outcome upsert reuses bound
   parameters to avoid expanding read access to the final decision.
2. Rehearse with `PG_STAGE2_BIN` pointing to disposable PostgreSQL 17 binaries.
   Run `node --experimental-strip-types --test scripts/tests/new-core-admin-ledger-sql.test.mjs scripts/tests/new-core-admin-waitlist.test.mjs`.
   The fixture installs all 22 migrations, executes synthetic changes and
   revokes each proposed right separately to prove a query depends on it.
   These grants are column-scoped across rows. Signed Access, application role
   enforcement and the owner-only fence remain necessary.
3. On green protected main, exclude concurrent schema, account and credential
   operations. Keep writers fenced. Dispatch `new-core-admin-actions.yml`
   once with that exact `control_sha`, `packet_sha256` and target.
   Only the owner may approve the production environment using the exact
   single-use comment from the plan within its 29-minute window. Preparation,
   PR merge and prior production approvals confer no execution authority.
4. Require `ADMIN_ACTIONS_DENIAL_VERIFIED` before applying and
   `GRANT_SUBMITTED` plus `ADMIN_ACTIONS_VERIFIED` on independent readback.
   On drift, timeout, failed denial or lost commit reply, reconcile the live
   ACL first. Never replay the packet. Keep the failed evidence and fence.
5. Repeat the account audit and controlled application acceptance separately.
   Check the Admin candidate by immutable Worker ID and accepted parent
   `21cb95cb-2240-40c1-b454-121a89184918`. A matching secret name cannot
   prove value continuity. Require an upload inheriting the subject key from
   the trusted parent and an actual signed human login before activation.
   Keep the physical Worker and route unchanged pending reviewed routing.
   [Recovery and rotation requirements](new-core-release-guard.md) still
   apply. No exception is renewed by this permission change.
