# Approved Product Copy (AI Policy + Tier Entitlements)

Status: Approved baseline with a prospective policy update for review
Last Updated: 2026-12-27
Scope: August approved copy, reconciled with the owner's October and December decisions below

Follow the [current policy authority](current-policy-authority.md). Public
posting is withheld until the complete publishing pipeline is validated;
copy must not announce activation or imply production-auth/detection certification.

## 1) AI authenticity and appeals copy

Prospective wording for the next release:

- "If AI wrote some or all of your text, choose AI-assisted. Keep the whole text under 250 characters."
- "AI-generated or AI-edited images and videos cannot be published."
- "Automated authenticity signals are evidence for trained human review and never act as the sole blocking authority."
- "If content is blocked, you'll see a neutral notice."
- "You can appeal this decision."
- For new standard appeals: timed, private community review with one equal vote per eligible member at Level 3, 4 or 5
  and no routine Editorial confirmation. Timing/quorum defaults and availability
  require separate approval. Keep restricted and unresolved cases accountable.

### Historical appeals-v1.0.0 copy

The August wording applies only to historical cases under `appeals-v1.0.0`:
"Appeals are reviewed by five independently assigned trained reviewers and a
trained adjudicator." Do not present it as the rule for new standard cases.

Code references:

- `lib/features/feed/presentation/create_post_screen.dart`
- `lib/core/error/error_codes.dart`

## 2) Tier entitlement copy

Approved wording:

- Free:
  - "Discovery feed"
  - "1 custom feed with personalized filters"
- Premium:
  - "Discovery feed"
  - "2 custom feeds with personalized filters"
- Black:
  - "Discovery + News Board"
  - "3 custom feeds with personalized filters"

All tiers use the same posting safety limits, moderation treatment, reputation
rules, appeal rules, and reward eligibility. Subscription never buys reputation,
reviewer qualification, vote weight, Editorial standing, or a moderation bypass. The level check applies only to peer voting. All authors can challenge an incorrect AI block.

Code reference:

- `lib/data/mock/mock_rewards.dart`
