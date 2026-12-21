import assert from "node:assert/strict";
import { test } from "node:test";
import {
  restorePlan,
  routeForPattern,
} from "../ci/manage-cloudflare-worker-route.mjs";

const pattern = "admin.lythaus.co/api/admin/*";

test("rejects a snapshot that would reconnect the former Admin Worker", () => {
  for (const script of ["lythaus-admin-api-development", "unexpected", null]) {
    assert.throws(() => restorePlan({pattern,script}, null), /unqualified Admin/);
  }
});

test("routeForPattern selects only the configured same-origin route", () => {
  assert.deepEqual(
    routeForPattern(
      [
        { id: "other", pattern: "admin.lythaus.co/*", script: "admin-ui" },
        { id: "admin-api", pattern, script: "lythaus-admin-api-new-core-test" },
      ],
      pattern,
    ),
    { id: "admin-api", pattern, script: "lythaus-admin-api-new-core-test" },
  );
  assert.equal(routeForPattern([], pattern), null);
  assert.throws(
    () => routeForPattern([{ pattern }, { pattern }], pattern),
    /multiple routes/,
  );
});

test("restorePlan returns only the mutation needed to restore the prior route", () => {
  const before = {
    id: "before",
    pattern,
    script: "lythaus-admin-api-new-core-test",
  };
  const current = {
    id: "current",
    pattern,
    script: "lythaus-admin-api-new-core-test",
  };

  assert.deepEqual(restorePlan(null, null), { method: "none" });
  assert.deepEqual(restorePlan(null, current), {
    method: "delete",
    routeId: "current",
  });
  assert.deepEqual(restorePlan(before, null), {
    method: "create",
    body: { pattern, script: "lythaus-admin-api-new-core-test" },
  });
  assert.deepEqual(restorePlan(before, current), {
    method: "update",
    routeId: "current",
    body: { pattern, script: "lythaus-admin-api-new-core-test" },
  });
});
