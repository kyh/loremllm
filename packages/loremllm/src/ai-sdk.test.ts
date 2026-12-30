import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { generateText, readUIMessageStream, stepCountIs, tool } from "ai";
import type { UIMessage } from "ai";
import { z } from "zod";

import "./mcp/server.ts";
import { mockModel, mockTransport } from "./ai-sdk.ts";
import { defineMock, error, reasoning, text, toolCall } from "./builders.ts";
import { createMockEngine } from "./engine.ts";

const weather = defineMock("weather", {
  scenarios: [
    {
      name: "ask",
      reply: toolCall("getWeather", { city: "Lisbon" }),
      when: { prompt: "weather" },
    },
    {
      name: "tell",
      reply: [reasoning("Warm."), text("It's 21°C.")],
      when: { toolResult: { name: "getWeather", output: { tempC: 21 } } },
    },
    { name: "down", reply: error(503), when: { prompt: "fail" } },
    { name: "hello", reply: text("Hello") },
  ],
  stream: { chunkDelayMs: 0, initialDelayMs: 0, toolDelayMs: 0 },
});

const say = (value: string) => {
  const message: UIMessage = {
    id: value,
    parts: [{ text: value, type: "text" }],
    role: "user",
  };

  return message;
};

const send = async (value: string) =>
  await mockTransport(weather).sendMessages({
    abortSignal: undefined,
    chatId: "chat",
    messageId: undefined,
    messages: [say(value)],
    trigger: "submit-message",
  });

describe("mockModel", () => {
  it("runs real tools", async () => {
    const result = await generateText({
      model: mockModel(weather),
      prompt: "What's the weather?",
      stopWhen: stepCountIs(3),
      tools: {
        getWeather: tool({
          execute: () => ({ tempC: 21 }),
          inputSchema: z.object({ city: z.string() }),
        }),
      },
    });

    assert.equal(result.text, "It's 21°C.");
    assert.equal(result.finalStep.reasoningText, "Warm.");
  });

  it("shares an engine, so its requests can be read", async () => {
    const engine = createMockEngine(weather);
    await generateText({ model: mockModel(engine), prompt: "Hi" });
    assert.equal(engine.requests.at(-1)?.scenario, "hello");
  });
});

describe("mockTransport", () => {
  it("streams a message", async () => {
    const texts: string[] = [];

    for await (const message of readUIMessageStream({ stream: await send("Hi") })) {
      texts.push(message.parts.map((part) => (part.type === "text" ? part.text : "")).join(""));
    }

    assert.equal(texts.at(-1), "Hello");
  });

  it("fails as a server would", async () => {
    await assert.rejects(send("fail"));
  });
});
