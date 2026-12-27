# Alpha AI Authorship and Moderation Policy

Status: Approved amendment for controlled Alpha
Classifier: Lythaus Authenticity AI

Authority reconciled 27 December 2026: [current policy authority](current-policy-authority.md).
The short-text amendment applies prospectively. Public publishing stays withheld
until the complete pipeline is validated and activation is approved; this Alpha
policy and owner-test deployment do not certify authentication or detection.

## Public labels

Each post surface must display one categorical label:

- `Human-authored`
- `AI-assisted`
- `Under review`

Public APIs may also return the user declaration, whether the current label came from disclosure, automated classification, human review, or appeal outcome, the review/appeal state, the label-policy version, and relevant timestamps. Numeric confidence, thresholds, vendor payloads, internal reasoning, and risk scores are never public.

## Creation policy

Clients must declare `human` or `ai_assisted`. The latter covers partial or full AI writing. New short-text intake also normalises an explicit `ai_generated` value to the same disclosure. Missing or invalid declarations are rejected.

- Human-authored content is allowed unless it violates another content rule.
- AI-assisted text is allowed when disclosed, labelled, normalised, trimmed, and no longer than 249 user-perceived Unicode characters. It is Discovery eligible but receives no authorship reputation.
- AI-assisted text at 250 user-perceived characters or more is blocked. AI-assisted image and video publication is blocked.
- Generated text below that boundary may be entirely generated. The limit applies to the complete text, never just the generated part. Skip optional text inference for short posts. Safety, visibility and review checks still apply.
- Generated or AI-edited images and videos are blocked at any length. Audio policy and detection are future work. Do not reclassify historical private generated records.
- Undisclosed or deceptively declared AI content enters review when Lythaus Authenticity AI conflicts with a human declaration.
- Classifier unavailability follows the audited Alpha configuration: `under_review` or `fail_closed`.
- Sexual exploitation, credible threats, illegal content, malicious impersonation, fraud, prohibited manipulation, and other safety/legal violations remain blocked regardless of declaration.

Honestly disclosed short AI text gets no human authorship points and no automatic penalty for disclosure. Human authorship alone makes no guarantee about accuracy.

## Appeals

The appeal record retains the original disclosure, classification and threshold
version, reason, policy-versioned review/outcome, final label and moderation
action, decision version and timestamps. Private scores and evidence remain
internal. Historical reviewer and adjudication evidence must be preserved.

Authors at any level can appeal an adverse AI decision. A pending check is
distinct from a ruling. Screen the disputed revision and share only a safe
excerpt and relevant rule in the private appeals feed. For new standard
appeals, eligible active Level 3, 4 and 5 members get one equal vote each.
No routine Editorial confirmation is required. A valid final ballot can
qualify for trial participation credit regardless of the winning side. The duration, quorum and
activation are separate approvals. Restricted safety and unresolved cases require
accountable handling; no outcome may override legal or safety requirements.

Historical `appeals-v1.0.0` cases retain five trained reviewers, weighted quorum
and majority, and trained Editorial/journalist confirmation (one standard, two
high-risk). These rules do not govern new standard cases. Final updates invalidate
cached public representations through private/no-store or revalidation-safe
response policies; a resolved appeal does not bypass publishing holds.

## Surfaces

Verify the categorical label in Discovery, followed/home feed, custom feeds, News Board, profile feed, post detail, and Lythaus-generated post cards/previews. Public Flutter models and widgets do not contain numeric AI score fields.
