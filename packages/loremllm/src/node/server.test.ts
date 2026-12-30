import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { DefaultChatTransport, readUIMessageStream } from "ai";
import type { UIMessage } from "ai";
import { Client } from "eve/client";
import OpenAI, { APIConnectionError } from "openai";

import { defineMock, error, fault, reasoning, source, text, toolCall } from "../builders.ts";
import type { Scenario } from "../types.ts";
import { startMockServer } from "./server.ts";

const start = async (scenarios: Scenario[]) =>
  await startMockServer([defineMock("support-bot", { model: "gpt-4.1", scenarios })], {
    latency: "none",
  });

const chat = async (url: string, prompt: string) => {
  const transport = new DefaultChatTransport({ api: `${url}/m/support-bot/api/chat` });

  const stream = await transport.sendMessages({
    abortSignal: undefined,
    chatId: "chat-1",
    messageId: undefined,
    messages: [{ id: "1", parts: [{ text: prompt, type: "text" }], role: "user" }],
    trigger: "submit-message",
  });

  let last: UIMessage | undefined;

  for await (const message of readUIMessageStream({ stream, terminateOnError: true })) {
    last = message;
  }

  return last;
};

describe("startMockServer", () => {
  it("streams a resolved tool call into useChat's transport", async () => {
    await using server = await start([
      {
        name: "weather",
        reply: [
          reasoning("Check."),
          toolCall("getWeather", { city: "Lisbon" }, { output: { tempC: 21 } }),
          text("It's 21°C in Lisbon."),
          source({ url: "https://example.com" }),
        ],
      },
    ]);

    const message = await chat(server.url, "Weather?");

    assert.deepEqual(
      message?.parts.map((part) => part.type),
      ["step-start", "reasoning", "tool-getWeather", "step-start", "text", "source-url"],
    );
    const tool = message.parts.find((part) => part.type === "tool-getWeather");
    assert.partialDeepStrictEqual(tool, {
      input: { city: "Lisbon" },
      output: { tempC: 21 },
      state: "output-available",
    });
    assert.partialDeepStrictEqual(message.metadata, { scenario: "weather" });
  });

  it("holds a conversation with eve's client", async () => {
    await using server = await start([
      {
        reply: [toolCall("lookup", { id: "A-1" }, { output: "found" }), text("Found it.")],
        when: { turn: 1 },
      },
      { reply: error(503, { message: "Overloaded" }), when: { turn: 2 } },
    ]);

    const client = new Client({ host: `${server.url}/m/support-bot` });
    const { response: first, session } = await client.sessions.create({ message: "Where is A-1?" });
    const result = await first.result();
    assert.equal(result.message, "Found it.");

    const second = await session.send("And now?");
    const types: string[] = [];

    for await (const event of second) {
      types.push(event.type);
    }

    assert.ok(types.includes("turn.failed"));
  });

  it("drops the connection on a fault", async () => {
    await using server = await start([
      { reply: fault("timeout", { afterMs: 10 }), when: { prompt: "hang" } },
      { reply: [text("one two three"), fault("abort", { afterChunks: 1 })] },
    ]);

    const openai = new OpenAI({
      apiKey: "x",
      baseURL: `${server.url}/m/support-bot/v1`,
      maxRetries: 0,
    });

    const ask = async (prompt: string) =>
      await openai.chat.completions
        .stream({ messages: [{ content: prompt, role: "user" }], model: "m" })
        .finalContent();

    await assert.rejects(ask("hang"), APIConnectionError);
    await assert.rejects(ask("cut"));
  });

  it("delivers what came before the connection dropped", async () => {
    await using server = await start([
      { reply: [text("one two three four"), fault("abort", { afterChunks: 2 })] },
    ]);

    const openai = new OpenAI({
      apiKey: "x",
      baseURL: `${server.url}/m/support-bot/v1`,
      maxRetries: 0,
    });

    const stream = await openai.chat.completions.create({
      messages: [{ content: "Hi", role: "user" }],
      model: "m",
      stream: true,
    });

    const received: string[] = [];

    await assert.rejects(async () => {
      for await (const chunk of stream) {
        received.push(chunk.choices[0]?.delta.content ?? "");
      }
    });

    assert.equal(received.join(""), "one two");
  });

  it("lists its requests, without credentials", async () => {
    await using server = await start([{ reply: text("Hi") }]);
    const url = `${server.url}/m/support-bot/v1/chat/completions`;
    const headers = { authorization: "Bearer secret-key", "content-type": "application/json" };
    await fetch(url, {
      body: JSON.stringify({ messages: [{ content: "Hi", role: "user" }], model: "m" }),
      headers,
      method: "POST",
    });
    const inspected = await fetch(`${server.url}/_inspect/requests`);
    const listed = await inspected.text();
    assert.match(listed, /"mock":"support-bot"/u);
    assert.doesNotMatch(listed, /secret-key/u);

    const missing = await fetch(`${server.url}/m/other/v1/models`);
    const malformed = await fetch(url, { body: "{", method: "POST" });
    assert.deepEqual([missing.status, malformed.status], [404, 400]);

    const preflight = await fetch(url, {
      headers: { "access-control-request-headers": "x-stainless-os" },
      method: "OPTIONS",
    });

    assert.equal(preflight.headers.get("access-control-allow-headers"), "x-stainless-os");
  });
});
