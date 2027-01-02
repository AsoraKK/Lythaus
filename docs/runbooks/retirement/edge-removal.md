# Former Admin Worker and source pools

**Completed 2 January 2027. The exception has expired.**
The operator removed the six Cloudflare resources below under
[PR #1355](https://github.com/AsoraKK/Lythaus/pull/1355). The account audit
recorded six successful deletions. Each removal was followed by a 404 for
the retired resource and a fresh check of all six New-Core bindings, live
deployment weights, routes and access controls. The enrolled Admin Worker,
the separate isolated New-Core pool and shared storage were preserved.

After separate founder approval, PlanetScale recorded deletion of the
source database, its only branch and its roles. The organization list
excluded the source. The source database, branch and backup endpoints
returned 404. New-Core remained ready with its original protected main
branch. No public access or recovery authorization changed.

Use the [New-Core release guard](../new-core-release-guard.md) for future
releases. Do not rerun the source inspection, recreate removed resources or
use any identifiers below for deployment.

## Historical procedure

This was the one-time, owner-authorized manual exception for step 5 of the
[retirement decision](../one-cutover-recovery-policy.md#old-core-retirement-decision).
It applies to the six identities below in Cloudflare account
`e5b7ae46e04698f507b7e4b3d4ef1af0` only. The registry continues to prohibit
general deletion. This document alone grants no authority. Confirm the
founder's separate instructions, private disposition and steps 1–4 before
removal. Keep private evidence outside this repository.

| Resource | Required immutable ID |
| --- | --- |
| lythaus-admin-api-development | `c8cf659212be4915a78ec7f861e8ad81` |
| lythaus-core-fresh | `ce4167041c64442a8031cbae9d51f200` |
| lythaus-db-admin-dev | `6bfbb0eab42642e8ad294dbf59294ed3` |
| lythaus-db-app-dev | `3e59f07db51345aa896333ca861d1adf` |
| lythaus-db-jobs-dev | `442bb04b99004cb38c6974ec031d65ee` |
| lythaus-db-privacy-dev | `bae909aa72e244bfa9b8ca8a948053b6` |

1. Pin all serving deployment IDs, versions, weights, six New-Core bindings,
   Access controls, schedules and routes. Preserve the enrolled Admin
   Worker `89391a349e454b3994bd43299c6386ed`, its subject key, all New-Core
   pools including the isolated one, both databases and all shared storage.
   Never resolve the former name through the logical Admin release mapping.
2. Require the former Worker to match deployment
   `620ceda7-a4d8-4c20-99cb-b3f58ff18e20` and version
   `14f1b832-5f0e-45a3-a031-7fe775d53109` at full weight. Preserve its
   history and verify zero callers, routes, alternate addresses, triggers,
   operational references and owned state. Remove only by immutable Worker
   ID without force. Do not delete any bound resource as a side effect.
3. Re-read each pool immediately before removal. Require its exact name,
   ID, source branch `vqa2g2xc9wsl` and database `postgres`, zero attached
   services and zero source sessions. Remove one at a time by ID.
4. After each change independently confirm absence, the unchanged serving
   versions, six bindings, routing, access controls and database quarantine.
   Stop on drift, dependency refusal, incomplete evidence or ambiguous
   outcomes. Keep the remaining resources isolated. Never force, recreate,
   reconnect or fall back. Retain the readbacks with the operator.

The maximum additional cost is USD 0. The exception ends with this removal.
Any subsequent resource with a reused name is outside its scope. Database
deletion remains a separate irreversible decision under step 6.
