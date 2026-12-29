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

The release uses the existing New-Core primary, pools, keys and delivery resources. It installs no migrations, grants, new sign-in providers or billing plans. Software deployment alone does not approve new publication rules, media detection, payment processing or proposed database extensions. Keep all existing review and safety checks in place.

## Verification and release

- Run `bash scripts/member-release/build.sh workers` and `node --experimental-strip-types --test scripts/tests/member-release.test.mjs`. Build the app and sites using the steps in `.github/workflows/member-journey.yml`.
- Run `bash scripts/member-release/test.sh` in a clean Docker-capable workspace with Chromium installed. This provisions an isolated loopback PostgreSQL 17 container and a synthetic mailbox. It tests the three bundled Workers and private service calls, then exercises the browser flow. It stops the container at exit.
- On the reviewed, protected main commit, run historical branch reconciliation. Require the matching CI, dependency review, secret scan, CodeQL, historical reconciliation and member journey runs to pass.
- Use `new-core-forward-stage.yml` on that commit with `member_release=true` and `stage_only`, `inventory_only` and `admin_release` all false. The production environment requires owner review. Review the source and deployment target in GitHub. No email list or credential belongs in the dispatch inputs.
- The job checks the exact preceding deployments, owner access and policies, primary and backup metadata, bindings, inactive schedules and empty paused queues before the transition. It verifies the new versions before placement. The last edge change narrows the existing app Access scope to the internal API path. Admin retains its own policies.
- Require a successful readback and the deployment receipt. The live checks use anonymous requests without a usable address, invite or email. A green test run alone cannot confirm production delivery.
- On a failed transition, restore app protection first, stop scheduled and queue processing and verify all immutable bindings before restoring the preceding Pages and Worker revisions. Check the receipt and reconcile actual deployments if rollback is incomplete. Never reset member data or repeat an uncertain email dispatch. For any subsequent release, review current placements against the last verified receipt first.
