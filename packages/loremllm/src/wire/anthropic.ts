import { z } from "zod";

import type { Frame, Wire, WireReply } from "../frames.ts";
import { contentParts, splitJson, sse, SSE_HEADERS, writeParts } from "../frames.ts";
import { isString } from "../guards.ts";
import { jsonObject, jsonValue } from "../json.ts";
import type { ParsedRequest } from "../request.ts";
import type { ResolvedPart } from "../resolve.ts";
import { parseBody, textContent, textOf, toolNameOf, toolResult } from "../request.ts";
import type {
  ErrorPart,
  FinishReason,
  JsonObject,
  JsonValue,
  MockMessage,
  StreamChunk,
} from "../types.ts";

const block = z.union([
  z.object({ text: z.string(), type: z.literal("text") }),
  z.object({
    id: z.string(),
    input: jsonValue,
    name: z.string(),
    type: z.literal("tool_use"),
  }),
  z.object({
    content: jsonValue.optional(),
    is_error: z.boolean().optional(),
    tool_use_id: z.string(),
    type: z.literal("tool_result"),
  }),
  z.object({ type: z.string() }),
]);

const outputFormat = z.object({ schema: jsonObject.optional(), type: z.string() }).nullish();

const messagesBody = z.object({
  messages: z
    .array(
      z.object({
        content: z.union([z.string(), z.array(block)]),
        role: z.enum(["assistant", "system", "user"]),
      }),
    )
    .min(1),
  metadata: jsonObject.nullish(),
  model: z.string(),
  output_config: z.object({ format: outputFormat }).nullish(),
  output_format: outputFormat,
  stream: z.boolean().nullish(),
  system: jsonValue.nullish(),
  thinking: z.object({ type: z.string() }).nullish(),
  tool_choice: z.object({ name: z.string().optional(), type: z.string() }).nullish(),
  tools: z.array(z.object({ input_schema: jsonObject.optional(), name: z.string() })).nullish(),
});

const readMessages = (body: z.infer<typeof messagesBody>) => {
  const read: MockMessage[] = [];
  const system = textOf(body.system ?? undefined);

  if (system !== "") {
    read.push({ content: system, role: "system" });
  }

  for (const { content, role } of body.messages) {
    const blocks: z.infer<typeof block>[] = isString(content)
      ? [{ text: content, type: "text" }]
      : content;

    const texts = blocks.flatMap((item) => ("text" in item ? [textContent(item.text)] : []));

    if (role === "system") {
      read.push({ content: texts.map((item) => item.text).join("\n"), role });
    } else if (role === "assistant") {
      const calls = blocks.flatMap((item) =>
        "input" in item
          ? [
              {
                input: item.input,
                toolCallId: item.id,
                toolName: item.name,
                type: "tool-call",
              } as const,
            ]
          : [],
      );

      read.push({ content: [...texts, ...calls], role });
    } else {
      const results = blocks.flatMap((item) => {
        if (!("tool_use_id" in item)) {
          return [];
        }

        const value = Array.isArray(item.content) ? textOf(item.content) : (item.content ?? "");
        const name = toolNameOf(read, item.tool_use_id);

        return [toolResult(item.tool_use_id, name, value, item.is_error === true)];
      });

      if (results.length > 0) {
        read.push({ content: results, role: "tool" });
      }

      if (texts.length > 0 || results.length === 0) {
        read.push({ content: texts, role });
      }
    }
  }

  return read;
};

export const parseMessages = (input: JsonValue) => {
  const body = parseBody(messagesBody, input);
  const format = body.output_config?.format ?? body.output_format ?? undefined;
  const forced = body.tool_choice?.type === "tool" ? body.tool_choice.name : undefined;
  const forcedTool = (body.tools ?? []).find((tool) => tool.name === forced);

  const parsed: ParsedRequest = {
    endpoint: "anthropic-messages",
    messages: readMessages(body),
    metadata: body.metadata ?? {},
    model: body.model,
    schema:
      format === undefined
        ? forcedTool && { name: forcedTool.name, schema: forcedTool.input_schema }
        : { name: undefined, schema: format.schema },
    stream: body.stream === true,
    tools: (body.tools ?? []).map((tool) => tool.name),
  };

  const thinks = body.thinking !== undefined && body.thinking !== null;

  return {
    forcedTool: format === undefined ? forcedTool?.name : undefined,
    parsed,
    thinking: thinks && body.thinking?.type !== "disabled",
  };
};

const STOP = {
  "content-filter": "refusal",
  length: "max_tokens",
  stop: "end_turn",
  "tool-calls": "tool_use",
} satisfies Record<FinishReason, string>;

const ERROR_KINDS = new Map([
  [401, { message: "invalid x-api-key", type: "authentication_error" }],
  [403, { message: "Your API key does not have access to this.", type: "permission_error" }],
  [404, { message: "Not found.", type: "not_found_error" }],
  [413, { message: "Request exceeds the maximum size.", type: "request_too_large" }],
  [429, { message: "This request would exceed your rate limit.", type: "rate_limit_error" }],
  [529, { message: "Overloaded", type: "overloaded_error" }],
]);

const anthropicError = (part: ErrorPart) => {
  const kind =
    ERROR_KINDS.get(part.status) ??
    (part.status >= 500
      ? { message: "Internal server error", type: "api_error" }
      : { message: "Invalid request.", type: "invalid_request_error" });

  return { error: { ...kind, message: part.message ?? kind.message }, type: "error" };
};

const inputUsage = ({ usage }: WireReply) => ({
  cache_creation_input_tokens: 0,
  cache_read_input_tokens: usage.cachedInputTokens,
  input_tokens: Math.max(0, usage.inputTokens - usage.cachedInputTokens),
});

