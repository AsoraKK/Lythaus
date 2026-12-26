# Discovery and the Lythaus rollout

## What to try first

Open **Discovery → Personalise Discovery** or **Settings → Personalise Discovery**. The same editor is linked during profile setup. Add a subject, star it, hide a word and preview the result against the loaded posts. Applying the draft refreshes the feed. **Selected interests only** needs a subject. **Newest first** retains exclusions. When filters leave an empty page, readers can explore older posts or edit interests. There is no forced end-of-session message.

Signed-in preferences are stored per account using Flutter secure storage. Guests have session-only preferences. Recent searches are counted locally after submission, capped at 40 normalised terms. The eight most frequent eligible suggestions can be adopted or dismissed individually. Turning off history clears it. Editing history takes immediate effect. A search request still sends the query to the search endpoint. No history or frequency map is sent to the ranking API. Device history is outside server exports.

**Following** uses a separate, authenticated chronological feed. **Custom** supports named feeds, keywords, exclusions, authors, format, region, followed accounts, home selection and the existing entitlement checks. The most relevant sort uses the number of matching chosen terms within each chronological page. A page with no matches may still have a continuation. **News** retains the Black entitlement. A Fellowship credential is independent of the subscription and reputation systems.

## What is local and what needs a switch

No hosted migration, provider change or deployment is part of this work. All new switches are absent by default. Keep the [current policy](../policy/current-policy-authority.md) and existing launch gates in force.

| Surface | Available with this code | Additional requirements |
| --- | --- | --- |
| Discovery editor | On-device filtering and ordering, optional search suggestions, reset, preview and matching subject | Account sync, indexed text and author search, opaque impression receipts and weighted ranking require the [Discovery proposal](../../database/planetscale/proposals/discovery.local.sql), Jobs `DISCOVERY_PRIVACY_ENABLED`, API `DISCOVERY_PERSONALISATION_ENABLED` and Flutter `LYTHAUS_DISCOVERY_SYNC`. Each boolean switch takes `true`. Keep the independent tag index gates for `#tag`. |
| Following and Custom | Existing approved tables, cursor reads and saved filter rules | Deploy the compatible API before the client. Client and server must agree on Custom rules. Local, language and media filters need populated metadata. Text-only publication remains in force. |
| Developing stories | Optional chronological recent topic digest instead of engagement sorting | Enable the Discovery proposal and API above, API `DISCOVERY_DEVELOPING_ENABLED` and Flutter `LYTHAUS_DEVELOPING`. The latest 500 indexed public posts in 48 hours are considered. At least two eligible human bylines must share an indexed topic or first qualifying hashtag. This is a discovery aid. It cannot establish independence or factual accuracy. |
| Companies | Representative application, reviewed domain, audit, suspension, held human offers and reader consent | Add the [company proposal](../../database/planetscale/proposals/companies.local.sql), Jobs `COMPANY_PRIVACY_ENABLED`, public and admin `COMPANY_ACCOUNTS_ENABLED`, panel `VITE_COMPANY_ACCOUNTS_ENABLED` and Flutter `LYTHAUS_COMPANY_ACCOUNTS` alongside sync. A confirmed current monthly Level 5 is required for submission. Verification evidence is reviewed by people. No automatic domain proof or paid placement. |
| Rating and safety | Independent work quality and story emotion, flags, appeals, community voting and private provenance evidence | See [feedback and review](independent-feedback-and-review.md) for separate gates, policy approval and detector limitations. |
| Fellowship, benefits and finance | Peer admission and appeal, held reports and corrections, citation and statement views, selection and claim flows | See [Fellowship and benefits](fellowship-and-benefits.md) for provisional panel and compensation rules, synthetic merchant fixtures and remaining release work. |
| Public website and opening | Warm light reading sections, human authorship, independence, the Fellowship and rewards copy, shared opening and reduced motion | See [opening and interruption behaviour](../../apps/marketing-site/OPENING.md). Physical device checks and release remain separate. |

## Ranking and verification

