#!/usr/bin/env bash
set -euo pipefail

cd "$GITHUB_WORKSPACE/candidate"
test "$(git --no-replace-objects rev-parse HEAD)" = 796be6129e0da2dbccd3f285aa7c34c2f201433a
git --no-replace-objects diff --quiet HEAD --
untracked=$(git ls-files --others --directory)
test -z "$untracked"
test "$(node --version)" = v22.23.4
mkdir "$RUNNER_TEMP/new-core-full-admin"

export WRANGLER_SEND_METRICS=false
npm ci --ignore-scripts --no-audit --no-fund
npm --prefix apps/control-panel ci --ignore-scripts --no-audit --no-fund
node scripts/check-npm-audit.js
node scripts/check-npm-audit.js apps/control-panel
npm --prefix apps/control-panel run build
node node_modules/wrangler/bin/wrangler.js deploy apps/lythaus-admin-api/src/control-worker.ts --dry-run \
  --config apps/lythaus-admin-api/wrangler.jsonc --outdir "$RUNNER_TEMP/new-core-full-admin"
node "$GITHUB_WORKSPACE/scripts/ci/isolated-enrollment-stage.mjs" check-module "$RUNNER_TEMP/new-core-full-admin/control-worker.js"
