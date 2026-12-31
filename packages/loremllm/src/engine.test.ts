import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import Anthropic, { APIError as AnthropicError } from "@anthropic-ai/sdk";
import { generateText, Output, stepCountIs, streamText, tool } from "ai";
import OpenAI, {
  APIConnectionTimeoutError,
  BadRequestError,
  InternalServerError,
  NotFoundError,
  RateLimitError,
  UnprocessableEntityError,
  APIError as OpenAIError,
} from "openai";
import { z } from "zod";

import {
  defineMock,
  error,
  fault,
  finish,
  json,
  lorem,
  oneOf,
  reasoning,
  sequence,
  source,
  text,
  toolCall,
  usage,
} from "./builders.ts";
import { createMockEngine } from "./engine.ts";
import { parseJson } from "./json.ts";
import "./mcp/server.ts";
import { MockProblemError } from "./problem.ts";
import type { MockEngineOptions } from "./engine.ts";
import type { MockOptions, Scenario } from "./types.ts";

const ORIGIN = "http://mock.test/m/support-bot";

const engineFor = (
  scenarios: Scenario[],
  options: Omit<MockOptions, "scenarios"> = {},
  engineOptions: MockEngineOptions = {},
) =>
  createMockEngine(defineMock("support-bot", { ...options, scenarios }), {
    latency: "none",
    ...engineOptions,
  });

const clientsFor = (...input: Parameters<typeof engineFor>) => {
  const engine = engineFor(...input);

  return {
    anthropic: new Anthropic({
      apiKey: "test",
      baseURL: ORIGIN,
      fetch: engine.fetch,
      maxRetries: 0,
    }),
    engine,
    openai: new OpenAI({
      apiKey: "test",
      baseURL: `${ORIGIN}/v1`,
      fetch: engine.fetch,
      maxRetries: 0,
    }),
  };
};

const ask = async (openai: OpenAI, prompt: string, headers: Record<string, string> = {}) => {
  const answer = await openai.chat.completions.create(
    { messages: [{ content: prompt, role: "user" }], model: "gpt-4.1" },
    { headers },
  );

  return answer.choices[0]?.message.content;
};

const refundScenarios: Scenario[] = [
  {
    name: "refund",
    reply: toolCall("lookupOrder", { id: "A-1042" }),
    when: { prompt: /refund/iu },
  },
  {
    name: "found",
    reply: ({ toolResults }) => {
      const order = z.object({ total: z.number() }).parse(toolResults.lookupOrder);

      return toolCall("refund", { amount: order.total, id: "A-1042" });
    },
    when: { toolResult: "lookupOrder" },
  },
  {
    name: "refunded",
    reply: text("Done. $48 is on its way back."),
    when: { toolResult: "refund" },
  },
];

const refundTools = () => {
  const refunds: { amount: number; id: string }[] = [];

  return {
    refunds,
    tools: {
      lookupOrder: tool({
        execute: () => ({ status: "delivered", total: 48 }),
        inputSchema: z.object({ id: z.string() }),
      }),
      refund: tool({
        execute: (input) => {
          refunds.push(input);

          return { ok: true };
        },
        inputSchema: z.object({ amount: z.number(), id: z.string() }),
      }),
    },
  };
};

