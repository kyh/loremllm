import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { OtpEvent, OtpState } from "./otp-input-machine.ts";
import { initialOtpState, isOtpComplete, otpReducer } from "./otp-input-machine.ts";

const run = (events: OtpEvent[], from: OtpState = initialOtpState("")) => {
  let state = from;

  for (const event of events) {
    state = otpReducer(state, event);
  }

  return state;
};

describe("otpReducer", () => {
  test("is complete only when idle with every cell filled", () => {
    assert.equal(isOtpComplete(run([{ type: "change", value: "123" }]), 4), false);
    assert.equal(isOtpComplete(run([{ type: "change", value: "1234" }]), 4), true);
    assert.equal(
      isOtpComplete(run([{ type: "change", value: "1234" }, { type: "submit" }]), 4),
      false,
    );
  });

  test("locks the value while verifying", () => {
    const state = run([
      { type: "change", value: "1234" },
      { type: "submit" },
      { type: "change", value: "12" },
    ]);

    assert.deepEqual(state, { phase: "verifying", value: "1234" });
  });

  test("accepts the typed value, or the canonical one verify returns", () => {
    const typed = [{ type: "change", value: "abcd" }, { type: "submit" }] satisfies OtpEvent[];

    assert.deepEqual(run([...typed, { result: true, type: "settle" }]), {
      accepted: "abcd",
      phase: "success",
      value: "abcd",
    });
    assert.deepEqual(run([...typed, { result: "ABCD", type: "settle" }]), {
      accepted: "ABCD",
      phase: "success",
      value: "abcd",
    });
  });

  test("a rejected code shows the error, then reset clears it", () => {
    const rejected = run([
      { type: "change", value: "1234" },
      { type: "submit" },
      { result: false, type: "settle" },
    ]);

    assert.deepEqual(rejected, { phase: "error", value: "1234" });
    assert.deepEqual(otpReducer(rejected, { type: "change", value: "9" }), rejected);
    assert.deepEqual(otpReducer(rejected, { type: "reset" }), { phase: "idle", value: "" });
  });

  test("ignores a settle that arrives outside verifying", () => {
    const idle = initialOtpState("12");

    assert.equal(otpReducer(idle, { result: true, type: "settle" }), idle);
  });
});
