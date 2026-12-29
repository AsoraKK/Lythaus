#!/usr/bin/env bash
set -euo pipefail

args=(--enforce-lockfile)
if [[ "${BETA_OFFLINE:-false}" == true ]]; then
  args+=(--offline)
fi
flutter pub get "${args[@]}"
flutter analyze --no-pub lib/private_beta.dart lib/private_beta test/private_beta
flutter test --no-pub test/private_beta
out=build/private-beta
flutter build web --release --no-pub --no-web-resources-cdn --no-wasm-dry-run \
  --target lib/private_beta.dart --output "$out"
cp scripts/ci/flutter-service-worker.js "$out/flutter_service_worker.js"
cp scripts/private-beta/headers "$out/_headers"
# Supply the engine's default font family locally to avoid a third-party
# request on Access-protected pages.
node --input-type=module <<'JS'
import {readFileSync,writeFileSync} from 'node:fs';
const path='build/private-beta/assets/FontManifest.json';
const manifest=JSON.parse(readFileSync(path));
if(!manifest.some(f=>f.family==='Roboto')) {
  const {fonts}=manifest.find(f=>f.family==='Manrope');
  manifest.push({family:'Roboto',fonts});
  writeFileSync(path,JSON.stringify(manifest));
}
JS
test -s "$out/_redirects"
grep -Fq '/api/beta/session' "$out/main.dart.js"
grep -Fq '/api/feed/discover' "$out/main.dart.js"
if grep -Eq '/api/(auth|register|signup)|https://api\.lythaus\.co' "$out/main.dart.js"; then
  echo 'Unexpected API in private reader' >&2
  exit 1
fi