describe("OpenAI Chat Completions", () => {
  it("answers and streams the same text", async () => {
    const { openai } = clientsFor([{ reply: text("Hello there, friend.") }], { model: "gpt-4.1" });
    assert.equal(await ask(openai, "Hi"), "Hello there, friend.");

    const stream = await openai.chat.completions.create({
      messages: [{ content: "Hi", role: "user" }],
      model: "gpt-4.1",
      stream: true,
      stream_options: { include_usage: true },
    });

    const pieces: string[] = [];
    let total = 0;

    for await (const chunk of stream) {
      pieces.push(chunk.choices[0]?.delta.content ?? "");
      total = chunk.usage?.total_tokens ?? total;
    }

    assert.equal(pieces.join(""), "Hello there, friend.");
    assert.ok(pieces.filter((piece) => piece !== "").length >= 3);
    assert.ok(total > 0);
  });

  it("streams parallel tool calls the SDK can assemble", async () => {
    const { openai } = clientsFor([
      {
        reply: [
          toolCall("getWeather", { city: "Lisbon, PT", days: [1, 2] }),
          toolCall("getWeather", { city: 'Porto "Norte"' }),
        ],
      },
    ]);

    const completion = await openai.chat.completions
      .stream({ messages: [{ content: "Weather?", role: "user" }], model: "gpt-4.1" })
      .finalChatCompletion();

    const [choice] = completion.choices;

    assert.equal(choice?.finish_reason, "tool_calls");
    assert.deepEqual(
      choice.message.tool_calls?.map((call) =>
        call.type === "function" ? parseJson(call.function.arguments) : undefined,
      ),
      [{ city: "Lisbon, PT", days: [1, 2] }, { city: 'Porto "Norte"' }],
    );
  });

  it("raises the SDK's own errors", async () => {
    const { openai } = clientsFor([
      { reply: error(429, { message: "Slow down", retryAfter: 2 }), when: { prompt: "rate" } },
      { reply: error(400), when: { prompt: "bad" } },
    ]);

    await assert.rejects(ask(openai, "rate"), (thrown) => {
      assert.ok(thrown instanceof RateLimitError);
      assert.equal(thrown.headers.get("retry-after"), "2");
      assert.match(thrown.message, /Slow down/u);

      return true;
    });
    await assert.rejects(ask(openai, "bad"), BadRequestError);
  });

  it("says which prompt nothing matched", async () => {
    const { engine, openai } = clientsFor([{ reply: text("x"), when: { prompt: "refund" } }]);

    await assert.rejects(ask(openai, "cancel my order"), (thrown) => {
      assert.ok(thrown instanceof NotFoundError);
      assert.match(thrown.message, /cancel my order/u);

      return true;
    });
    assert.equal(engine.requests[0]?.status, 404);
    assert.deepEqual(engine.requests[0].trace[0]?.conditions, [
      { condition: "prompt", passed: false },
    ]);
  });
});

describe("OpenAI Responses", () => {
  it("streams reasoning, cited text and a tool call", async () => {
    const { openai } = clientsFor([
      {
        reply: [
          reasoning("Look it up first."),
          text("Refunds take 30 days."),
          source({ title: "Policy", url: "https://example.com/policy" }),
          toolCall("lookupOrder", { id: "A-1" }),
        ],
      },
    ]);

    const response = await openai.responses
      .stream({ input: "Refund?", model: "gpt-4.1" })
      .finalResponse();

    assert.equal(response.output_text, "Refunds take 30 days.");
    assert.deepEqual(
      response.output.map((item) => item.type),
      ["reasoning", "message", "function_call"],
    );
    const [, message] = response.output;
    const content = message?.type === "message" ? message.content[0] : undefined;
    assert.equal(content?.type === "output_text" ? content.annotations.length : 0, 1);

    const whole = await openai.responses.create({ input: "Refund?", model: "gpt-4.1" });
    assert.deepEqual(
      whole.output.map((item) => item.type),
      response.output.map((item) => item.type),
    );
  });

  it("remembers the conversation behind previous_response_id", async () => {
    const { openai } = clientsFor(refundScenarios);
    const first = await openai.responses.create({ input: "Refund A-1042", model: "gpt-4.1" });
    const call = first.output.find((item) => item.type === "function_call");

    const second = await openai.responses.create({
      input: [
        { call_id: call?.call_id ?? "", output: '{"total":48}', type: "function_call_output" },
      ],
      model: "gpt-4.1",
      previous_response_id: first.id,
    });

    assert.equal(
      second.output[0]?.type === "function_call" ? second.output[0].arguments : "",
      '{"amount":48,"id":"A-1042"}',
    );
    await assert.rejects(
      openai.responses.create({ input: "x", model: "gpt-4.1", previous_response_id: "resp_no" }),
      BadRequestError,
    );
  });

  it("reports a reply cut short", async () => {
    const { openai } = clientsFor([{ reply: [text("The history of"), finish("length")] }]);
    const response = await openai.responses.create({ input: "Essay", model: "gpt-4.1" });

    assert.equal(response.status, "incomplete");
    assert.equal(response.incomplete_details?.reason, "max_output_tokens");
  });
});

