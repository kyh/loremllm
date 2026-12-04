import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { AuthFlow, AuthFlowEvent } from "./auth-flow.ts";
import { authFlowReducer, initialAuthFlow } from "./auth-flow.ts";

const run = (events: AuthFlowEvent[]) => {
  let flow: AuthFlow = initialAuthFlow;

  for (const event of events) {
    flow = authFlowReducer(flow, event);
  }

  return flow;
};

describe("authFlowReducer", () => {
  test("a sent code moves to the code step for that email", () => {
    assert.deepEqual(run([{ email: "a@b.co", type: "code-sent" }]), {
      email: "a@b.co",
      resend: "idle",
      step: "code",
    });
  });

  test("tracks a resend on the code step", () => {
    const sent = { email: "a@b.co", type: "code-sent" } satisfies AuthFlowEvent;

    assert.deepEqual(run([sent, { type: "resend-started" }]), {
      email: "a@b.co",
      resend: "sending",
      step: "code",
    });
    assert.deepEqual(run([sent, { type: "resend-started" }, { type: "resend-settled" }]), {
      email: "a@b.co",
      resend: "idle",
      step: "code",
    });
  });

  test("going back drops the email and any request in flight", () => {
    assert.deepEqual(
      run([{ email: "a@b.co", type: "code-sent" }, { type: "resend-started" }, { type: "back" }]),
      initialAuthFlow,
    );
  });

  test("a Github redirect only runs from the method step", () => {
    assert.deepEqual(run([{ type: "github-started" }]), {
      github: "redirecting",
      step: "method",
    });
    assert.deepEqual(
      run([{ type: "github-started" }, { type: "github-settled" }]),
      initialAuthFlow,
    );
    assert.deepEqual(run([{ email: "a@b.co", type: "code-sent" }, { type: "github-started" }]), {
      email: "a@b.co",
      resend: "idle",
      step: "code",
    });
  });

  test("a resend that settles after going back is ignored", () => {
    assert.deepEqual(
      run([{ email: "a@b.co", type: "code-sent" }, { type: "back" }, { type: "resend-settled" }]),
      initialAuthFlow,
    );
  });
});
