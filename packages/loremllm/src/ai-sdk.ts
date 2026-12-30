import { createOpenAI } from "@ai-sdk/openai";
import { DefaultChatTransport } from "ai";
import type { UIMessage } from "ai";

import type { MockEngine } from "./engine.ts";
import { createMockEngine } from "./engine.ts";
import type { Mock } from "./types.ts";

/** What a model or transport can run on. Pass an engine to set its options or read its requests. */
export type MockSource = Mock | Pick<MockEngine, "fetch">;

const ORIGIN = "http://mock.test";

const fetchOf = (source: MockSource) =>
  "fetch" in source ? source.fetch : createMockEngine(source).fetch;

/** The AI SDK model `mockModel` returns. */
export type MockModel = ReturnType<ReturnType<typeof createOpenAI>["responses"]>;

/** A mock as an AI SDK language model, for `generateText`, `streamText` and agents. */
export const mockModel: (source: MockSource) => MockModel = (source) =>
  createOpenAI({
    apiKey: "mock",
    baseURL: `${ORIGIN}/v1`,
    fetch: fetchOf(source),
  }).responses("loremllm-1");

/** A mock as a chat transport, for `useChat`. It runs where the component does, with no server. */
export const mockTransport = <MESSAGE extends UIMessage = UIMessage>(source: MockSource) =>
  new DefaultChatTransport<MESSAGE>({ api: `${ORIGIN}/api/chat`, fetch: fetchOf(source) });