describe("OpenAI Embeddings and Models", () => {
  it("gives the same input the same unit vector", async () => {
    const { openai } = clientsFor([], { model: "gpt-4.1" });

    const create = async (input: string[]) => {
      const { data } = await openai.embeddings.create({ input, model: "text-embedding-3-small" });

      return data.map((item) => item.embedding);
    };

    const [one = [], two] = await create(["a", "b"]);
    const [again] = await create(["a"]);

    assert.equal(one.length, 1536);
    assert.deepEqual(one, again);
    assert.notDeepEqual(one, two);
    assert.ok(Math.abs(Math.hypot(...one) - 1) < 0.001);

    const models = await openai.models.list();
    assert.deepEqual(
      models.data.map((model) => model.id),
      ["gpt-4.1"],
    );
  });
});

describe("Anthropic Messages", () => {
  const messages = [{ content: "Refund A-1", role: "user" as const }];

  it("streams what it answers", async () => {
    const { anthropic } = clientsFor([
      {
        reply: [
          reasoning("Think."),
          text("Let me check, one second."),
          toolCall("lookupOrder", { id: "A-1" }),
          usage({ cachedInputTokens: 1000, inputTokens: 1200, outputTokens: 18 }),
        ],
      },
    ]);

    const body = {
      max_tokens: 2048,
      messages,
      model: "claude-sonnet-4-5",
      thinking: { budget_tokens: 1024, type: "enabled" as const },
    };

    const streamed = await anthropic.messages.stream(body).finalMessage();
    const whole = await anthropic.messages.create(body);

    assert.deepEqual(
      streamed.content.map((block) => block.type),
      ["thinking", "text", "tool_use"],
    );
    assert.deepEqual(
      whole.content.map((block) => block.type),
      ["thinking", "text", "tool_use"],
    );
    assert.equal(streamed.stop_reason, "tool_use");
    assert.equal(streamed.usage.cache_read_input_tokens, 1000);
    assert.equal(streamed.usage.input_tokens, 200);
    assert.equal(streamed.usage.output_tokens, 18);

    const { thinking: _thinking, ...plain } = body;
    const quiet = await anthropic.messages.create(plain);
    assert.deepEqual(
      quiet.content.map((block) => block.type),
      ["text", "tool_use"],
    );
  });

  it("raises an overload, and an error inside a stream", async () => {
    const { anthropic, openai } = clientsFor([
      { reply: error(529), when: { prompt: "busy" } },
      { reply: [text("Part one"), error(529)] },
    ]);

    const request = { max_tokens: 10, model: "claude-sonnet-4-5" };

    await assert.rejects(
      anthropic.messages.create({ ...request, messages: [{ content: "busy", role: "user" }] }),
      (thrown) => thrown instanceof AnthropicError && thrown.status === 529,
    );
    await assert.rejects(
      anthropic.messages.stream({ ...request, messages }).finalMessage(),
      /Overloaded/u,
    );
    await assert.rejects(ask(openai, "busy"), (thrown) => {
      assert.ok(thrown instanceof OpenAIError);
      assert.equal(thrown.status, 503);

      return true;
    });
  });

  it("matches a failed tool result, and counts tokens", async () => {
    const { anthropic } = clientsFor([
      { reply: text("It failed."), when: { toolResult: { isError: true, name: "refund" } } },
    ]);

    const conversation: Anthropic.MessageParam[] = [
      ...messages,
      {
        content: [{ id: "toolu_1", input: {}, name: "refund", type: "tool_use" }],
        role: "assistant",
      },
      {
        content: [
          { content: "No such order", is_error: true, tool_use_id: "toolu_1", type: "tool_result" },
        ],
        role: "user",
      },
    ];

    const answer = await anthropic.messages.create({
      max_tokens: 10,
      messages: conversation,
      model: "claude-sonnet-4-5",
    });

    assert.equal(answer.content[0]?.type === "text" ? answer.content[0].text : "", "It failed.");

    const count = await anthropic.messages.countTokens({
      messages: conversation,
      model: "claude-sonnet-4-5",
    });

    assert.ok(count.input_tokens > 3);
  });
});

