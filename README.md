# Lythaus

Lythaus is a human-first, public-interest social platform built for genuine human interaction, transparent authorship, accountable moderation, useful feeds, and privacy rights.

## Runtime

Production releases must follow the [New-Core release guard](docs/runbooks/new-core-release-guard.md).
New-Core is the only production and recovery database. [Source retirement](docs/runbooks/retirement/edge-removal.md) completed on 2 January 2027. Public release remains blocked.
Use [corrective staging](docs/runbooks/new-core-release-guard.md#corrective-staging) for code changes on the populated primary.
Keep database traffic fenced until destination qualification and independent acceptance are complete.

Four Cloudflare Workers use six database bindings across five production Hyperdrive pools on New-Core.

- `apps/lythaus-public-api` — public and authenticated product API
- `apps/lythaus-admin-api` — protected administration API
- `apps/lythaus-jobs` — queue consumers and durable background workflows
- `apps/lythaus-auth-acceptance-coordinator` — protected authentication acceptance with a dedicated database identity

Cloudflare R2 stores media, Queues and Workflows run asynchronous work, and Workers AI supports provider-neutral Lythaus Authenticity AI evaluation. Azure was fully deleted on 6 August 2026 and is not a runtime, deployment, recovery, or authentication fallback.

Initial authentication supports Guest and Email only. Guest access is limited to read-only public browsing. Email/password is retained for launch by the owner's 11 October 2026 decision. Google, Apple, World ID, Entra, Azure B2C, and generic OAuth provider selection are outside the launch surface.

Read the [current policy authority](docs/policy/current-policy-authority.md) for
new versus historical appeals, calendar-quarter-end rewards and evidence gates.
Public posting stays withheld until the complete publishing pipeline is validated.
Owner-test deployment and production smoke do not certify production
authentication, detection or publishing; activation is a separate decision.

## Repository

| Path | Purpose |
| --- | --- |
| `lib/`, `test/`, `integration_test/` | Lythaus Flutter application and tests |
| `apps/control-panel/` | React administration and moderation interface |
| `apps/lythaus-public-api/` | Native Cloudflare public API Worker |
| `apps/lythaus-admin-api/` | Native Cloudflare administration Worker |
| `apps/lythaus-jobs/` | Native Cloudflare jobs Worker |
| `apps/marketing-site/` | Public Lythaus site |
| `packages/` | Shared runtime packages, including Authenticity AI |
| `database/planetscale/` | Canonical PostgreSQL schema and forward migrations |
| `infrastructure/cloudflare/` | Approved Cloudflare configuration and scope manifests |
| `api/openapi/` | Canonical OpenAPI source and generated contract |
| `docs/` | Current architecture, policy, runbooks, security, and history |

Historical commits and explicitly historical evidence may retain retired names. Active code, configuration, documentation, artifacts, package metadata, and deployed systems must use Lythaus.

## Local development

Requirements:

- Node.js 22
- npm with the committed root lockfile
- Flutter from `.fvmrc`
- Java 17 for Android and OpenAPI generation
- PostgreSQL 17 for disposable migration validation

```powershell
npm ci --ignore-scripts
flutter pub get
npm run typecheck:native
npm run test:native-architecture
npm run validate:native-workers
npm run validate:planetscale-migrations
flutter analyze
flutter test
```

Copy non-secret placeholders from `.env.example` into an ignored local file. Runtime secrets belong in Cloudflare, PlanetScale, or the relevant GitHub secret store. Never commit secret values.

## API contract

```powershell
npm run openapi:lint
npm run openapi:bundle
npm run openapi:check:bundle
npm run openapi:check:dart
```

The source contract is `api/openapi/openapi.yaml`. Generated Dart code is written to `lib/generated/api_client/` as package `lythaus_api_client`.

## Deployment

`main` is the sole long-lived Git branch and the source of production releases. It
is protected by pull-request review, required CI/security checks, resolved
conversations, linear history, and no force-push or branch-deletion policy.
The canonical `.github/workflows/production-release.yml` workflow accepts an
exact reviewed 40-character SHA and coordinates the marketing, Flutter web,
control-panel, public API, admin API, and jobs deployments. Every child workflow
must refuse deployment when its SHA does not equal current `origin/main`.

`.github/workflows/native-workers-deploy.yml` remains the canonical backend
deployment implementation. `.github/workflows/deploy-marketing.yml` is the
canonical Cloudflare Pages marketing implementation; the control panel and
Flutter web application use their dedicated exact-SHA implementations. The
resulting `.artifacts/release/release-manifest.json` is the authoritative
cross-provider release record and remains blocked until provider evidence is
complete.

Frontend deployments must target approved Lythaus Pages projects and `lythaus.co` domains. No workflow may build, package, upload, or deploy an Azure application.

Read-only GitHub, Cloudflare, PlanetScale, and branch evidence is stored under
`docs/evidence/`; unavailable provider state is recorded as `UNKNOWN/BLOCKED`.

## References

- [Current architecture](docs/architecture/runtime.md)
- [Versioned policy authority](docs/policy/current-policy-authority.md)
- [Firebase mobile purpose and unresolved exception scope](docs/security/firebase-mobile-purpose-inventory.md)
- [Email and guest authentication decision](docs/architecture/email-guest-authentication-adr.md)
- [Azure retirement history](docs/history/azure-retirement-2026-08-06.md)
- [GitHub secret-removal record](docs/security/azure-github-secret-removal-2026-08-06.md)
