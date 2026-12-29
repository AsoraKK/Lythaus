#!/usr/bin/env bash
set -euo pipefail
# Every run gets new fixture keys and an empty loopback-only PostgreSQL 17 database.
POSTGRES_PASSWORD="$(openssl rand -hex 32)"
export POSTGRES_PASSWORD
database="$(docker run -d --rm -p 127.0.0.1::5432 -e POSTGRES_PASSWORD -e POSTGRES_DB=lythaus_auth_test_member \
  "${POSTGRES_TEST_IMAGE:-postgres@sha256:d74eeac9a635390a49bc21bd49fccd973de707e2a53a76ac49b552b8712ec46f}" \
  -c cluster_name=local-member-xwkb9quljkzd)"
trap 'docker stop "$database" >/dev/null' EXIT
port="$(docker port "$database" 5432/tcp | cut -d: -f2)"
[[ "$port" =~ ^[0-9]+$ ]]
for _ in {1..30}; do
  if docker exec "$database" pg_isready -h 127.0.0.1 -U postgres -d lythaus_auth_test_member >/dev/null; then break; fi
  sleep 1
done
export PLANETSCALE_PG17_TEST_DATABASE_URL="postgresql://postgres:$POSTGRES_PASSWORD@127.0.0.1:$port/lythaus_auth_test_member?sslmode=disable"
unset POSTGRES_PASSWORD
node scripts/ci/validate-planetscale-postgres17.mjs
node --experimental-strip-types --test --test-timeout=120000 scripts/tests/member-release.workerd.mjs
MEMBER_WEB=true node --experimental-strip-types --experimental-test-module-mocks --test --test-timeout=240000 \
  apps/lythaus-public-api/tests/member-access.postgres.mjs