1. Recheck active authors, disclosure, moderation clearance, publication, visibility, blocks and mutes. The server takes at most 150 indexed candidates per request. Excluded authors and phrases, missing required metadata and strict-mode mismatches are ineligible. Within this window, starred subjects precede other matches, then wider exploration. Chronological mode bypasses the weighted ordering.
2. Across equally relevant work, target **3%, 7%, 15%, 25%, 50%** for Levels 1 through 5. The confirmed current UTC month and configured `MONTHLY_REPUTATION_SNAPSHOT_RULES` provide the level. Missing or ineligible records use the newcomer allocation for distribution only. Without the approved monthly relation and matching rules, multi-level distribution cannot be demonstrated with live accounts. There is no privilege for Fellows, companies, paid plans or popular posts.
3. Allocate proportionally across available authors, reuse spare capacity when a group is short, rotate lower-exposure authors first and randomise equal positions. A bounded correction uses the last 24 hours of views. Likes, dislikes, emojis, reactions, clicks, comment volume and time on screen do not increase relevance or pay. The deterministic simulation produces 300, 700, 1,500, 2,500 and 5,000 placements at full supply over 500 pages of 20. This verifies the allocation logic. Real outcomes also depend on reader choices, supply and scroll depth.
4. A view requires half the card to be visible for a continuous second on the active Flutter surface. A receipt is bound to one account and post for 24 hours. Unknown, stale and duplicate receipts cannot advance the count. Client reporting is best effort and cannot establish a person's identity. A continuation is bound to the reader and settings revision for an hour. Jobs expires receipts and windows. No receipt changes a reward balance.
5. Offers require a verified account, monthly qualification at submission, the normal held-post checks, a follow and explicit reader opt-in. Offers are labelled on the server, excluded from Discovery and personal inboxes, and checked on Following, detail, comments and feedback. Unfollowing, muting or suspending closes access. The privacy withdrawal path can still redact an offer.

## Local acceptance

Use the repository toolchain and a disposable loopback PostgreSQL 17 cluster. Set `DISCOVERY_CONTROL_URL` to a local `postgresql://` URL for an empty database named `lythaus_auth_test_discovery`. The fixture user must be able to create databases and bootstrap the approved roles. Only the disposable GitHub Actions service may use `/postgres` as its control database.

Discovery, Fellowship and the Worker each create a separate child database, apply the approved baseline there and drop the child after the test. Direct SQL tests also roll back their proposals. The Worker exercises the normal application role and rejects external services. Monthly records and moderation approvals are synthetic.

```sh
node --experimental-strip-types --test apps/lythaus-public-api/tests/discovery-policy.test.mjs
PLANETSCALE_PG17_TEST_DATABASE_URL="$DISCOVERY_CONTROL_URL" node --experimental-strip-types --experimental-test-module-mocks --test --test-concurrency=1 apps/lythaus-public-api/tests/discovery.postgres.mjs apps/lythaus-public-api/tests/fellowship.postgres.mjs apps/lythaus-public-api/tests/worker-discovery.postgres.mjs
flutter test --no-pub test/features/feed/application/discovery_settings_test.dart test/state/providers/feed_session_isolation_test.dart
flutter test --no-pub --dart-define=LYTHAUS_DISCOVERY_SYNC=true --dart-define=LYTHAUS_COMPANY_ACCOUNTS=true --dart-define=LYTHAUS_DEVELOPING=true test/features/feed/application/discovery_settings_test.dart
```

## Before release

- Follow the [New-Core release guard](../runbooks/new-core-release-guard.md) on the current reviewed branch. The local tests call the Worker handlers directly. The restricted entry point still requires its own review of allowed paths and methods, field-level database access, idempotency and privacy. Ensure that the reviewed route set covers the new feed and company routes and that feedback writes use PUT. Keep the existing authorization and writer restrictions in place. An upload cannot open a testing window or grant public access.

- The [Discovery API](../../api/openapi/discovery.yaml) and [shared feed schemas](../../api/openapi/product-integrity.yaml) are included in the canonical bundle and generated Dart client. Check route parity, generated client validation and the app’s Dio requests together before rollout.
- Reconcile proposals with the approved migration manifest. Verify least privilege, account export and deletion, browser storage behaviour, review access, expiry jobs and rollback on a disposable copy. Keep the production release and migration decisions separate.
- Exercise representative feed sizes and incomplete metadata. Compare eligible supply, actual view shares, first-position distribution, unique authors, latency and query cost under load. Include small fields and new authors. Validate indexing, cache isolation, coordinated activity, false positives and appeal reversals. The per-request 24-hour aggregate and full-text query still need load testing. A confirmed ban, loss of clearance or block must override the mix.
- Test reader usefulness, source comprehension and opt-out success. Keep high-arousal but responsibly reported stories eligible. Neither a negative topic nor a reader's anger constitutes wrongdoing.
- For rollback, hide the optional client controls, disable offer intake and optional API reads, and return to chronological Discovery with local filtering. Keep privacy handlers, redaction, audit history, consent withdrawal and cleanup active while the associated data exists. Preserve existing monthly and appeal policy versions.
