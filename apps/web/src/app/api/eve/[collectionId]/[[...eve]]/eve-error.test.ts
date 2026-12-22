import assert from "node:assert/strict";
import { test } from "node:test";
import { EveTurnError } from "@loremllm/eve";
import { ORPCError } from "@orpc/server";

import { toEveTurnError } from "./eve-error.ts";

test("gives each match failure its own code and keeps its message", () => {
  const codes = (["NOT_FOUND", "FORBIDDEN", "TOO_MANY_REQUESTS"] as const).map((code) => {
    const error = toEveTurnError(new ORPCError(code, { message: `why ${code}` }));

    assert.ok(error instanceof EveTurnError);
    assert.equal(error.message, `why ${code}`);

    return error.code;
  });

  assert.deepEqual(codes, ["NO_SCENARIO_MATCHED", "FORBIDDEN", "LOREMLLM_RATE_LIMIT"]);
});

test("passes any other failure through", () => {
  const internal = new ORPCError("INTERNAL_SERVER_ERROR", { message: "embedding failed" });
  const unknown = new Error("boom");

  assert.equal(toEveTurnError(internal), internal);
  assert.equal(toEveTurnError(unknown), unknown);
});
