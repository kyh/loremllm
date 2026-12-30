import assert from "node:assert/strict";
import { it } from "node:test";

import Anthropic from "@anthropic-ai/sdk";
import { defineMock, sequence, text, toolCall } from "loremllm";

import { createAnthropicMock } from "./index.ts";

it("answers the Anthropic SDK in process", async () => {
  const mock = createAnthropicMock(
    defineMock("support-bot", {
      scenarios: [
        { name: "refund", reply: toolCall("refund", { id: "A-1042" }), when: { prompt: "refund" } },
        { name: "hello", reply: sequence(text("Hello"), text("Again")) },
      ],
    }),
    { latency: "none" },
  );

  const anthropic = new Anthropic({ apiKey: "test", fetch: mock.fetch });

  const ask = async (content: string) => {
    const message = await anthropic.messages
      .stream({ max_tokens: 100, messages: [{ content, role: "user" }], model: "claude-opus-5-6" })
      .finalMessage();

    return message.content.map((block) => (block.type === "text" ? block.text : block.type));
  };

  assert.deepEqual(await ask("Refund it"), ["tool_use"]);
  assert.equal(mock.requests.at(-1)?.scenario, "refund");
  assert.deepEqual([await ask("Hi"), await ask("Hi")], [["Hello"], ["Again"]]);
  await mock.reset();
  assert.equal(mock.requests.length, 0);
  assert.deepEqual(await ask("Hi"), ["Hello"]);
});