describe("AI SDK providers", () => {
  const providers = {
    "anthropic messages": (fetch: typeof globalThis.fetch) =>
      createAnthropic({ apiKey: "test", baseURL: `${ORIGIN}/v1`, fetch })("claude-sonnet-4-5"),
    "openai chat": (fetch: typeof globalThis.fetch) =>
      createOpenAI({ apiKey: "test", baseURL: `${ORIGIN}/v1`, fetch }).chat("gpt-4.1"),
    "openai responses": (fetch: typeof globalThis.fetch) =>
      createOpenAI({ apiKey: "test", baseURL: `${ORIGIN}/v1`, fetch })("gpt-4.1"),
  };

  for (const [name, modelFor] of Object.entries(providers)) {
    it(`runs a whole tool loop over ${name}`, async () => {
      const engine = engineFor(refundScenarios);
      const { refunds, tools } = refundTools();

      const input = {
        maxRetries: 0,
        model: modelFor(engine.fetch),
        prompt: "Refund order A-1042",
        stopWhen: stepCountIs(5),
        tools,
      };

      const generated = await generateText(input);
      assert.equal(generated.text, "Done. $48 is on its way back.");
      assert.deepEqual(refunds, [{ amount: 48, id: "A-1042" }]);
      assert.deepEqual(
        engine.requests.map((log) => log.scenario),
        ["refund", "found", "refunded"],
      );

      const streamed = streamText(input);
      assert.equal(await streamed.text, "Done. $48 is on its way back.");
    });

    it(`builds an object from the schema over ${name}`, async () => {
      const engine = engineFor([{ reply: json({ schema: true, values: { currency: "USD" } }) }]);

      const schema = z.object({
        currency: z.string(),
        dueAt: z.iso.datetime(),
        email: z.email(),
        lines: z.array(z.object({ quantity: z.int(), sku: z.string() })),
        status: z.enum(["paid", "due"]),
      });

      const input = {
        maxRetries: 0,
        model: modelFor(engine.fetch),
        output: Output.object({ schema }),
        prompt: "Invoice",
      };

      const first = await generateText(input);
      const second = await generateText(input);

      assert.equal(first.output.currency, "USD");
      assert.deepEqual(first.output, second.output);
    });
  }

  it("refuses a json reply that doesn't fit the schema", async () => {
    const { engine, openai } = clientsFor([{ reply: json({ total: "48" }) }]);

    await assert.rejects(
      openai.chat.completions.create({
        messages: [{ content: "Invoice", role: "user" }],
        model: "gpt-4.1",
        response_format: {
          json_schema: {
            name: "invoice",
            schema: { properties: { total: { type: "number" } }, type: "object" },
          },
          type: "json_schema",
        },
      }),
      UnprocessableEntityError,
    );
    assert.equal(engine.requests[0]?.status, 422);
  });
});

