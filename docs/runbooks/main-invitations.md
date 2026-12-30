# Main app and waitlist invitations

## Giving someone access

1. A visitor enters their email at [lythaus.co](https://lythaus.co/#waitlist). Joining the list sends no code and opens no account.
2. Open [Waitlist in Admin](https://admin.lythaus.co/waitlist) using the designated owner's human Access login. Search for the complete address or filter to **Waiting**.
3. Choose **Send invite** on one row. Check the address in the confirmation and choose **Send code**. **Cancel** sends nothing. Repeat only for the people you choose.
4. **Invite queued** means that the signed delivery request has been recorded. Refresh the list to see provider acceptance. Acceptance does not prove inbox delivery.
5. The recipient can follow the private link or use [Enter a code](https://app.lythaus.co/invite). They use the invited email, one-time code and a new password of 15–128 characters. The link fills in the code and the app removes the fragment. A completed signup appears as **Converted**.
6. Returning members sign in at [app.lythaus.co](https://app.lythaus.co/) with email and password. A code expires after seven days and can be reissued for an eligible address. Membership has no scheduled cutoff. The owner controls the pace of admission.

Keep personal addresses and codes out of tickets, screenshots and logs. Never ask a member to send a password or code. Check the row before trying again after a connection loss. A pending invitation is bound to the existing waitlist row and cannot activate a different account. Unsubscribed and held contacts are ineligible.

## What the release changes

The protected release builds the main Flutter entrypoint, the marketing site and the existing control panel. The app sign-in page and the waitlist endpoint are reachable without a Cloudflare account. The app Worker checks the member session on protected requests, including Discovery. Ordinary self-registration and alternate account setup are blocked by the server.

The existing Admin Access application stays protected. Admin checks the canonical audience and issuer, human email digest, enrolled subject, active administrator membership, revocation and account state. A service identity cannot act as the human. No public endpoint accepts an address to send an invitation to. The private service calls resolve the recipient on the server and retain the existing permission split. The Jobs Worker only sends committed outbox messages.

The release uses the existing New-Core primary, pools, keys and delivery resources. It installs no migrations, grants, new sign-in providers or billing plans.

## Publishing a contribution

The production build enables text posting, comments, replies and editing. Submitted text passes through the private Jobs service. Local drafts stay on the device. Only Jobs receives the existing GitHub Actions `OPENAI_API_KEY` as a Worker secret. Never put that value in a client, build, variable, receipt or troubleshooting report.

1. Check the member session, allowed fields, disclosure, content limits and applicable usage controls. Reject attachments on the text route. Count user-perceived characters after NFC normalisation and trimming.
2. Send the exact text, including one-character replies, to OpenAI Moderation. Reject unsafe text. A safety refusal stops the sequence.
3. For 1–249 characters only, skip authorship detection. Require disclosure of generated or assisted text. At 250 or more require the author's own words and a separate Lythaus authorship check on Workers AI. The experimental screen looks for concrete traces of generation or substantial rewriting. It can miss generated text and flag original work. A pass establishes neither authorship nor accuracy. It grants no human-authorship points.
4. Check the revision, declaration and author again before writing. Publish a passing post immediately to members worldwide, subject to visibility and relationship rules. The queue records audit evidence and notifications. It cannot grant visibility. No moderator is required to publish.
5. If checks time out, return invalid data, reach a budget limit or are inconclusive, leave the text unpublished and offer retry. Preserve the original when an edit fails. Keep an authorship flag private and offer an appeal bound to that decision. A submitted appeal awaits private screening. The proposed Level 3–5 peer ballot, quorum, restoration and trial voter awards remain inactive on the current primary. No admin may substitute a manual allow for a missing pass.

Photo and video publishing stay unavailable. Each attachment must pass both safety and detection, regardless of caption length. The existing image evaluation fixture cannot authorise publication. Audio is future work.

## Verification and release

- Run `bash scripts/member-release/build.sh workers` and `node --experimental-strip-types --test scripts/tests/member-release.test.mjs`. Build the app and sites using the steps in `.github/workflows/member-journey.yml`.
- Run `bash scripts/member-release/test.sh` in a clean Docker-capable workspace with Chromium installed. This provisions an isolated loopback PostgreSQL 17 container and a synthetic mailbox. It tests the three bundled Workers and private service calls, then exercises the browser flow. It stops the container at exit.
- On the reviewed, protected main commit, run historical branch reconciliation. Require the matching CI, dependency review, secret scan, CodeQL, historical reconciliation and member journey runs to pass.
- Use `new-core-forward-stage.yml` on that commit with `member_release=true` and `stage_only`, `inventory_only` and `admin_release` all false. The production environment requires owner review. Review the source and deployment target in GitHub. No email list or credential belongs in the dispatch inputs.
- The job checks the exact preceding deployments, owner access and policies, primary and backup metadata, bindings, inactive schedules and empty paused queues before the transition. It verifies the new versions before placement. The last edge change narrows the existing app Access scope to the internal API path. Admin retains its own policies.
- Run `52656742139` restored the protected deployment after the app root redirected to Access while login, invite and health returned 200. Check the restored Worker deployment IDs as well as the versions before retrying. Cloudflare assigns fresh deployment IDs on rollback.
- After the Access change, require two consecutive matching rounds across the app root, login, invite, health, guest feed, session and waitlist preflight. All three pages must serve the same HTML with the built Flutter bootstrap. All API responses must identify the deployed commit. Allow up to 24 rounds for the prior team login redirect or the unversioned HTML denial on the browser preflight to clear. Never follow these redirects. A guest feed, wrong build or incorrect CORS origin stops the transition. Check rejection of registration without an invitation once after the routes agree.
- Use the `liveRoutes` summaries and the final receipt to identify routes still protected. Keep sign-in URLs, query parameters and response bodies out of logs.
- The database outbox is separate from the paused Cloudflare queues. Production run `52639810676` found unsent mail before launch. The read-only check accounts for every queued row in the same primary snapshot. Only older, never-attempted messages outside the member templates can remain. A new or uncertain delivery blocks the transition. Leave the older rows untouched and review their retention separately.
- Member delivery uses `member-waitlist-v1` for invitations and `member-account-v1` for password resets and change alerts. The scheduler and signed retries require the matching purpose and exclude acceptance tests. Keep this scope on future deployments. Do not start an earlier unscoped mail worker against this database.
- The protected job checks one synthetic short sentence against OpenAI before changing deployments. It then uses the deployed service binding to check two fixed synthetic texts after the app opens. One must pass and one explicitly disclosing generation must be flagged. The release runner holds a short-lived random challenge only in memory. The Worker gets its digest, expiry and two fixed revision IDs. The check rejects user input. The two inference reservations use the existing usage ledger and budget. No account, member content, fixture post, email or invitation is created. A failure restores the previous protected placement. These checks exercise the integration and cannot establish detector accuracy.
- Require a successful readback and the deployment receipt. Confirm `textChecks` is `synthetic_clear_and_flag`. The other live checks use anonymous requests without a usable address, invite or email. A green test run alone cannot confirm inbox delivery.
- On a failed transition, restore app protection first, stop scheduled and queue processing and verify all immutable bindings before restoring the preceding Pages and Worker revisions. Check the receipt and reconcile actual deployments if rollback is incomplete. Never reset member data or repeat an uncertain email dispatch. For any subsequent release, review current placements against the last verified receipt first.
