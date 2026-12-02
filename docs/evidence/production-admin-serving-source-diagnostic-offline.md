# Production Admin signed comparison, offline build

This local candidate adds the disabled signed comparison to production Admin source `2961ad91f9ad62ff3276f87195b0a7a821b559e1`. The source and provider baseline in draft #1172 identifies the physical Worker as `c8cf659212be4915a78ec7f861e8ad81` and the baseline version as `14f1b832-5f0e-45a3-a031-7fe775d53109`. Those provider values require fresh readback before a publication. [Runbook at the reviewed draft](https://github.com/AsoraKK/Lythaus/blob/ce5a31c792ea860ff438d7a383f29d525ff13c6d/docs/runbooks/new-core-production-admin-identity.md)

## Changes and tests

The existing wrapper now recognizes one additional exact path, `/api/admin/recovery/subject-diagnostic`. Its compiled policy is `null`. The signed human verifier, policy validator and generated disabled policy are identical to their draft #1172 blobs. The comparison is restricted to the intended new-core branch and production Admin origin. Its separate native Hyperdrive adapter accepts the wrapped platform binding and opens a single read-only transaction. The handler verifies the effective and session role, read-only primary, branch and database before the membership query on the same client. The protected provider preflight must independently establish the complete connector identity, origin TLS and CA.

The serving Admin module, ordinary database library, configuration and Access verifier retain their original sources. The existing bootstrap handler still uses only its original database binding and returns `409 bootstrap_closed` when the database reports closure. This local build does not inspect the production latch. The serving source has no subject rebind handler. Neither path can select the diagnostic connector.

All 179 Admin tests passed, including 46 focused signed comparison, Access, wrapper and bootstrap tests. The fixtures use local RSA signatures and synthetic rows. They verify the UI audience, issuer, signed human identity, source and window, wrong signatures and roles, the wrapped native connection, successful and mismatched subject comparisons, and an unverified primary rolling back before membership lookup. Ordinary request, bootstrap and rebind paths never touched the diagnostic binding. Native TypeScript validation passed.

## Reproduction

The local build used an LF checkout, Node 22.17.0, repository-lockfile Wrangler 4.129.1 and its esbuild 0.28.1. The unchanged lockfile SHA-256 is `c72ebdb7cd3900e2937b9e27394e52323c648baf1020b17706ed74c82b604270`. Run these commands from the repository root.

```sh
npm ci --offline --ignore-scripts --no-audit --no-fund
CI=true WRANGLER_SEND_METRICS=false node node_modules/wrangler/bin/wrangler.js deploy --dry-run --config apps/lythaus-admin-api/wrangler.jsonc --outdir .wrangler/offline-subject-a
node node_modules/typescript/bin/tsc -p tsconfig.native.json --noEmit
node --experimental-strip-types --experimental-test-module-mocks --test apps/lythaus-admin-api/tests/*.test.mjs
```

| Local output | Bytes | SHA-256 |
| --- | ---: | --- |
| Baseline JavaScript | 645739 | `932fe3c2a92e8299cba7d0fd158adf637763623c89b45d914d454ffb5640f4c8` |
| Disabled candidate JavaScript | 661687 | `426daf1b56760bb06ddd69097cc731eef225a0a00bbad65beb8f4c26af840b93` |
| Disabled candidate map at the specified output path | 1363347 | `9e3afbf8dbc4909b93af281d9b82cfad731fdf08a2bc1386a169adb6bd99d156` |

The JavaScript matched across three local dry runs and two output directories. The map matched at the same output directory. Changing the directory changes its `sourceRoot`. None of these hashes attest the bytes of a hosted or enabled version.

## Protected inputs still required

The enabled policy embeds the reviewed release SHA, verified origin and UI issuer/audience, qualified managed role fingerprint, target pins and actual UTC window of at most three hours. The production Admin provider role, dedicated Hyperdrive and CA need separate authenticated qualification. The existing same-Worker subject key and release-bound intended-human pin are runtime bindings. The HMAC key bytes are never needed for the build.

Draft #1172 offers a read-only `--inspect-new-core` preflight. Its publication builder still defaults to the historical target. A reviewed target selection in the existing protected publication path must bind the outcome of the new-core preflight before creating an enabled module. The candidate here accepts only new-core. Enabling a real production comparison additionally requires exact-source and runtime binding verification, independent provider readback, owner approval of the exact version and window, and a fresh human UI session. No publication, protected credential use, database operation, or hosted acceptance took place in this exercise.