describe("routing", () => {
  const cancel = oneOf([
    { name: "steps", reply: text("steps"), weight: 7 },
    { name: "retention", reply: text("retention"), weight: 2 },
    { name: "escalate", reply: text("escalate"), weight: 1 },
  ]);

  it("draws by weight, and draws the same for the same request", async () => {
    const { engine, openai } = clientsFor([{ name: "cancel", reply: cancel }]);
    const prompts = Array.from({ length: 600 }, (_item, index) => `cancel ${index}`);
    const first = await Promise.all(prompts.map(async (prompt) => await ask(openai, prompt)));
    await engine.reset();
    const second = await Promise.all(prompts.map(async (prompt) => await ask(openai, prompt)));
    const share = (name: string) => first.filter((item) => item === name).length / first.length;

    assert.deepEqual(first, second);
    assert.ok(Math.abs(share("steps") - 0.7) < 0.07, `steps ${share("steps")}`);
    assert.ok(Math.abs(share("retention") - 0.2) < 0.06, `retention ${share("retention")}`);
    assert.ok(Math.abs(share("escalate") - 0.1) < 0.05, `escalate ${share("escalate")}`);
  });

  it("takes a pin, a header and a seed", async () => {
    const pins = new Map([["cancel", "escalate"]]);
    const { openai } = clientsFor([{ name: "cancel", reply: cancel }], {}, { pins });

    assert.equal(await ask(openai, "cancel"), "escalate");
    assert.equal(await ask(openai, "cancel", { "loremllm-result": "retention" }), "retention");
    pins.clear();

    const seeds = Array.from({ length: 40 }, (_item, index) => String(index));

    const drawn = await Promise.all(
      seeds.map(async (seed) => await ask(openai, "cancel", { "loremllm-seed": seed })),
    );

    assert.equal(new Set(drawn).size, 3);
  });

  it("names the scenario and result in the headers", async () => {
    const { openai } = clientsFor([{ name: "cancel", reply: cancel }]);

    const { response } = await openai.chat.completions
      .create(
        { messages: [{ content: "x", role: "user" }], model: "m" },
        { headers: { "loremllm-result": "steps" } },
      )
      .withResponse();

    assert.equal(response.headers.get("loremllm-scenario"), "cancel");
    assert.equal(response.headers.get("loremllm-result"), "steps");
  });

  it("picks the closest scenario by meaning, in any order", async () => {
    const vectors = new Map([
      ["cancel my plan", [1, 0]],
      ["How do I cancel?", [0.95, 0.312]],
      ["How do I pause?", [0.9, 0.436]],
      ["tell me a joke", [0, 1]],
    ]);

    const { openai } = clientsFor(
      [
        { reply: text("pause"), when: { semantic: "How do I pause?" } },
        { reply: text("cancel"), when: { semantic: "How do I cancel?" } },
        { reply: text("fallback") },
      ],
      {},
      {
        embed: async (texts) => await Promise.resolve(texts.map((item) => vectors.get(item) ?? [])),
      },
    );

    assert.equal(await ask(openai, "cancel my plan"), "cancel");
    assert.equal(await ask(openai, "tell me a joke"), "fallback");
  });

  it("matches by meaning from the engine's threshold, unless a scenario sets its own", async () => {
    const vectors = new Map([
      ["can I get reimbursed?", [1, 0]],
      ["asks for their money back", [0.42, 0.9075]],
    ]);

    const embed = async (texts: string[]) =>
      await Promise.resolve(texts.map((item) => vectors.get(item) ?? []));

    const answerFrom = async (options: MockEngineOptions, threshold?: number) => {
      const { openai } = clientsFor(
        [
          {
            reply: text("refund"),
            when: { semantic: { text: "asks for their money back", threshold } },
          },
          { reply: text("fallback") },
        ],
        {},
        { embed, ...options },
      );

      return await ask(openai, "can I get reimbursed?");
    };

    assert.equal(await answerFrom({}), "fallback");
    assert.equal(await answerFrom({ semanticThreshold: 0.4 }), "refund");
    assert.equal(await answerFrom({ semanticThreshold: 0.4 }, 0.6), "fallback");
  });

  it("forces a scenario by header", async () => {
    const { openai } = clientsFor([
      { reply: text("fallback") },
      { name: "outage", reply: error(503) },
    ]);

    await assert.rejects(ask(openai, "x", { "loremllm-scenario": "outage" }), InternalServerError);
    await assert.rejects(ask(openai, "x", { "loremllm-scenario": "nope" }), BadRequestError);
  });
});

