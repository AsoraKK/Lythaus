# The Fellowship and member benefits

This is a local implementation and a set of schema proposals. No production
schema, grant, checkout, subscription confirmation, public release, commercial
fulfilment or external transfer follows from merging the code. Existing feature
settings remain unchanged. See [policy authority](../policy/current-policy-authority.md)
and the [candidate API](../../api/openapi/fellowship.yaml).

## Professional recognition

Profile opens The Fellowship. The Worker returns the application, assigned
reviews and private reports only to the current authenticated account.
`FELLOWSHIP_POLICY` is absent by default. Its candidate value is
`fellowship-v1`. The member UI explains closed applications when it is absent.
Existing Editorial records retain their recorded policy and do not silently
confer these privileges. The News Board retains its existing Black access
check. Ordinary moderation appeals keep their separate equal-vote rules.

The standalone `fellowship.sql` proposal adds fields and relationships to the
existing Editorial tables. A separately vetted specialist roster supplies the
initial reviewers. The trial uses three reviewers in the same field, with a
two-vote majority after all three votes arrive. This is a proposed admission
rule. Self-review, blocked relationships and voting twice are excluded.
Reviewers must affirm independence or recuse. Recusal triggers replacement.
A single appeal uses the same portfolio with a fresh panel. An insufficient
pool leaves the case open. An operator can call `refreshFellowshipPanel` in a
transaction after staffing or reviewer changes. No member can approve
themselves, set a credential, publish through an admin account or assign points.

The signed-in author can reopen the latest private report and submit a full
correction after a release. Reports require a human authorship declaration,
methods, public source references and disclosures. Submitted revisions are held.
`FELLOWSHIP_PUBLIC_REPORTS` is a separate read gate, off by default. There is
no member release operation. A future approved publishing integration must
separately bind an immutable revision to the author's exact released post.
Use `canonicalReportText` when sending the full revision through normal human
authorship, content, safety and privacy checks. A mismatched author, body,
visible declaration, profile, credential or moderation state prevents the
public read. A restricted newest release never falls back to a previous version.
The app citation points at the stable report path and includes the version.

The local PostgreSQL test assumes the application role for submissions,
review, public reads and private statements. Narrow views limit access to
Fellowship records. The Worker cannot directly commission reviewers, add
memberships, publish a report or fetch a transfer reference. Only a case
with three completed reviews and a majority of approvals can reach the
admission function. Finance freezing, external moderation clearance, receipt
reconciliation and roster setup use separate privileged test fixtures.

## Rewards and partner consent

The existing monthly rules, reward history, basic redemption API and
subscription entitlement checks remain independent. Year in review reads
confirmed effective levels and actual verified savings by currency. It awards
no annual points and excludes shadow results, reversals and quoted discounts.
The existing 13,650 prospective ceiling, optional suggestion award and fixed
quarter expiry remain subject to the documented cutover. The current tested
selection adapter uses historical rules in a synthetic fixture. An approved
prospective adapter and separate deployment decisions are still required.

`member_benefits.sql` depends on the monthly reward selection, partner and
claim proposals. The catalogue gate `MONTHLY_BENEFITS_CATALOGUE` is absent by
default. The candidate `approved-v1` path shows approved active offers, their
terms, eligibility and disclosures. Selection uses the existing signed offer,
slot, level, family and revision checks. It does not consent to partner linking.
The `withdrawal-only` path preserves disconnection and history during a pause.
Member confirmation, merchant invitation and merchant fulfilment are distinct
operations. No partner gets a vote, coverage control or distribution advantage.

The current partner implementation accepts only synthetic adapter keys. No
adapter is passed by the public Worker. An isolated test exercises linking,
code issuance and online consumption. A code is a short-lived reservation
until the merchant independently verifies it. It is hidden on expiry and
backgrounding and is never placed in shared replay response storage. The
member cannot supply their own receipt, saving, funding, actor or tier.
`projectMembershipBilling` is a dry-run ledger projection for verified
provider events. There is no checkout or live payment provider integration.

## Future quarterly compensation

`fellowship_compensation.sql` is a separate finance proposal. No money moves.
Use approved closed accounts in a single currency and two consecutive
positive quarters, an independently reserved pool and verified contributor
records. Finance must approve per-discipline effort targets and the evidence
rubric before a real projection. Compare each measure with its own capped
target. The four weights are 40% original work, 30% quality, 20% constructive
participation and 10% peer support. Raw reactions, impressions and subscription
payments are excluded. Equal scores receive equal ranks. Whole minor units
are distributed proportionally with largest remainders and stable ordering.

A restricted offline transaction can call `freezeFellowStatements` once per
approved period. The member-facing Worker has no allocation or settlement
mutation. `FELLOWSHIP_STATEMENTS` is a separate, default-off owner-only read.
Statements distinguish an allocation from a matched receipt. Only independently
verified provider evidence may be used in `reconcileFellowReceipt`. Exact
replays are safe and conflicting receipts fail. No exclusivity, future
contribution, disclosure of sources, editorial assignment or brand endorsement
is required. Compensation does not affect professional status or reach.

## Validation and release boundaries

- Run the Fellowship and member-benefit contract tests, the Worker route
  tests and the Flutter tests under `test/features/fellowship` and
  `test/ui/screens/rewards`. The app uses synthetic HTTP fixtures.
- Apply the approved baseline via `scripts/ci/validate-planetscale-postgres17.mjs`
  to a disposable loopback PostgreSQL 17 database named `fellowship_fixture`.
  Pass that same local connection as `FELLOWSHIP_LOCAL_PG17` to Node's
  `apps/lythaus-public-api/tests/fellowship.postgres.mjs`. Both proposals and
  all synthetic records roll back. Repeat the canonical baseline on a distinct
  disposable `lythaus_monthly_test` database for the existing monthly selection
  suite in `apps/lythaus-jobs/tests/monthly-reward-selections.postgres.mjs`.
- Review real role permissions, data export and deletion, lawful financial
  retention, membership transition and reviewer qualifications before any
  adoption. The Fellowship proposal erases its private submissions on terminal
  account deletion. Finance retention, restricted finance review, disputes,
  taxation, payout recipient verification and live payment adapters remain
  separate approvals. Existing published review and platform safety controls
  must be accepted independently.
- For rollback, suspend intake and public report reads, keep consent withdrawal
  available, preserve settled obligations and investigate discrepancies before
  replaying any financial or release operation. No history rewriting or
  production DDL is part of this test package.
