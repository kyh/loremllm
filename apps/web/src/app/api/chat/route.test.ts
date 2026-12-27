import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { GET, OPTIONS, POST } from "./route.ts";

const FOREIGN_ORIGIN = "https://evil.loremllm.com";

const lorem = (headers: Record<string, string>) =>
  new Request("https://www.loremllm.com/api/chat", {
    body: JSON.stringify({ count: 1, type: "lorem", units: "words" }),
    headers: { "content-type": "application/json", ...headers },
    method: "POST",
  });

const assertPublicCors = (response: Response) => {
  assert.equal(response.headers.get("access-control-allow-origin"), "*");
  assert.equal(response.headers.get("access-control-allow-credentials"), null);
  assert.equal(
    response.headers.get("access-control-expose-headers"),
    "loremllm-limit, Retry-After",
  );
};

describe("chat endpoint CORS", () => {
  test("answers any origin with a wildcard and never allows credentials", async () => {
    const response = await POST(lorem({ cookie: "session=abc", origin: FOREIGN_ORIGIN }));

    assert.equal(response.status, 200);
    assertPublicCors(response);
    await response.body?.cancel();
  });

  test("answers the preflight, a GET and an error the same way", async () => {
    const invalid = await POST(
      new Request("https://www.loremllm.com/api/chat", {
        body: "not json",
        headers: { origin: FOREIGN_ORIGIN },
        method: "POST",
      }),
    );

    assert.equal(invalid.status, 400);
    assert.match(await invalid.text(), /reference\/errors#invalid-request/u);

    for (const response of [OPTIONS(), GET(), invalid]) {
      assertPublicCors(response);
    }
  });

  test("lets a browser send the JSON body and the documented Authorization header", () => {
    const preflight = OPTIONS();

    assert.equal(preflight.headers.get("access-control-allow-methods"), "POST, OPTIONS");
    assert.equal(
      preflight.headers.get("access-control-allow-headers"),
      "Content-Type, Authorization",
    );
  });
});
