# Reader feedback, reports and community review

These local changes leave provider settings, database migrations, deployment and activation untouched. [Current policy authority](../policy/current-policy-authority.md) governs release. The only database used for the acceptance scenarios is disposable local PostgreSQL 17.

## Integration and rollback

| Area | Prerequisites and switches | Rollback |
| --- | --- | --- |
| Independent feedback | Use the existing [contribution feedback](../proposals/contribution-feedback-slice.md) routes, [candidate schema](../proposals/contribution-feedback-schema.sql) and Jobs privacy handlers. Verify export and deletion before enabling `CONTRIBUTION_FEEDBACK_ENABLED` on the public API. Flutter keeps `contributionFeedbackCandidateProvider` off pending coordinated review. | Disable the client and API. Keep privacy support while any records exist. Retain the old reactions table unchanged. |
| Report review | Keep the reviewed case projection until the reporting privileges are qualified. Expanded report counts, dismissal and optional context require `REPORT_CONTEXT_ENABLED=true` on Admin and `VITE_REPORT_CONTEXT_ENABLED=true` in the control panel for pattern checks. | Disable the optional checks. Preserve report and audit history. |
| Community appeals | The API, Jobs and admin Worker require matching `COMMUNITY_APPEAL_RULES_VERSION`, existing database feature and approved rule records. Member UI uses the Flutter define `COMMUNITY_APPEALS_ENABLED=true`. Admin triage uses `VITE_COMMUNITY_APPEALS_ENABLED=true`. | Hide new entry points and drain existing cases under their recorded rules. Keep historical adjudication and original ballots intact. |
| Original media | Jobs `MEDIA_PROVENANCE_REVIEW_ENABLED=true` depends on the existing gated standard media pipeline and an exact match to the finalised upload outbox event. | Turn off the optional inspection. Preserve private review, access, deletion and retention rules. |

[Contribution feedback](../../api/openapi/contribution-feedback.yaml) already covers both post and comment responses. The [review additions](../../api/openapi/community-review-additions.yaml) cover the pending cases list, optional `expectedDecisionId`, report fields and Admin operations. Coordinate contract review with the Discovery rollout.

## What to verify

- A signed-in reader can like an investigation and choose Angry about the story. Change or remove either choice. A second reader sees eligible counts and only their own selections. Signed-out readers can read feedback on visible public posts. Mutations require a signed-in account and an eligible target from another author. Check muted and blocked relationships, hidden ancestors and opt-out of company offers. Legacy reactions stay as recorded. The new responses have no effect on moderation, distribution, pay or reputation.
- A reader's report remains separate from feedback and a publisher's correction. A moderator sees aggregated categories and distinct reporters. The list counts reports after resolution and after the last reviewed timestamp. Closing unsupported reports preserves visibility and leaves later reports pending. Reopening requires an explicit reason and the current decision revision. The next decision uses the returned review cycle.
- Optional review prompts cover a disputed headline, an identical opening line on recent public work, a cohort reporting another story and a synthetic-media concern. Check the underlying reporting, sources and context. Coordinated concern can be legitimate. The report sample covers up to 501 recent flags, with a warning above 500. These checks cannot establish intent or trigger sanctions. No reporter identities are shown.
- A member submits a statement tied to a specific eligible decision and may withdraw it before closure. A moderator screens the frozen content privately and supplies a safe excerpt with rule context, or keeps the case restricted. Eligible voters review the excerpt without seeing other votes. Conflicts and insufficient information are distinct options. The existing closure workflow checks current content and independent holds before restoration. The latest 50 personal records are shown. Account activity retains earlier notices.
- The 48-hour window, five-vote quorum, strict majority and one 24-hour extension are test fixtures. D09 approval and restricted or unresolved case handling remain release dependencies. Existing appeal limits still apply.
- A checksum match establishes file integrity only. Original inspection records the presence of metadata, dimensions and an unverified C2PA marker. Missing originals and unverified markers give no safety, authorship or publication assurance. Private evidence excludes original bytes, names, location, URLs and object keys. Processing retains the existing quarantine cleanup schedule. Real signature verification, detector certification and publication approval remain separate work. No detector was activated.

## Local checks

- Run `npm run typecheck:native` and the Node tests for private original review, runtime and image policies and product integrity.
- Run `node scripts/ci/run-contribution-feedback-pg17.mjs` against disposable local PostgreSQL 17 with the control database `/postgres`. Run `apps/lythaus-public-api/tests/community-appeals.postgres.mjs` on a separate `lythaus_monthly_test` fixture after applying the approved local baseline. The worker Discovery suite additionally checks feedback before offer consent, after consent and after company suspension.
- Run Flutter tests under `test/features/reactions`, the community review and appeal history screen tests, and the appeal dialog tests. Run the control panel Vitest suites for CommunityTriage and Appeals.
