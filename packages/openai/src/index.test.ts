import assert from "node:assert/strict";
import { it } from "node:test";

import { defineMock, sequence, text, toolCall } from "loremllm";
import OpenAI from "openai";

import { createOpenAIMock } from "./index.ts";

it("answers the OpenAI SDK in process", async () => {
  const mock = createOpenAIMock(
    defineMock("support-bot", {
      scenarios: [
        { name: "refund", reply: toolCall("refund", { id: "A-1042" }), when: { prompt: "refund" } },
        { name: "hello", reply: sequence(text("Hello"), text("Again")) },
      ],
    }),
    { latency: "none" },
  );

  const openai = new OpenAI({ apiKey: "test", fetch: mock.fetch });

  const chat = await openai.chat.completions.create({
    messages: [{ content: "Refund it", role: "user" }],
    model: "gpt-4.1",
  });

  assert.equal(chat.choices[0]?.message.tool_calls?.length, 1);
  assert.equal(mock.requests.at(-1)?.scenario, "refund");

  const ask = async () => {
    const response = await openai.responses.create({ input: "Hi", model: "gpt-4.1" });

    return response.output_text;
  };

  assert.deepEqual([await ask(), await ask()], ["Hello", "Again"]);
  await mock.reset();
  assert.equal(mock.requests.length, 0);
  assert.equal(await ask(), "Hello");
});
