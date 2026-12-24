import assert from "node:assert/strict";
import { test } from "node:test";
import { ORPCError } from "@orpc/server";

import { matchFailureType } from "./best-match.ts";

test("names each failure a caller can act on by its documented type", () => {
  const types = [
    new ORPCError("NOT_FOUND", { data: { missing: "collection" } }),
    new ORPCError("NOT_FOUND"),
    new ORPCError("FORBIDDEN"),
    new ORPCError("TOO_MANY_REQUESTS"),
    new ORPCError("BAD_REQUEST"),
  ].map((error) => matchFailureType(error));

  assert.deepEqual(types, [
    "mock-not-found",
    "no-scenario-matched",
    "forbidden",
    "loremllm-rate-limit",
    "invalid-request",
  ]);
});

test("leaves every other failure unnamed", () => {
  assert.equal(matchFailureType(new ORPCError("INTERNAL_SERVER_ERROR")), undefined);
  assert.equal(matchFailureType(new Error("boom")), undefined);
});
