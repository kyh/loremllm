import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { z } from "zod";

import {
  PROBLEM_CONTENT_TYPE,
  problemResponse,
  readProblemDetail,
  typedProblemResponse,
} from "./problem.ts";

describe("problemResponse", () => {
  test("is an RFC 9457 document with the problem content type", async () => {
    const response = problemResponse(404, "Collection not found", { Allow: "POST" });
    assert.equal(response.status, 404);
    assert.equal(response.headers.get("content-type"), PROBLEM_CONTENT_TYPE);
    assert.equal(response.headers.get("allow"), "POST");
    assert.deepEqual(await response.json(), {
      detail: "Collection not found",
      status: 404,
      title: "Not Found",
      type: "about:blank",
    });
  });

  test("falls back to a generic title for unmapped statuses", async () => {
    const body = z.object({ title: z.string() }).parse(await problemResponse(418, "teapot").json());
    assert.equal(body.title, "Error");
  });
});

test("typedProblemResponse links the documented type, whatever host serves it", async () => {
  const response = typedProblemResponse("loremllm-rate-limit", "Try again in 9s.");
  assert.equal(response.status, 429);
  assert.equal(response.headers.get("content-type"), PROBLEM_CONTENT_TYPE);
  assert.deepEqual(await response.json(), {
    detail: "Try again in 9s.",
    status: 429,
    title: "LoremLLM rate limit",
    type: "https://www.loremllm.com/docs/reference/errors#loremllm-rate-limit",
  });
});

describe("readProblemDetail", () => {
  test("extracts detail from a problem document", () => {
    const text = JSON.stringify({ detail: "No match", status: 404, title: "Not Found" });
    assert.equal(readProblemDetail(text), "No match");
  });

  test("passes other text through", () => {
    assert.equal(readProblemDetail("Network error"), "Network error");
    assert.equal(readProblemDetail('{"other":1}'), '{"other":1}');
  });
});
