# Main app and waitlist invitations

## Giving someone access

1. Sign in to [Waitlist in Admin](https://admin.lythaus.co/waitlist) with the designated owner's human Access login. A visitor can join at [lythaus.co](https://lythaus.co/#waitlist). For an existing contact, search for the complete address or filter to **Waiting**, then choose **Send invite** on their row.
2. If someone has requested an invitation directly, choose **Add person**, enter one email address and select **Add to waitlist**. Admin saves it with the source **owner**, without an account, code, email or claim of website consent. A duplicate leaves the original record and status intact. Use **Refresh** to check the list after an uncertain save.
3. Check the address in the confirmation. Choose **Send code** for immediate dispatch, or **Cancel** to keep the person waiting for later. If the saved record cannot be confirmed, find it in the list first. Repeat only for the people you choose.
4. **Invite queued** means that the signed delivery request has been recorded. Refresh the list to see provider acceptance. Acceptance does not prove inbox delivery.
5. The recipient can follow the private link or use [Enter a code](https://app.lythaus.co/invite). They use the invited email, one-time code and a new password of 15–128 characters. The link fills in the code and the app removes the fragment. A completed signup appears as **Converted**.
6. Returning members sign in at [app.lythaus.co](https://app.lythaus.co/) with email and password. A code expires after seven days and can be reissued for an eligible address. Membership has no scheduled cutoff. The owner controls the pace of admission.

Keep personal addresses and codes out of tickets, screenshots and logs. Never ask a member to send a password or code. Check the row before trying again after a connection loss. A pending invitation is bound to the existing waitlist row and cannot activate a different account. Unsubscribed and held contacts are ineligible.

## What the release changes

The protected job builds and tests the main Flutter app, website, control panel and Workers together. This update publishes only the private owner operation in the Public Worker, its caller in the Admin Worker and the Admin site. The marketing site and main app keep their existing Pages deployments. The app Worker checks the member session on protected requests, including Discovery. The server rejects registration without a valid invitation.

The existing Admin Access application stays protected. Admin checks the canonical audience and issuer, human email digest, enrolled subject, active administrator membership, revocation and account state. A service identity cannot act as the human. No public endpoint accepts an address to send an invitation to. The private service calls resolve the recipient on the server and retain the existing permission split. The Jobs Worker only sends committed outbox messages.

The release uses the existing New-Core primary, pools, keys and delivery resources. It installs no migrations, grants, new sign-in providers or billing plans.

## Publishing a contribution

The production build enables text posting, comments, replies and editing. Submitted text passes through the private Jobs service. Local drafts stay on the device. Only Jobs holds the existing GitHub Actions `OPENAI_API_KEY` as a Worker secret. The owner waitlist update has no use for that credential. Never put that value in a client, build, variable, receipt or troubleshooting report.

1. Check the member session, allowed fields, disclosure, content limits and applicable usage controls. Reject attachments on the text route. Count user-perceived characters after NFC normalisation and trimming.
2. Send the exact text, including one-character replies, to OpenAI Moderation. Reject unsafe text. A safety refusal stops the sequence.
3. For 1–249 characters only, skip authorship detection. Require disclosure of generated or assisted text. At 250 or more require the author's own words and a separate Lythaus authorship check on Workers AI. Lythaus prompts the general-purpose `@cf/openai/gpt-oss-20b` model to look for concrete traces of generation or substantial rewriting. The code in `packages/authenticity/src/text-authorship-screen.ts` checks the returned excerpt against the text. The experimental screen has no validated detection rate. It can miss generated text and flag original work. A pass establishes neither authorship nor accuracy. It grants no human-authorship points.
4. Check the revision, declaration and author again before writing. Publish a passing post immediately to members worldwide, subject to visibility and relationship rules. The queue records audit evidence and notifications. It cannot grant visibility. No moderator is required to publish.
5. If checks time out, return invalid data, reach a budget limit or are inconclusive, leave the text unpublished and offer retry. Preserve the original when an edit fails. Keep an authorship flag private and offer an appeal bound to that decision. A submitted appeal awaits private screening. The proposed Level 3–5 peer ballot, quorum, restoration and trial voter awards remain inactive on the current primary. No admin may substitute a manual allow for a missing pass.

Photo and video publishing stay unavailable. Each attachment must pass both safety and detection, regardless of caption length. The existing image evaluation fixture cannot authorise publication. Audio is future work.

## Verification and release

- Run `bash scripts/member-release/build.sh workers` and `node --experimental-strip-types --test scripts/tests/member-release.test.mjs`. Build the app and sites using the steps in `.github/workflows/member-journey.yml`.
- Run `bash scripts/member-release/test.sh` in a clean Docker-capable workspace with Chromium installed. This provisions an isolated loopback PostgreSQL 17 container and a synthetic mailbox. It tests the three bundled Workers and private service calls, then exercises the browser flow. It stops the container at exit.
- On the reviewed, protected main commit, run historical branch reconciliation. Require the matching CI, dependency review, secret scan, CodeQL, historical reconciliation and member journey runs to pass.
- Use `new-core-forward-stage.yml` on that commit with `member_release=true` and `stage_only`, `inventory_only` and `admin_release` all false. The production environment requires owner review. Review the source and deployment target in GitHub. No email list or credential belongs in the dispatch inputs.
- Compare the deployment receipt from [run 52702795316](https://github.com/AsoraKK/Lythaus/actions/runs/52702795316) against Cloudflare. Check every version and deployment ID, the three Pages projects, the five live queue revisions and consumers, the Jobs schedule, app routes and owner protection. The job verifies the primary, existing backup, database access and mail read-only.
- The job stages just the two API versions. Require unchanged settings and inherited secrets from their exact current versions. Place Public first for backwards compatibility, then Admin. Jobs, the coordinator, queues, schedules, Access and database grants remain unchanged.
- Check the app root, login, invite, health, guest feed, session and waitlist preflight for two consecutive matching rounds. The three pages must serve the same HTML and existing Flutter bootstrap. While the API update propagates, a response from the previous verified version resets the count. Unexpected versions, a public feed or an incorrect CORS origin stop the update. Confirm registration without an invitation is rejected. Only then deploy the Admin site and check the protected hosts again.
- Use the `liveRoutes` summaries and the final receipt to identify routes still protected. Keep sign-in URLs, query parameters and response bodies out of logs.
- The database outbox is separate from the paused Cloudflare queues. Production run `52639810676` found unsent mail before launch. The read-only check accounts for every queued row in the same primary snapshot. Only older, never-attempted messages outside the member templates can remain. A new or uncertain delivery blocks the transition. Leave the older rows untouched and review their retention separately.
- Member delivery uses `member-waitlist-v1` for invitations and `member-account-v1` for password resets and change alerts. The scheduler and signed retries require the matching purpose and exclude acceptance tests. Keep this scope on future deployments. Do not start an earlier unscoped mail worker against this database.
- The initial launch ran two synthetic examples through the deployed text path. A garden notice passed and a notice explicitly declaring ChatGPT authorship was flagged. That receipt records integration behaviour for those examples only. This update tests publication locally with fixtures and leaves the running Jobs version untouched.
- Require a verified receipt showing the exact new Worker and Admin Pages IDs. A failed transition can restore only this run's changes. Check every immutable binding first, restore the previous Admin site, then restore Admin and Public in reverse order. Compare readback against the receipt, including the new deployment IDs Cloudflare assigns during recovery. Never reset member data or repeat an uncertain email dispatch.
