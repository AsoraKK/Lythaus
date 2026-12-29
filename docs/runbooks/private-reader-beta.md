# Invite-only Discovery

This release serves the Flutter reader at https://app.lythaus.co for a bounded
invitation list. It changes the existing application Pages project and the
Public Worker only. The reader can fetch the current session and published
guest Discovery pages. Filters stay on the device for the current session.
An empty feed is possible. No account is provisioned. Registration, member
sign-in, publishing, deliveries and background work remain closed. The
normal production activation flag and recovery requirements are unchanged.

## Choose who can enter

Use `owner` for the first 24-hour window. This uses the existing production
owner address and ignores any additional invite secret. The application
must already have exactly that address in its human Access allow policy
followed by a deny-everyone policy. The Admin policies are separate.

For a group, first close any existing window. Use the protected production
secret `LYTHAUS_PRIVATE_BETA_INVITES` for a JSON array of 1 to 49 additional
email addresses. The release always includes the owner. Add the same exact
addresses to the existing **application-only** Access allow rule. Stop if
the rule is shared with another application. Keep the default deny. No domains,
service policies, groups, wildcard rules, or bypass paths are accepted.

The audience input for a group is the lowercase hexadecimal SHA-256 of
the UTF-8 compact JSON array of all addresses including the owner, lowercased,
sorted and unique. Use the same JavaScript sort and JSON encoding as
`scripts/private-beta/control.mjs`. Keep the list private. Never put addresses
in dispatch inputs, review comments or artifacts. The Worker stores only
salted address hashes. No invitations or verification emails are sent by
Lythaus. Share the app URL only with approved testers.

## Activate

1. Use a reviewed protected main revision. Confirm the CI, CodeQL, native
   secret scan and dependency review push runs passed. Run **Historical branch
   reconciliation** on the same main commit and confirm success.
2. Dispatch **Private reader beta** from main with `operation=activate`, the
   full main SHA as `control_sha`, the approved audience, and `hours=24` or
   `168`. Leave `open_run` empty. The workflow uses the existing production
   reviewer and deployment locks. Inspect the exact run, SHA, audience and
   duration before approving. Copy the single line from the run summary
   into the GitHub production review comment. Allow enough time to finish
   within 45 minutes of dispatch. Use a fresh dispatch if it expires.
3. The job checks the existing scheduled backup, primary ledger and administrator
   read-only. It verifies the previous closed policy, Access, routes, Admin,
   paused consumers, all Worker versions, all six database bindings, and
   anonymous denial. It stages a version without deploying it. The
   `private-reader-receipt` artifact is saved **before** changing the site.
   Keep the run ID. The release then publishes the reader behind Access,
   rechecks the boundary, places only the approved Worker and verifies it.
4. Check the release log for the verified deployment and UTC expiry. In a
   fresh private browser window sign in with an invited identity. An Access
   assertion issued before the window is rejected. Use **Sign out** and sign
   in again if necessary. Confirm Discovery loads, open a story if available,
   and sign out. A separate unauthenticated browser must stop at Access on
   both the app and signup paths. Automated anonymous checks cannot establish
   that a real invited session worked.

## Revoke, close and recover

To suspend an individual, remove their grant from the application policy
and revoke their Cloudflare Access sessions immediately. A valid older
assertion can survive an allow-list edit. Close and issue a new window with
the smaller roster. The app clears its view on loss of focus, expiry or
a failed check. A reader may already have seen or saved content.

To close, dispatch **Private reader beta** on current reviewed main with
`operation=close`, current `control_sha` and the original activation run ID
as `open_run`. Review the exact close line in the summary. The job verifies
the prior run and receipt digest, checks deployment identity and bindings,
restores the pinned closed Worker, then restores the protected Pages build.
It will not overwrite an unrelated deployment. Verify the two closure
records and return the application Access policy to owner-only. Revoke
remaining tester sessions and remove the optional invitation secret.

Expiry shuts off API reads automatically. It does not change the Access
roster or redeploy the original UI. Close promptly, before the receipt
expires in 30 days, including after cancellation or an uncertain deployment.
On a failed activation the job attempts the same rollback after checking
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
