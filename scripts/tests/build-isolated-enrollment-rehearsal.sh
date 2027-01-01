#!/usr/bin/env bash
set -euo pipefail

cd "$GITHUB_WORKSPACE/candidate"
test "$(git --no-replace-objects rev-parse HEAD)" = 796be6129e0da2dbccd3f285aa7c34c2f201433a
test -z "$(git status --porcelain)"
test "$(node --version)" = v22.23.4

# Rebuild the historical Worker with audited dependencies for the local
# signed-session rehearsal. verifyStageContinuity still uses the original
# provider receipt and source; this checkout cannot stage a new version.
git apply --index --unidiff-zero "$GITHUB_WORKSPACE/scripts/tests/fixtures/sealed-admin-audited-dependencies.patch"
rebuild_tree=$(git --no-replace-objects write-tree)
test "$rebuild_tree" = 31274273bf5520bae0b8a49341b492620a80830b
git apply --index --unidiff-zero "$GITHUB_WORKSPACE/scripts/tests/fixtures/sealed-admin-ws-audit.patch"
rebuild_tree=$(git --no-replace-objects write-tree)
test "$rebuild_tree" = c4afcdd550f14725848841b3d7ad1731e34b825f
git apply --index --unidiff-zero "$GITHUB_WORKSPACE/scripts/tests/fixtures/sealed-admin-vite-audit.patch"
rebuild_tree=$(git --no-replace-objects write-tree)
test "$rebuild_tree" = e02e3b5482e9d74739de003cd9a72eb3778130aa
git apply --index --unidiff-zero "$GITHUB_WORKSPACE/scripts/tests/fixtures/sealed-admin-axios-audit.patch"
rebuild_tree=$(git --no-replace-objects write-tree)
test "$rebuild_tree" = 1e4879789df094f85ad10d372a751e058eb0d539
git apply --index --unidiff-zero "$GITHUB_WORKSPACE/scripts/tests/fixtures/sealed-admin-parser-audit.patch"
rebuild_tree=$(git --no-replace-objects write-tree)
test "$rebuild_tree" = e58ea1bd547f7ae8f15b2abb13618664ea24e8f9
git apply --index --unidiff-zero "$GITHUB_WORKSPACE/scripts/tests/fixtures/sealed-admin-ws-yaml-audit.patch"
rebuild_tree=$(git --no-replace-objects write-tree)
test "$rebuild_tree" = 1f806fbb810403053b143af897707e36b0999a9a
echo "Audited rehearsal tree: $rebuild_tree"

mkdir "$RUNNER_TEMP/new-core-full-admin"
export WRANGLER_SEND_METRICS=false
npm ci --ignore-scripts --no-audit --no-fund
npm --prefix apps/control-panel ci --ignore-scripts --no-audit --no-fund
node scripts/check-npm-audit.js
node scripts/check-npm-audit.js apps/control-panel
npm --prefix apps/control-panel run build
node node_modules/wrangler/bin/wrangler.js deploy apps/lythaus-admin-api/src/control-worker.ts --dry-run \
  --config apps/lythaus-admin-api/wrangler.jsonc --outdir "$RUNNER_TEMP/new-core-full-admin"
module_receipt=$(node "$GITHUB_WORKSPACE/scripts/ci/isolated-enrollment-stage.mjs" check-module \
  "$RUNNER_TEMP/new-core-full-admin/control-worker.js")
test -n "$module_receipt"
printf '%s\n' "$module_receipt"
