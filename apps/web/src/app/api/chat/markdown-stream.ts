import type { JSONValue, LanguageModelV3StreamPart } from "@ai-sdk/provider";
import {
  createUIMessageStreamResponse,
  simulateReadableStream,
  streamText,
  toUIMessageStream,
} from "ai";
import { MockLanguageModelV3 } from "ai/test";
import { z } from "zod";

import { parseMarkdownChunks } from "#/lib/markdown-chunks.ts";

const stringValue = z.string();

const splitIntoWords = (text: string) =>
  text.split(/(?<whitespace>\s+)/u).filter((token) => token.length > 0);

const stringifyToolInput = (input: JSONValue | undefined) => {
  const text = stringValue.safeParse(input);

  if (text.success) {
    return text.data;
  }

  try {
    return JSON.stringify(input ?? {});
  } catch (error) {
    console.error("Failed to serialize tool input:", error);

    return "{}";
  }
};

const createStreamChunks = (
  chunks: ReturnType<typeof parseMarkdownChunks>,
  userQuery: string,
  output: string,
) =>
  [
    { id: "text-1", type: "text-start" },
    ...chunks.flatMap<LanguageModelV3StreamPart>((chunk) => {
      if (chunk.type === "text") {
        return splitIntoWords(chunk.text).map((delta) => ({
          delta,
          id: "text-1",
          type: "text-delta",
        }));
      }

      const events: LanguageModelV3StreamPart[] = [
        {
          dynamic: true,
          input: stringifyToolInput(chunk.input),
          providerExecuted: true,
          toolCallId: chunk.toolCallId,
          toolName: chunk.toolName,
          type: "tool-call",
        },
      ];

      if (chunk.state === "output-error") {
        events.push({
          isError: true,
          result: chunk.errorText,
          toolCallId: chunk.toolCallId,
          toolName: chunk.toolName,
          type: "tool-result",
        });
      } else if (chunk.state === "output-available") {
        events.push({
          result: chunk.output,
          toolCallId: chunk.toolCallId,
          toolName: chunk.toolName,
          type: "tool-result",
        });
      }

      return events;
    }),
    { id: "text-1", type: "text-end" },
    {
      finishReason: {
        raw: "stop",
        unified: "stop",
      },
      type: "finish",
      usage: {
        inputTokens: {
          cacheRead: undefined,
          cacheWrite: undefined,
          noCache: undefined,
          total: userQuery.length,
        },
        outputTokens: {
          reasoning: undefined,
          text: output.length,
          total: output.length,
        },
      },
    },
  ] satisfies LanguageModelV3StreamPart[];

const CHUNK_DELAY_MS = 20;

/**
 * Streams `markdown` as one assistant message in the AI SDK's UI message
 * protocol: word by word, with each ```tool fence (YAML body: `input`,
 * `output`, `state`, `errorText`) as a tool call and its result. `prompt`
 * only feeds the reported input-token count; `messageMetadata` rides on the
 * finish part.
 */
export const streamMarkdownResponse = (
  markdown: string,
  options: { prompt?: string; messageMetadata?: Record<string, JSONValue> } = {},
) => {
  const prompt = options.prompt ?? "";
  const chunks = createStreamChunks(parseMarkdownChunks(markdown), prompt, markdown);

  const result = streamText({
    model: new MockLanguageModelV3({
      doStream: async () =>
        await Promise.resolve({
          stream: simulateReadableStream({ chunkDelayInMs: CHUNK_DELAY_MS, chunks }),
        }),
    }),
    prompt,
  });

  return createUIMessageStreamResponse({
    stream: toUIMessageStream({
      messageMetadata: ({ part }) => (part.type === "finish" ? options.messageMetadata : undefined),
      stream: result.stream,
    }),
  });
};