const SIGNATURE = "bG9yZW1sbG0=";

const citation = (part: { title?: string; url: string }) => ({
  cited_text: part.title ?? part.url,
  encrypted_index: "",
  title: part.title ?? null,
  type: "web_search_result_location",
  url: part.url,
});

export interface AnthropicRequestOptions {
  thinking: boolean;
  /** The tool the request forces, which a `json` reply answers through. */
  forcedTool: string | undefined;
}

const visibleParts = (reply: WireReply, options: AnthropicRequestOptions) =>
  reply.parts.flatMap<ResolvedPart>((part) => {
    if (part.type === "reasoning" && !options.thinking) {
      return [];
    }

    if (part.type === "json" && options.forcedTool !== undefined) {
      const input: JsonValue = jsonValue.parse(JSON.parse(part.text));

      return [
        {
          input,
          toolCallId: `toolu_${reply.id}`,
          toolName: options.forcedTool,
          type: "tool-call",
        },
      ];
    }

    return [part];
  });

const envelope = (reply: WireReply, content: JsonObject[], stop: string | null) => ({
  container: null,
  content,
  id: `msg_${reply.id}`,
  model: reply.model,
  role: "assistant",
  stop_details: null,
  stop_reason: stop,
  stop_sequence: null,
  type: "message",
  usage: { ...inputUsage(reply), output_tokens: stop === null ? 1 : reply.usage.outputTokens },
});

const event = (type: string, data: JsonObject, chunk?: StreamChunk) =>
  sse({ type, ...data }, chunk, type);

export const createMessagesWire = (options: AnthropicRequestOptions) => {
  const stopReason = (reply: WireReply) =>
    options.forcedTool !== undefined && reply.parts.some((part) => part.type === "json")
      ? "tool_use"
      : STOP[reply.finishReason];

  const messageFrames = (reply: WireReply) => {
    let index = -1;
    let textOpen = false;

    const start = (contentBlock: JsonObject) => {
      index += 1;

      return event("content_block_start", { content_block: contentBlock, index });
    };

    const delta = (data: JsonObject, chunk?: StreamChunk) =>
      event("content_block_delta", { delta: data, index }, chunk);

    const stop = () => event("content_block_stop", { index });

    const closeText = () => {
      const frames = textOpen ? [stop()] : [];
      textOpen = false;

      return frames;
    };

    const writeText = (pieces: string[]) => {
      const closed = closeText();
      textOpen = true;

      return [
        ...closed,
        start({ citations: null, text: "", type: "text" }),
        ...pieces.map((piece) =>
          delta({ text: piece, type: "text_delta" }, { text: piece, type: "text" }),
        ),
      ];
    };

    return [
      event("message_start", { message: envelope(reply, [], null) }),
      ...writeParts(visibleParts(reply, options), {
        end: () => [
          ...closeText(),
          event("message_delta", {
            delta: {
              container: null,
              stop_details: null,
              stop_reason: stopReason(reply),
              stop_sequence: null,
            },
            usage: { ...inputUsage(reply), output_tokens: reply.usage.outputTokens },
          }),
          event("message_stop", {}),
        ],
        fail: (part) => [sse(anthropicError(part), undefined, "error")],
        write: (part) => {
          switch (part.type) {
            case "json": {
              return writeText(splitJson(part.text));
            }

            case "reasoning": {
              return [
                ...closeText(),
                start({ signature: "", thinking: "", type: "thinking" }),
                ...reply
                  .split(part)
                  .map((piece) =>
                    delta(
                      { thinking: piece, type: "thinking_delta" },
                      { text: piece, type: "reasoning" },
                    ),
                  ),
                delta({ signature: SIGNATURE, type: "signature_delta" }),
                stop(),
              ];
            }

            case "source": {
              return textOpen ? [delta({ citation: citation(part), type: "citations_delta" })] : [];
            }

            case "text": {
              return writeText(reply.split(part));
            }

            case "tool-call": {
              const closed = closeText();

              const opened: Frame = {
                ...start({
                  caller: { type: "direct" },
                  id: part.toolCallId,
                  input: {},
                  name: part.toolName,
                  type: "tool_use",
                }),
                opensTool: true,
              };

              return [
                ...closed,
                opened,
                ...splitJson(JSON.stringify(part.input)).map((piece) =>
                  delta(
                    { partial_json: piece, type: "input_json_delta" },
                    { text: piece, type: "tool-call" },
                  ),
                ),
                stop(),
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

  const messageContent = (reply: WireReply) => {
    const content: JsonObject[] = [];
    let citations: JsonObject[] | undefined;

    for (const part of contentParts(visibleParts(reply, options))) {
      switch (part.type) {
        case "json":
        case "text": {
          citations = [];
          content.push({ citations, text: part.text, type: "text" });
          break;
        }

        case "reasoning": {
          citations = undefined;
          content.push({ signature: SIGNATURE, thinking: part.text, type: "thinking" });
          break;
        }

        case "source": {
          citations?.push(citation(part));
          break;
        }

        case "tool-call": {
          citations = undefined;
          content.push({
            caller: { type: "direct" },
            id: part.toolCallId,
            input: part.input,
            name: part.toolName,
            type: "tool_use",
          });
          break;
        }

        default: {
          break;
        }
      }
    }

    return content;
  };

  const wire: Wire = {
    body: (reply) => envelope(reply, messageContent(reply), stopReason(reply)),
    error: anthropicError,
    frames: messageFrames,
    streamHeaders: SSE_HEADERS,
  };

  return wire;
};
