import { z } from "zod";

import type { Frame, Wire, WireReply } from "../frames.ts";
import { contentParts, splitJson, sse, SSE_HEADERS, writeParts } from "../frames.ts";
import { defined, jsonObject, jsonValue } from "../json.ts";
import type { ParsedRequest } from "../request.ts";
import {
  parseArguments,
  parseBody,
  textContent,
  textOf,
  toolNameOf,
  toolResult,
} from "../request.ts";
import type { FinishReason, JsonObject, JsonValue, MockMessage, StreamChunk } from "../types.ts";
import { openAIError } from "./openai-shared.ts";

const content = jsonValue.nullish();

const functionCall = z.object({ arguments: z.string().default("{}"), name: z.string() });

const message = z.discriminatedUnion("role", [
  z.object({ content, role: z.literal("system") }),
  z.object({ content, role: z.literal("developer") }),
  z.object({ content, role: z.literal("user") }),
  z.object({
    content,
    role: z.literal("assistant"),
    tool_calls: z.array(z.object({ function: functionCall.optional(), id: z.string() })).nullish(),
  }),
  z.object({ content, role: z.literal("tool"), tool_call_id: z.string() }),
]);

const chatBody = z.object({
  messages: z.array(message).min(1),
  metadata: jsonObject.nullish(),
  model: z.string(),
  response_format: z
    .object({
      json_schema: z
        .object({ name: z.string().optional(), schema: jsonObject.optional() })
        .optional(),
      type: z.string(),
    })
    .nullish(),
  stream: z.boolean().nullish(),
  stream_options: z.object({ include_usage: z.boolean().optional() }).nullish(),
  tools: z.array(z.object({ function: z.object({ name: z.string() }).optional() })).nullish(),
});

const readMessages = (messages: z.infer<typeof chatBody>["messages"]) => {
  const read: MockMessage[] = [];

  for (const item of messages) {
    const text = textOf(item.content ?? undefined);

    switch (item.role) {
      case "assistant": {
        read.push({
          content: [
            ...(text === "" ? [] : [textContent(text)]),
            ...(item.tool_calls ?? []).map(
              (call) =>
                ({
                  input: parseArguments(call.function?.arguments ?? "{}"),
                  toolCallId: call.id,
                  toolName: call.function?.name ?? "tool",
                  type: "tool-call",
                }) as const,
            ),
          ],
          role: "assistant",
        });
        break;
      }

      case "tool": {
        read.push({
          content: [toolResult(item.tool_call_id, toolNameOf(read, item.tool_call_id), text)],
          role: "tool",
        });
        break;
      }

      case "user": {
        read.push({ content: [textContent(text)], role: "user" });
        break;
      }

      case "developer":
      case "system": {
        read.push({ content: text, role: "system" });
        break;
      }

      default: {
        break;
      }
    }
  }

  return read;
};

export const parseChat = (input: JsonValue) => {
  const body = parseBody(chatBody, input);
  const format = body.response_format;

  const parsed: ParsedRequest = {
    endpoint: "openai-chat",
    messages: readMessages(body.messages),
    metadata: body.metadata ?? {},
    model: body.model,
    schema:
      format === undefined || format === null || format.type === "text"
        ? undefined
        : { name: format.json_schema?.name, schema: format.json_schema?.schema },
    stream: body.stream === true,
    tools: (body.tools ?? []).flatMap((tool) => tool.function?.name ?? []),
  };

  return { includeUsage: body.stream_options?.include_usage === true, parsed };
};

const FINISH = {
  "content-filter": "content_filter",
  length: "length",
  stop: "stop",
  "tool-calls": "tool_calls",
} satisfies Record<FinishReason, string>;

const usageOf = ({ usage }: WireReply) => ({
  completion_tokens: usage.outputTokens,
  completion_tokens_details: { reasoning_tokens: usage.reasoningTokens },
  prompt_tokens: usage.inputTokens,
  prompt_tokens_details: { cached_tokens: usage.cachedInputTokens },
  total_tokens: usage.inputTokens + usage.outputTokens,
});

const chatFrames = (reply: WireReply, includeUsage: boolean) => {
  let calls = 0;

  const chunk = (delta: JsonObject, finishReason: string | null = null, streamed?: StreamChunk) =>
    sse(
      {
        choices: [{ delta, finish_reason: finishReason, index: 0, logprobs: null }],
        created: reply.createdAt,
        id: `chatcmpl-${reply.id}`,
        model: reply.model,
        object: "chat.completion.chunk",
        ...defined({ usage: includeUsage ? null : undefined }),
      },
      streamed,
    );

  const textFrames = (pieces: string[]) =>
    pieces.map((piece) => chunk({ content: piece }, null, { text: piece, type: "text" }));

  return [
    chunk({ content: "", refusal: null, role: "assistant" }),
    ...writeParts(reply.parts, {
      end: () => {
        const frames: Frame[] = [chunk({}, FINISH[reply.finishReason])];

        if (includeUsage) {
          frames.push(
            sse({
              choices: [],
              created: reply.createdAt,
              id: `chatcmpl-${reply.id}`,
              model: reply.model,
              object: "chat.completion.chunk",
              usage: usageOf(reply),
            }),
          );
        }

        return [...frames, { data: "data: [DONE]\n\n", kind: "data" }];
      },
      fail: (part) => [sse(openAIError(part))],
      write: (part) => {
        switch (part.type) {
          case "text": {
            return textFrames(reply.split(part));
          }

          case "json": {
            return textFrames(splitJson(part.text));
          }

          case "tool-call": {
            const index = calls;
            calls += 1;

            return [
              {
                ...chunk({
                  tool_calls: [
                    {
                      function: { arguments: "", name: part.toolName },
                      id: part.toolCallId,
                      index,
                      type: "function",
                    },
                  ],
                }),
                opensTool: true,
              },
              ...splitJson(JSON.stringify(part.input)).map((piece) =>
                chunk({ tool_calls: [{ function: { arguments: piece }, index }] }, null, {
                  text: piece,
                  type: "tool-call",
                }),
              ),
            ];
          }

          default: {
            return [];
          }
        }
      },
    }),
  ];
};

export const createChatWire = (includeUsage: boolean) => {
  const wire: Wire = {
    body: (reply) => {
      const parts = contentParts(reply.parts);

      const calls = parts.flatMap((part) =>
        part.type === "tool-call"
          ? [
              {
                function: { arguments: JSON.stringify(part.input), name: part.toolName },
                id: part.toolCallId,
                type: "function",
              },
            ]
          : [],
      );

      const text = parts
        .map((part) => (part.type === "text" || part.type === "json" ? part.text : ""))
        .join("");

      return {
        choices: [
          {
            finish_reason: FINISH[reply.finishReason],
            index: 0,
            logprobs: null,
            message: {
              annotations: [],
              content: text === "" ? null : text,
              refusal: null,
              role: "assistant",
              ...defined({ tool_calls: calls.length === 0 ? undefined : calls }),
            },
          },
        ],
        created: reply.createdAt,
        id: `chatcmpl-${reply.id}`,
        model: reply.model,
        object: "chat.completion",
        usage: usageOf(reply),
      };
    },
    error: openAIError,
    frames: (reply) => chatFrames(reply, includeUsage),
    streamHeaders: SSE_HEADERS,
  };

  return wire;
};