describe("conversations", () => {
  it("plays a sequence once per conversation", async () => {
    const { engine, openai } = clientsFor([
      { reply: sequence(error(429), text("OK"), text("Again")), when: { turn: 1 } },
    ]);

    await assert.rejects(ask(openai, "Hello"), RateLimitError);
    assert.equal(await ask(openai, "Hello"), "OK");
    assert.equal(await ask(openai, "Hello"), "Again");
    assert.equal(await ask(openai, "Hello"), "Again");
    await assert.rejects(ask(openai, "Someone else"), RateLimitError);
    await engine.reset();
    await assert.rejects(ask(openai, "Hello"), RateLimitError);
  });

  it("matches system, model, header, tools, anyOf and not", async () => {
    const { openai } = clientsFor([
      { reply: text("system"), when: { system: "pirate" } },
      { reply: text("model"), when: { model: /mini$/u } },
      { reply: text("header"), when: { header: { "X-Case": "a" } } },
      { reply: text("tools"), when: { tools: ["search"] } },
      { reply: text("any"), when: { anyOf: [{ prompt: "one" }, { prompt: "two" }] } },
      { reply: text("not"), when: { not: { prompt: "secret" } } },
    ]);

    const create = async (body: Partial<OpenAI.ChatCompletionCreateParamsNonStreaming>) => {
      const answer = await openai.chat.completions.create({
        messages: [{ content: "secret", role: "user" }],
        model: "gpt",
        ...body,
      });

      return answer.choices[0]?.message.content;
    };

    assert.equal(
      await create({
        messages: [
          { content: "Talk like a pirate", role: "system" },
          { content: "hi", role: "user" },
        ],
      }),
      "system",
    );
    assert.equal(await create({ model: "gpt-mini" }), "model");
    assert.equal(await ask(openai, "secret", { "x-case": "a" }), "header");
    assert.equal(
      await create({ tools: [{ function: { name: "search" }, type: "function" }] }),
      "tools",
    );
    assert.equal(await ask(openai, "secret two"), "any");
    assert.equal(await ask(openai, "hello"), "not");
    await assert.rejects(ask(openai, "secret"), NotFoundError);
  });
});

describe("replies", () => {
  it("fills templates, and keeps the type of a whole one", async () => {
    const { engine, openai } = clientsFor([
      {
        reply: [
          text("You asked: {{lastUserMessage}} ({{turn}}) {{unknown}} {{faker.person.firstName}}"),
          toolCall("find", { city: "{{match.groups.city}}", turn: "{{turn}}" }),
        ],
        when: { prompt: { flags: "i", regex: "weather in (?<city>[a-z]+)" } },
      },
    ]);

    const answer = await ask(openai, "Weather in Lisbon");
    assert.match(answer ?? "", /^You asked: Weather in Lisbon \(1\) \{\{unknown\}\} \p{L}+/u);
    const call = engine.requests[0]?.parts.find((part) => part.type === "tool-call");
    assert.deepEqual(call?.input, { city: "Lisbon", turn: 1 });
  });

  it("gives the same request the same lorem", async () => {
    const { openai } = clientsFor([{ reply: lorem({ sentences: [2, 4] }) }]);
    const answer = await ask(openai, "a");
    assert.ok((answer ?? "").length > 40);
    assert.equal(answer, await ask(openai, "a"));
    assert.notEqual(answer, await ask(openai, "b"));
  });

  it("reports cost only when it has rates", async () => {
    const { engine, openai } = clientsFor(
      [{ reply: [text("Done."), usage({ inputTokens: 1_000_000, outputTokens: 500_000 })] }],
      { pricing: { inputPerMillion: 2, outputPerMillion: 8 } },
    );

    await ask(openai, "x");
    assert.equal(engine.requests[0]?.usage?.cost, 6);
  });
});

