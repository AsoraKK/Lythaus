# First production cutover on the existing Admin hostname

## Nonserving version admission

Before and after an approved upload, collect each Worker's complete current deployment and subdomain settings. Preserve the deployment ID, every version ID and percentage, and explicit `enabled` and `previews_enabled` booleans. Do not filter zero-percent entries from the provider response. The candidate comparator requires the same deployment ID on both reads, one entry for the pinned source at 100%, and both subdomain options disabled. A deployed version at 0% can be selected by a version override. Keep an uploaded candidate outside the deployment until separate admission for a controlled diagnostic or switch. Also verify the route, custom-domain and trigger inventories against the release pins. [Cloudflare version overrides](https://developers.cloudflare.com/workers/versions-and-deployments/version-overrides/) · [Candidate comparator](../../scripts/ci/compare-no-import-candidates.mjs)

The read-only Cloudflare inventory at 17:05:18 UTC on 11 December returned the following deployments. Each contained exactly one version at 100%. All four Workers had workers.dev and preview URLs disabled. Jobs had one schedule. The other three had none. Recollect these observations around the actual upload. An Admin diagnostic that deliberately enters the deployment at 0% requires its own owner-only routing and cleanup proof before use.

| Worker | Active deployment | Sole version |
| --- | --- | --- |
| Public | `7fd0b2e3-dba9-4996-8802-1f5a0d211d2c` | `7c1fcbea-b02a-4ea8-a34f-3e82a4605526` |
| Admin | `620ceda7-a4d8-4c20-99cb-b3f58ff18e20` | `14f1b832-5f0e-45a3-a031-7fe775d53109` |
| Jobs | `6f8d8de5-be55-4d58-99e4-5c81c02103a6` | `10a22480-a262-4f30-bb62-9a9479357e98` |
| Auth-acceptance coordinator | `80d62e0b-7264-4bb8-a79a-058621f68113` | `53692f33-6de6-45cc-8b72-08e14c6998a6` |

The current full Admin Worker accepts `control.lythaus.co`. Lythaus serves its production Pages panel at `admin.lythaus.co` and routes `/api/admin/*` and `/api/admin/production-auth-acceptance/*` separately. The ordinary release path blocks a destination database manifest before uploading or activating Workers. A future cutover executor must preserve the existing Pages build, API routes, Access boundaries and signed membership lookup. Review it separately from ordinary release and recovery checks.

Ordinary rollback reads Cloudflare's serving and predecessor versions for the four production Workers. It verifies every positive traffic weight, all six database bindings, each Hyperdrive origin and TLS, and relevant route targets. A missing receipt or a mixed database target prevents automatic restoration. The owner-test activation handoff also repeats the check under its approval boundary. Treat these checks as point-in-time observations. Only an effective traffic and writer fence can hold authority stable during a cutover.

For the proposed switch with no import, the release operator must first fence all application and direct writers, crons, queue consumers, retries and outbound effects. Under that fence the operator may abort **before** the destination accepts any write or external effect if independent evidence proves the source still owns every acknowledged operation. Record the probe, deployment and queue state before reopening the original path. A signed health probe can itself write rate-limit state. Count it when establishing that boundary.

After the first accepted **or uncertain** destination write or external effect, keep the fence in place and recover forward against new-core. A route or Worker rollback to old-core cannot reconcile those operations. Keep old-core intact through observation and the separate retirement decision. This preparation performs no source backup operation, export, import, restore, deployment or traffic change.

## Offline switch and abort rehearsal

Run `node scripts/ci/prepare-no-import-worker-set.mjs` from the reviewed checkout with both serving commits available. It emits six exact before/after edits, their config paths and JSON pointers, the four source versions and immutable config blob IDs. Exit 2 identifies the outstanding destination roles. Every candidate digest stays empty until all four dedicated connector IDs are pinned, including the production Admin ID. Exit 0 means the complete config projection can be compared. The tool has no deployment or credential input. The source configs contain deployment placeholders. Preserve the corresponding settings and secret bindings from the actual serving version on the same Worker.

Use the protected provider readbacks to compare each source version and commit, the approved CA and each candidate connector's five-connection soft limit. Include `originConnectionLimit` in the sanitized destination connector projection. Then run the existing independent zero-traffic comparison before a live review. A physical connector test, signed owner lookup, recovery evidence and writer-fence admission each retain their own checks.

The four immutable Worker IDs were read from the Cloudflare account. On 11 December the deployed Public, Admin and Jobs versions reported schema 0021, 103 relations. The coordinator reported schema 0016, 97 relations. The coordinator config on the cutover draft carries the newer 0021 expectations. Use the coordinator's own pinned source and check the sanitized `schemaExpectation` (version, relation count and fingerprint) on both immutable versions. Record any incompatibility with new-core in the coordinator's real-path test before proposing a configuration change.

The advisory recovery assessment checks the proposed destination manifest and all four existing-host configurations against this set. It rejects unresolved connector IDs or a replacement control hostname. Protected release readiness still requires its existing recovery evidence and public-release policy. Actual activation, the application key handoff and the same-account risk decision each need separate review.

Run `node --test scripts/tests/no-import-switch-control.test.mjs`. The disposable Cloudflare control double starts with the four source versions and six bindings recorded in the transition and Wrangler configurations. The source versions and bindings matched the Cloudflare inventory at 20:03 UTC on 8 December 2026. Destination versions, unprovisioned connector IDs, origin responses and fence evidence are simulated. The destination Admin ID is the existing connector pin.

The rehearsal exercises a rejected write and a lost acknowledgement at each Worker. The operator reads back all four Workers before restoring changed versions in reverse order. Before source admission, all six references, both Admin routes and the existing source rollback guard must pass. A failed readback, mixed serving version, missing fence observation or uncertain effect keeps admission closed. An acknowledged destination effect requires reconciliation and forward recovery. After successful destination verification the simulation also leaves admissions closed.

Live approval needs an independently observable fence covering direct writers, callbacks, queue retries, scheduled work and external effects. An effective live fence, Cloudflare propagation and the absence of delayed writes require their own evidence. The rehearsal provides no releases or production timings.
