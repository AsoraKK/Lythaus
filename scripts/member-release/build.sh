#!/usr/bin/env bash
set -euo pipefail
export WRANGLER_SEND_METRICS=false CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV=false
case "$1" in
  workers)
    for worker in public admin jobs; do
      app="lythaus-$worker-api"
      if [[ "$worker" == jobs ]]; then app=lythaus-jobs; fi
      node node_modules/wrangler/bin/wrangler.js deploy "$PWD/scripts/member-release/$worker.mjs" \
        --dry-run --config "apps/$app/wrangler.jsonc" --outdir "$PWD/node_modules/.member-release/$worker"
    done
    ;;
  app)
    args=(--enforce-lockfile)
    if [[ "${OFFLINE:-false}" == true ]]; then args+=(--offline); fi
    flutter pub get "${args[@]}"
    flutter build web --release --no-pub --no-tree-shake-icons --no-web-resources-cdn --no-wasm-dry-run \
      --target lib/main.dart --output build/member-web --dart-define=ENVIRONMENT=production \
      --dart-define=INVITATIONS_ONLY=true --dart-define=TEXT_PUBLISHING=true \
      --dart-define=API_BASE_URL=https://app.lythaus.co/api \
      --dart-define=AUTH_URL=https://app.lythaus.co/api
    ;;
  sites)
    : "${PUBLIC_TURNSTILE_SITE_KEY:?Missing existing site key}"
    VITE_INVITATIONS_ONLY=true npm run build --prefix apps/control-panel
    PUBLIC_API_BASE_URL=https://app.lythaus.co npm run build --prefix apps/marketing-site
    node scripts/member-release/sites.mjs
    ;;
  *) exit 2 ;;
esac
