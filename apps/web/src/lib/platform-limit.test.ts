import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { ORPCError } from "@orpc/server";

import { platformLimitHeaders, withPlatformLimitHeaders } from "./platform-limit.ts";

const limited = () => new ORPCError("TOO_MANY_REQUESTS", { data: { retryAfterSeconds: 9 } });

test("names the limit and when to retry, only when a platform limit caused the failure", () => {
  assert.deepEqual(platformLimitHeaders(limited()), {
    "Retry-After": "9",
    "loremllm-limit": "requests-per-minute",
  });
  assert.equal(platformLimitHeaders(new ORPCError("NOT_FOUND")), undefined);
  assert.equal(platformLimitHeaders(new Error("boom")), undefined);
  assert.equal(platformLimitHeaders(undefined), undefined);
});

describe("withPlatformLimitHeaders", () => {
  test("keeps the response and lets a browser read the added headers", async () => {
    const response = withPlatformLimitHeaders(
      Response.json(
        { ok: true },
        { headers: { "access-control-expose-headers": "x-eve-session-id" }, status: 202 },
      ),
      limited(),
    );

    assert.equal(response.status, 202);
    assert.deepEqual(await response.json(), { ok: true });
    assert.equal(response.headers.get("loremllm-limit"), "requests-per-minute");
    assert.equal(response.headers.get("retry-after"), "9");
    assert.equal(
      response.headers.get("access-control-expose-headers"),
      "x-eve-session-id, loremllm-limit, Retry-After",
    );
  });

  test("leaves any other response alone", () => {
    const response = new Response(null, { status: 202 });

    assert.equal(withPlatformLimitHeaders(response, undefined), response);
  });
});
