# Clean cutover module assembly

This is a local review projection against draft `1772f56d08155d592b3b2852b9066c15709478c7`. The release operator must collect independent provider source and candidate bundle digests before admission. Preserve each serving lockfile, transitive code, non-database configuration, route and binding descriptor unless a separately reviewed change explicitly covers it.

| Worker | Serving tree | Entry blob | Wrangler configuration blob | Assembly |
| --- | --- | --- | --- | --- |
| Admin | `2961ad91f9ad62ff3276f87195b0a7a821b559e1` | `src/bootstrap-wrapper.ts` / `ffc0e0a58432ef1d6eee825bb1e9104bbd6bee84` | `f89543ec1cf54b4f20ce247f83bc0a34e0a7fd32` | Apply the two-file fixture below. Preserve both Admin and Privacy binding names. |
| Jobs | `2961ad91f9ad62ff3276f87195b0a7a821b559e1` | `src/index.ts` / `9d192e7f489fd5d0f6db0e010bfcb1dd79c02a12` | `041e5a28faef8c9d82048570fe007b70b3396aa7` | Queue and monthly subsets apply. Retained export publication and erasure still need a tested backport. |
| Auth-acceptance coordinator | `7f87794ba454f270bda5257b8af76b1f6c4a7013` | `src/index.ts` / `1a6e73fb7f60852bea74d8f0665df6179d509fa0` | `f75e5883f3daf32c241a0ce74a9548e2d6a080f0` | Existing email-completion SQL conflicts with the scoped Admin column contract. |

### Admin

Apply [the serving Admin fixture](../../scripts/tests/fixtures/new-core-serving-admin-subject.patch) to a clean serving-tree checkout. It uses the draft's RS256, signed subject, expiration and response provenance checks, and fails closed when the configured issuer is absent. The original HMAC membership lookup, normal hostname, bootstrap handler, CORS, Pages and routing stay in their serving source. Only successful GETs for health and the moderation case list receive the two additional Worker metadata headers.

On 8 December 2026 at 20:18 UTC the [database-only browser fixture](../../scripts/tests/production-db-only-contract.pg17.mjs) ran with `--admin-candidate`, pinned Node 22.23.4, the serving Chromium build, two disposable PostgreSQL 17 databases and a verified loopback TLS certificate. The normal `/flags` page rendered. Its health and moderation requests both returned 200 JSON with the expected synthetic version and tag. Five signed test cases (missing subject with an email, blank subject, wrong issuer, wrong audience, missing expiry) returned 401. Missing credentials returned 401 and a signed nonmember returned 403. The source recorded zero writes and the destination recorded two rate-limit increments for the two successful reads. This is a normal Admin flow with synthetic identity and database data.

Offline Wrangler 4.129.1 builds of the unpatched and patched `bootstrap-wrapper.js` produced SHA-256 `932fe3c2a92e8299cba7d0fd158adf637763623c89b45d914d454ffb5640f4c8` (645,739 bytes) and `6e665cbe9d4797a98fdae6669d7ec78dce01b6319252742fd7debf6f2cd8fc93` (646,486 bytes). The JavaScript diff contains only the four intended hunks. To reproduce, install the serving lockfile in each checkout and invoke its Wrangler with `deploy --dry-run --config apps/lythaus-admin-api/wrangler.jsonc --outdir <temporary-directory>`. Run the browser fixture as described in its header with `--admin-candidate` after the port argument. The harness pins both changed Git blobs. The signed production diagnostic, the real connector read, sign-in and provider comparison still need their own receipts.

### Jobs

From the Jobs serving tree, path-limit these patches in order. All three applied together in a disposable Git index.

1. Take `9f93c49050c3b015af166d14ef0943132cfd2328` only for `apps/lythaus-jobs/src/index.ts`, `apps/lythaus-jobs/src/transactional-email-runtime.ts` and `packages/cloudflare-env/src/index.ts`. This gates admission on the destination outbox and restricts targeted stale email cleanup.
2. Take `9e139cbb153c05dd5ed0ad9d4b199431e398a639` only for Jobs `src/index.ts` and `src/monthly-reputation.ts`. Take the serving-to-`1772f56d` diff of `packages/db/src/monthly-reputation.ts` for the absent-schema check. Preserve the flag-first behavior when installed and surface SQLSTATE 42501 after independent scheduled work. New monthly Rewards logic is outside this projection.
3. Port only the no-fifth-pool export reservation, generation, verified publication, retry and held-erasure deferral to the serving export and erasure workflows. Applying the runtime hunks from `7a3a39bf` and `565a3d5f` to the serving source failed in Jobs `src/index.ts` and `src/privacy-export-storage.ts`. The serving tree lacks `packages/media/src/private-recovery.ts` entirely. Its old export helper writes R2 while holding a database client, and its account-delete path lists and deletes an entire legacy subject prefix. Test those actual call sites under the new grants and with the separate [Public download fixture](../../scripts/tests/fixtures/new-core-retained-export-public.patch).

An admitted Jobs projection must explicitly review `CLEAN_CUTOVER_QUEUE_ADMISSION=destination-outbox` and `PRIVATE_EXPORT_RETAIN_ORIGINALS=true`. Both are absent from the serving configuration. The [candidate comparator](../../scripts/ci/compare-no-import-candidates.mjs) currently requires equal non-database config digests and accepts only the Jobs monthly compatibility purpose. It also rejects a changed Public module. The release has no matching evidence exception for the complete set of proposed changes.

### Auth-acceptance coordinator

The serving email-completion handler `markEmailCompletion` looks up both types of challenge by `token_hash`. The [permission contract](../../database/planetscale/verification/production-admin-reviewed-columns.json) excludes that column on both `identity.email_verification_tokens` and `identity.password_reset_tokens`. The qualified initial Admin profile also excludes acceptance-run writes. A future coordinator review should use the existing serving Public `/internal/production-auth-acceptance/challenge-observation` handler and compare the actual response and completion receipts under the original contract, including reset and resend. Keep token hashes private. Prove the exact coordinator's queries and effects as the scoped login. The comparator currently accepts no coordinator module change.

At 20:20:16.312769 UTC on 8 December, the read-only new-core catalogue check confirmed that the production Admin login has no effective SELECT on either token-hash column.
