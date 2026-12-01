import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { ORPCError } from "@orpc/client";

import { shouldRetryQuery } from "./query-retry.ts";

describe("shouldRetryQuery", () => {
  test("never retries an answer the server would repeat", () => {
    for (const code of ["BAD_REQUEST", "UNAUTHORIZED", "FORBIDDEN", "NOT_FOUND", "CONFLICT"]) {
      assert.equal(shouldRetryQuery(0, new ORPCError(code)), false, code);
    }
  });

  test("retries a server fault, a rate limit and a network failure three times", () => {
    const transient = [
      new ORPCError("INTERNAL_SERVER_ERROR"),
      new ORPCError("TOO_MANY_REQUESTS"),
      new ORPCError("SERVICE_UNAVAILABLE"),
      new TypeError("fetch failed"),
    ];

    for (const error of transient) {
      assert.deepEqual(
        [0, 1, 2, 3].map((failureCount) => shouldRetryQuery(failureCount, error)),
        [true, true, true, false],
        error.message,
      );
    }
  });
});
