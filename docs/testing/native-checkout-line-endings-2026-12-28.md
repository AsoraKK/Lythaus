# Native checkout line endings

[Issue #778](https://github.com/AsoraKK/Lythaus/issues/778) reported two failures during the WP004A baseline comparison. Both reproduced on Linux by changing only Git’s checkout line endings. The checkout fix leaves the research branch, release workflows, Worker validators and generated declarations unchanged.

## Reproduction on 28 December 2026

Separate clones used Git 2.52.0, Linux x86-64, npm 11.9.0 and each revision’s lockfile. The original runs used Node 22.23.3. The candidate and additional workflow suites used Node 22.23.4. The two Git modes came from `core.autocrlf=false` and `core.autocrlf=true`, set before the first checkout. This exercised Windows-style checkout conversion on Linux. A native Windows shell was not tested.

| Revision | Checkout | `npm run validate:native-workers` | `npm run test:native-architecture` |
| --- | --- | --- | --- |
| WP004A base `58fb4b6fe879747fca4f59a29fac788f041b4a0e` | LF | Passed | 256 of 256 passed |
| Same base | CRLF | Three declaration failures | 255 of 256 passed |
| Main `54f5b0ebd72dd600832a72b0527a373f5ce4b12e` | LF | Passed | 432 of 432 passed |
| Same main | CRLF | Three declaration failures | 429 of 432 passed |
| Main with this change | LF | Passed | 433 of 433 passed |
| Main with this change | CRLF | Passed | 433 of 433 passed |

Git reported clean checkouts before and after the original runs. The candidate changed only the checkout rules, regression test and this report. No test was skipped. The validator checked four Worker configurations and three generated declarations.

## What failed

- **Generated declarations.** The root dependency range is `^4.169.0` on the main revision above. Its lockfile installed Wrangler 4.169.0. The validator and deployment workflow independently pin Wrangler 4.123.0 for `types --check`. The architecture suite exercises both parsers. The pinned checker splits the file at LF and compares the runtime header exactly, leaving a trailing carriage return on CRLF checkouts. In a disposable Public API fixture, introducing just that one carriage return changed the exit code from 0 to 1. Converting every other line to CRLF while keeping that header LF passed. Tampering with the environment hash on an LF file still failed.
- **Workflow text.** The historical failure at `production-release-governance.test.mjs:329` was the manifest-finalization assertion. Commit `f7e9ebc3` already normalized that read. On the main revision, the waitlist test could no longer locate the PostgreSQL workflow’s literal path filter and two email-lifecycle tests passed carriage returns from the deployment workflow to jq 1.7. Fourteen related test files also exposed seven failures in the billing, privilege, diagnostic and owner-auth workflow checks.

The regression failed before the rule was added. It asks Git to apply checkout filters to indexed files with CRLF conversion enabled, so Linux CI exercises this case. The original freshness checks, jq validation, release assertions and deployment pins remain intact.

## Scope and review

`.github/.gitattributes` keeps `workflows/*.yml` at LF. `apps/.gitattributes` does the same for `lythaus-*/src/worker-configuration.d.ts`, inheriting the root whitespace policy. These two rules fixed both commands in #778 and raised CRLF homepage protection from 54 to 59 of 62 passing tests.

Six exact paths in `apps/.gitattributes` address the remaining three checks. Homepage protection compares multiline waitlist and feedback code from `lythaus-public-api/src/index.ts`. It also hashes the approved marketing manifest, symbol, black and white wordmarks and SVG favicon as raw bytes. On CRLF checkouts, Git had inserted carriage returns into those six files. The extended regression failed before these rules were added. Both checkout modes now match all six original Git blobs and their existing protection pins.

A `git check-attr --all` comparison across all 4,637 tracked paths in both modes showed exactly 93 workflows, four declarations and those six files changed attributes. The root Git settings, source files, generated output, artwork, hash pins and protection checks are unchanged.

The isolated-stage continuity check in `scripts/ci/isolated-control-history.mjs` covers `**/.gitattributes`. Both new files require fresh review and reconciliation before any isolated stage can rely on prior evidence. The release classifier treats the two nested attribute files and the regression test as ambiguous paths. It returns `AUTH_CRITICAL_RELEASE` for all seven components. Both safeguards remain in force.

On full clones, homepage protection passed all 62 tests, the isolated credential switch repair suite passed all nine and the additional marketing checks passed all 36 in both modes.

```bash
node --test apps/marketing-site/tests/homepage-protection.test.mjs scripts/tests/isolated-credential-switch-repair.test.mjs
node --experimental-strip-types --test apps/marketing-site/tests/{brand-assets,homepage-waitlist,four-colour-contract,home-opening-raster,home-opening-state}.test.mjs
```

## Additional check on the reviewed tooling lock

The wider CI test selection exposed a separate CRLF failure in `scripts/tests/app-only-eligibility.test.mjs`. It computed a Git blob ID from the checkout bytes. On the same clean revision, the actual indexed lock ID was `cf5e604ef2643190f0db52304bf5059027f5bcdd` in both modes, while hashing the CRLF bytes produced `c1d4cb4267d74d7f097a08adb8f60f84ec886a68`.

The test now verifies the original pinned index object, the exact bytes Git should check out and the hash after mapping CRLF to LF. It still requires the full-stack lock to fail the app-only eligibility check. No eligibility rule or lock pin changed.

In disposable LF and CRLF clones, applying the actual PostgreSQL lock change from #1252 failed the working-copy check. Staging it failed the pinned index check. After restoring the original file, all 19 eligibility tests passed in both modes.

## Repeat locally

Use a fresh clone for each mode. Set `core.autocrlf` before checkout. Use the desired revision in place of `REVISION` and a local repository path for `SOURCE`.

```sh
git clone --no-checkout --config core.autocrlf=true SOURCE review-crlf
cd review-crlf
git checkout --detach REVISION
npm ci --ignore-scripts --no-audit
git ls-files --eol .github/workflows/production-release.yml apps/lythaus-public-api/src/worker-configuration.d.ts scripts/tests/production-release-governance.test.mjs
npm run validate:native-workers
npm run test:native-architecture
```

Repeat with `core.autocrlf=false` in another directory. On the Linux CRLF clones npm converted the local oasdiff executable’s shebang to LF. The baseline checkouts restored this unrelated file from the index after installation. For the fixed CRLF checkout, both the workflow and declaration should show `w/lf` while the JavaScript test shows `w/crlf`.

The release-contract validator also passed. The following additional test selection passed 126 of 126 in both fixed checkouts, compared with 119 of 126 on the unmodified CRLF checkout.

```bash
node --experimental-strip-types --test --test-concurrency=1 \
  scripts/tests/{cloudflare-billing-diagnostic,app-only-workflow,flutter-sdk-cache,oasdiff-install,workflow-action-pins}.test.mjs \
  scripts/tests/{owner-testing-auth-scope,subject-diagnostic-release-contract,owner-recovery-ci-registration,public-waitlist-cutover}.test.mjs \
  scripts/tests/{jobs-hyperdrive-origin,product-privilege-preflight,product-privilege-grants,planetscale-cutover-identity-preflight,app-only-release-locks}.test.mjs
```
