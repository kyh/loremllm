import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createMockEngine, parseMock } from "loremllm";

import { openEditor } from "../[mock]/_components/editor-state.ts";
import { MOCK_TEMPLATES } from "./mock-templates.ts";

describe("the templates a new mock can start from", () => {
  for (const [name, { definition, slug }] of Object.entries(MOCK_TEMPLATES)) {
    test(`${name} is a mock that answers`, async () => {
      const engine = createMockEngine(parseMock({ ...definition, slug }), { latency: "none" });

      const response = await engine.fetch("http://mock.internal/v1/chat/completions", {
        body: JSON.stringify({
          messages: [{ content: "Where is my order?", role: "user" }],
          model: "gpt-5",
        }),
        headers: { "content-type": "application/json" },
        method: "POST",
      });

      assert.equal(response.status, 200, await response.text());
    });

    test(`${name} opens as forms, not as JSON`, () => {
      const { scenarios } = openEditor({ ...definition, slug }, 1);

      assert.deepEqual(
        scenarios.map(({ view }) => view),
        parseMock({ ...definition, slug }).scenarios.map(() => "form"),
      );
    });
  }
});