const readReport = async (openai: OpenAI) => {
  const stream = await openai.chat.completions.create({
    messages: [{ content: "report", role: "user" }],
    model: "m",
    stream: true,
  });

  let received = "";

  try {
    for await (const chunk of stream) {
      received += chunk.choices[0]?.delta.content ?? "";
    }
  } catch (error_) {
    return { received, thrown: error_ };
  }

  return { received, thrown: undefined };
};

describe("faults", () => {
  it("cuts a stream after some chunks", async () => {
    const { openai } = clientsFor([
      { reply: [text("one two three four five"), fault("abort", { afterChunks: 3 })] },
    ]);

    const { received, thrown } = await readReport(openai);
    assert.equal(received, "one two three");
    assert.ok(thrown instanceof Error);
  });

  it("sends a chunk that isn't JSON", async () => {
    const { openai } = clientsFor([
      { reply: [text("one two three"), fault("malformed", { afterChunks: 1 })] },
    ]);

    const { received, thrown } = await readReport(openai);
    assert.equal(received, "one");
    assert.ok(thrown instanceof SyntaxError);
  });

  it("hangs until the client gives up", async () => {
    const { openai } = clientsFor([{ reply: fault("timeout", { afterMs: 60_000 }) }]);

    await assert.rejects(
      openai.chat.completions.create(
        { messages: [{ content: "slow", role: "user" }], model: "m" },
        { timeout: 20 },
      ),
      APIConnectionTimeoutError,
    );
  });
});

describe("timing", () => {
  it("plans chunks from the settings", async () => {
    const { engine, openai } = clientsFor(
      [{ reply: [text("one two three"), toolCall("go", {})] }],
      { stream: { chunkDelayMs: 5, initialDelayMs: 40, toolDelayMs: 30 } },
      { latency: "real" },
    );

    const stream = await openai.chat.completions.create({
      messages: [{ content: "x", role: "user" }],
      model: "m",
      stream: true,
    });

    const startedAt = performance.now();

    for await (const _chunk of stream) {
      continue;
    }

    assert.ok(performance.now() - startedAt >= 70);
    assert.equal(engine.requests[0]?.chunks.at(-1)?.atMs, 40 + 5 + 5 + 30 + 5);
  });
});

describe("limits a host sets", () => {
  it("runs matching, rendering and chunking through the guard, and reports what it throws", async () => {
    let steps = 0;

    const engine = engineFor(
      [{ reply: text("Hello"), when: { prompt: /hi/u } }],
      {},
      {
        guard: (run) => {
          steps += 1;

          if (steps === 3) {
            throw new MockProblemError("internal", "Too slow.");
          }

          return run();
        },
      },
    );

    const askAgain = async () =>
      await engine.fetch(`${ORIGIN}/v1/chat/completions`, {
        body: JSON.stringify({ messages: [{ content: "hi", role: "user" }], model: "m" }),
        method: "POST",
      });

    const refused = await askAgain();
    assert.equal(refused.status, 500);
    assert.match(await refused.text(), /Too slow/u);
    const answered = await askAgain();
    assert.equal(answered.status, 200);
  });

  it("stops placeholders that grow a reply past the limit", async () => {
    const engine = engineFor(
      [{ reply: [text("{{lastUserMessage}}"), toolCall("a", { all: "{{lastUserMessage}}" })] }],
      {},
      { maxPlaceholderChars: 15 },
    );

    const statusOf = async (content: string) => {
      const response = await engine.fetch(`${ORIGIN}/v1/chat/completions`, {
        body: JSON.stringify({ messages: [{ content, role: "user" }], model: "m" }),
        method: "POST",
      });

      return response.status;
    };

    assert.deepEqual([await statusOf("1234567"), await statusOf("12345678")], [200, 500]);
  });
});
