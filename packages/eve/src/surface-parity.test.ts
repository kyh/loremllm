import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import type { StaticChatTransportInit } from "@loremllm/ai-sdk";
import { StaticChatTransport } from "@loremllm/ai-sdk";
import type { UIDataTypes, UIMessage, UIMessagePart, UITools } from "ai";
import { readUIMessageStream } from "ai";

import type { StaticEveHandlerInit } from "./index.ts";
import { createStaticEveHandler } from "./index.ts";

type Part = UIMessagePart<UIDataTypes, UITools>;

type PartKind<TYPE extends string = Part["type"]> = TYPE extends `tool-${string}`
  ? "tool-*"
  : TYPE extends `data-${string}`
    ? "data-*"
    : TYPE;

interface Gap {
  missing: string;
}

interface PartSupport {
  aiSdk: Gap | "streams";
  eve: Gap | "streams";
  sample: Part;
}

const NOT_IN_EVE = { missing: "eve's protocol has no event for it, so the turn fails" };
const NOT_YET = { missing: "Neither package streams it yet, so both fail rather than drop it" };

const url = "https://mock.test/file.png";

const PARTS = {
  custom: { aiSdk: NOT_YET, eve: NOT_YET, sample: { kind: "mock.note", type: "custom" } },
  "data-*": { aiSdk: "streams", eve: NOT_IN_EVE, sample: { data: { x: 1 }, type: "data-chart" } },
  "dynamic-tool": {
    aiSdk: "streams",
    eve: "streams",
    sample: {
      input: {},
      output: 21,
      state: "output-available",
      toolCallId: "call_1",
      toolName: "getWeather",
      type: "dynamic-tool",
    },
  },
  file: {
    aiSdk: "streams",
    eve: NOT_IN_EVE,
    sample: { mediaType: "image/png", type: "file", url },
  },
  reasoning: {
    aiSdk: "streams",
    eve: "streams",
    sample: { text: "They want the weather.", type: "reasoning" },
  },
  "reasoning-file": {
    aiSdk: NOT_YET,
    eve: NOT_YET,
    sample: { mediaType: "image/png", type: "reasoning-file", url },
  },
  "source-document": {
    aiSdk: "streams",
    eve: NOT_IN_EVE,
    sample: { mediaType: "text/plain", sourceId: "s1", title: "Doc", type: "source-document" },
  },
  "source-url": {
    aiSdk: "streams",
    eve: NOT_IN_EVE,
    sample: { sourceId: "s1", type: "source-url", url },
  },
  "steering-message": {
    aiSdk: "streams",
    eve: NOT_IN_EVE,
    sample: { id: "m1", parts: [], type: "steering-message" },
  },
  "step-start": { aiSdk: "streams", eve: "streams", sample: { type: "step-start" } },
  text: { aiSdk: "streams", eve: "streams", sample: { text: "It's 21°C.", type: "text" } },
  "tool-*": {
    aiSdk: "streams",
    eve: "streams",
    sample: {
      input: {},
      output: 21,
      state: "output-available",
      toolCallId: "call_1",
      type: "tool-getWeather",
    },
  },
} satisfies Record<PartKind, PartSupport>;

const TRANSPORT_OPTIONS = {
  autoChunkReasoning: true,
  autoChunkText: true,
  chunkDelayMs: true,
  mockResponse: true,
} satisfies Record<keyof StaticChatTransportInit<UIMessage>, true>;

const EVE_OPTIONS = {
  ...TRANSPORT_OPTIONS,
  cors: true,
  generateSessionId: true,
  now: true,
  sessionStore: true,
} satisfies Record<keyof StaticEveHandlerInit, true>;

const yielding = (part: Part) =>
  async function* mockResponse() {
    yield await Promise.resolve(part);
  };

const viaAiSdk = async (part: Part) => {
  const transport = new StaticChatTransport({ mockResponse: yielding(part) });

  return await transport.sendMessages({
    abortSignal: undefined,
    chatId: "chat-1",
    messageId: undefined,
    messages: [],
    trigger: "submit-message",
  });
};

const viaEve = async (part: Part) => {
  const handler = createStaticEveHandler({
    generateSessionId: () => "ses-1",
    mockResponse: yielding(part),
  });

  await handler(
    new Request("https://mock.test/eve/v1/session", {
      body: JSON.stringify({ message: "Hi" }),
      method: "POST",
    }),
  );

  const response = await handler(new Request("https://mock.test/eve/v1/session/ses-1/stream"));

  return await response.text();
};

const docsTable = (page: string, heading: string) => {
  const file = new URL(`../../../apps/web/content/docs/${page}.mdx`, import.meta.url);
  const [, body] = readFileSync(file, "utf-8").split(heading);
  assert.ok(body !== undefined, `${page} has no "${heading}"`);

  return (/(?:^\|.*\n)+/mu.exec(body)?.[0] ?? "")
    .trim()
    .split("\n")
    .slice(2)
    .map((row) => row.split("|").slice(1, -1));
};

const codeIn = (cell = "") =>
  [...cell.matchAll(/`(?<code>[^`]+)`/gu)].map((match) => match[1] ?? "");

describe("one mockResponse streams the same parts from both packages, or says why not", () => {
  for (const [kind, support] of Object.entries(PARTS)) {
    test(kind, async () => {
      const { aiSdk, eve, sample }: PartSupport = support;

      const stream = viaAiSdk(sample);

      await (aiSdk === "streams"
        ? assert.doesNotReject(stream)
        : assert.rejects(stream, /does not yet support/u, aiSdk.missing));

      const events = await viaEve(sample);
      assert.equal(events.includes('"type":"turn.completed"'), eve === "streams");
      assert.equal(events.includes('"type":"turn.failed"'), eve !== "streams");
    });
  }

  test("a tool part without a toolName gets the same name from both", async () => {
    const { sample } = PARTS["tool-*"];
    const messages = readUIMessageStream({ stream: await viaAiSdk(sample) });
    const types: string[] = [];

    for await (const message of messages) {
      types.push(...message.parts.map((part) => part.type));
    }

    assert.ok(types.includes("tool-getWeather"), types.join(", "));

    const events = await viaEve(sample);
    assert.ok(events.includes('"toolName":"getWeather"'));
  });
});

const answer = (offer: PartSupport["eve"]) => (offer === "streams" ? "Yes" : "No");

const documentedOptions = (page: string) =>
  docsTable(page, "## Options")
    .flatMap(([option]) => codeIn(option))
    .toSorted();

describe("the package docs match the packages", () => {
  test("the parts table says what each package streams", () => {
    const documented = docsTable("packages/index", "Some parts only exist on one side:").flatMap(
      ([parts, aiSdk = "", eve = ""]) =>
        codeIn(parts).map((kind) => `${kind}: ${aiSdk.trim()}, ${eve.trim()}`),
    );

    const actual = Object.entries(PARTS)
      .map(([kind, { aiSdk, eve }]) => `${kind}: ${answer(aiSdk)}, ${answer(eve)}`)
      .filter((row) => row.includes("Yes"));

    assert.deepEqual(documented.toSorted(), actual.toSorted());
  });

  test("the option tables list every option, and no other", () => {
    assert.deepEqual(
      documentedOptions("packages/ai-sdk"),
      Object.keys(TRANSPORT_OPTIONS).toSorted(),
    );
    assert.deepEqual(documentedOptions("packages/eve"), Object.keys(EVE_OPTIONS).toSorted());
  });
});
