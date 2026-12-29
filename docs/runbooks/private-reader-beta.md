# Invite-only Discovery

This release serves the Flutter reader at https://app.lythaus.co until the
owner closes it. It changes the existing application Pages project and the
Public Worker only. The reader can fetch the current session and published
guest Discovery pages. Filters stay on the device for the current session.
An empty feed is possible. No account is provisioned. Registration, member
sign-in, publishing, deliveries and background work remain closed. The
normal production activation flag and recovery requirements are unchanged.

## Owner access

First activation admits only the existing production owner. The application
must already have exactly that address in its human Access allow policy
followed by a deny-everyone policy. The Admin policies are separate.

## Activate

1. Use a reviewed protected main revision. Confirm the CI, CodeQL, native
   secret scan and dependency review push runs passed. Run **Historical branch
   reconciliation** on the same main commit and confirm success.
2. Dispatch **Private reader beta** from main with `operation=activate`, the
   full main SHA as `control_sha` and `open_run` empty. The workflow uses the
   existing production reviewer and deployment locks. Inspect the operation,
   SHA and run before approving the production deployment in GitHub.
3. The job checks the existing scheduled backup, primary ledger and administrator
   read-only. It verifies the previous closed policy, Access, routes, Admin,
   paused consumers, all Worker versions, all six database bindings, and
   anonymous denial. It stages a version without deploying it. The
   `private-reader-receipt` artifact is saved **before** changing the site.
   Keep the run ID. The release then publishes the reader behind Access,
   rechecks the boundary, places only the approved Worker and verifies it.
4. Check the release log for the verified deployment. In a
   fresh private browser window sign in with an invited identity. An Access
   assertion issued before deployment is rejected. Use **Sign out** and sign
   in again if necessary. Confirm Discovery loads, open a story if available,
   and sign out. A separate unauthenticated browser must stop at Access on
   both the app and signup paths. Automated anonymous checks cannot establish
   that a real invited session worked.

## Invite people over time

1. Add individual email addresses to the existing **application-only**
   Cloudflare Access allow rule for `app.lythaus.co`. Keep the owner and
   the default deny. Stop if the rule is shared with another application.
   This small beta accepts up to 50 unique addresses including the owner.
   Domain rules, groups, service policies, wildcards and bypasses are refused.
2. Run **Private reader beta** with `operation=sync` from reviewed main
   after the same main checks as activation. Supply the current main SHA and
   the latest successful activation or sync run ID in `open_run`. Review
   the complete Access list and approve the production deployment. This
   replaces the reader Worker in place. The app stays up. The new roster
   requires fresh sign-in. Save the new run ID.
3. Share the app URL privately. Lythaus sends no invitation email. The
   Worker checks signed Access assertions against the approved list of
   salted address hashes. Never enter addresses in GitHub inputs, approval
   comments or artifacts. No duplicate list or extra secret is needed.

Access continues until revoked. Individual sign-in sessions expire normally.
An invited person can sign in again without renewing their invitation.

## Revoke, close and recover

To suspend an individual, remove their grant from the application policy
and revoke their Cloudflare Access sessions immediately. A valid older
assertion can survive an allow-list edit. Sync the smaller roster.
The app clears its view on loss of focus, session expiry or
a failed check. A reader may already have seen or saved content.

To close, dispatch **Private reader beta** on current reviewed main with
`operation=close`, current `control_sha` and the latest activation or sync run ID
as `open_run`. Review the operation in the summary. The job verifies
the prior run and receipt digest, checks deployment identity and bindings,
restores the pinned closed Worker, then restores the protected Pages build.
It will not overwrite an unrelated deployment. Verify the two closure
records and return the application Access policy to owner-only. Revoke
remaining tester sessions.

The downloadable receipt is retained for 30 days. When GitHub retires it,
the job can use the digest recorded on the live deployment to verify the
same module and Pages revision. Receipt retention has no effect on access.
On a failed activation the job attempts rollback after checking
actual placement. If provider state cannot be established, suspend the
application Access grants, revoke sessions and reconcile the protected run
and exact deployment IDs before making another change. Keep Admin and the
public ingress fence intact. Never replay a deployment request blindly.

## Local verification

Install the locked repository dependencies. The workflow compiles the isolated
Worker with Wrangler dry-run, runs the synthetic Workerd and release tests,
builds with `bash scripts/private-beta/build-web.sh` and exercises the result
with `node --test scripts/tests/private-beta-browser.mjs` in Chromium. The
browser and Worker fixtures intercept external requests. Production credentials
are only passed to the specific protected steps that require them.
