import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BetterFetchError } from "@better-fetch/fetch";

import { authFailureOf } from "./auth-failure.ts";

describe("authFailureOf", () => {
  it("reads the server's message, not the status code a thrown call carries", () => {
    const thrown = new BetterFetchError(401, "UNAUTHORIZED", {
      code: "USER_NOT_FOUND",
      message: "User not found",
    });

    assert.equal(thrown.message, "UNAUTHORIZED");
    assert.deepEqual(authFailureOf(thrown), { code: "USER_NOT_FOUND", message: "User not found" });
  });

  it("keeps a plain error's message", () => {
    assert.deepEqual(authFailureOf(new Error("Upload failed")), {
      code: undefined,
      message: "Upload failed",
    });
  });

  it("falls back when nothing says what went wrong", () => {
    assert.deepEqual(authFailureOf(new BetterFetchError(500, "Internal Server Error", {})), {
      code: undefined,
      message: "Something went wrong. Try again.",
    });
    assert.equal(
      authFailureOf(new BetterFetchError(500, "", { message: "" })).message,
      "Something went wrong. Try again.",
    );
  });
});
