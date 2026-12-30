import type { RecordedResponse } from "@loremllm/record";
import { z } from "zod";

import { defined, isJsonObject, jsonValue, parseJson } from "../json.ts";
import { parseArguments } from "../request.ts";
import type { FinishReason, JsonValue, ReplyPart, Usage } from "../types.ts";

const count = z.number().nullish();

const eventData = (data: string) => {
  const lines = data
    .split(/\r?\n/u)
    .flatMap((line) => (line.startsWith("data:") ? [line.slice("data:".length).trimStart()] : []));

  return parseJson(lines.join("\n"));
};

const eventValues = (content: RecordedResponse["content"]) =>
  content.type === "events"
    ? content.events.flatMap(({ data }) => {
        const value = eventData(data);

        return value === undefined ? [] : [value];
      })
    : [];

const usagePart = (usage: Record<keyof Usage, number | null | undefined>) => {
  const stated = defined({
    cachedInputTokens:
      usage.cachedInputTokens === 0 ? undefined : (usage.cachedInputTokens ?? undefined),
    inputTokens: usage.inputTokens ?? undefined,
    outputTokens: usage.outputTokens ?? undefined,
    reasoningTokens: usage.reasoningTokens === 0 ? undefined : (usage.reasoningTokens ?? undefined),
  });

  const parts: ReplyPart[] = Object.keys(stated).length === 0 ? [] : [{ ...stated, type: "usage" }];

  return parts;
};

const textParts = (type: "reasoning" | "text", text: string) => {
  const parts: ReplyPart[] = text === "" ? [] : [{ text, type }];

  return parts;
};

const callPart = (toolCallId: string, toolName: string, input: JsonValue) => {
  const parts: ReplyPart[] = [{ input, toolCallId, toolName, type: "tool-call" }];

  return parts;
};

const finishParts = (reasons: Map<string, FinishReason>, stated: string | null | undefined) => {
  const reason = reasons.get(stated ?? "");
  const parts: ReplyPart[] = reason === undefined ? [] : [{ reason, type: "finish" }];

  return parts;
};

const written = z
  .string()
  .nullish()
  .transform((value) => value ?? "");

const chatMessage = z.object({
  content: written,
  reasoning: written,
  reasoning_content: written,
  tool_calls: z
    .array(
      z.object({
        function: z
          .object({ arguments: written, name: written })
          .default({ arguments: "", name: "" }),
        id: written,
        index: z.number().optional(),
      }),
    )
    .nullish(),
});

const chatUsage = z
  .object({
    completion_tokens: count,
    completion_tokens_details: z.object({ reasoning_tokens: count }).nullish(),
    prompt_tokens: count,
    prompt_tokens_details: z.object({ cached_tokens: count }).nullish(),
  })
  .transform((usage) =>
    usagePart({
      cachedInputTokens: usage.prompt_tokens_details?.cached_tokens,
      inputTokens: usage.prompt_tokens,
      outputTokens: usage.completion_tokens,
      reasoningTokens: usage.completion_tokens_details?.reasoning_tokens,
    }),
  );

const chatReply = z.object({
  choices: z.array(
    z.object({
      delta: chatMessage.nullish(),
      finish_reason: z.string().nullish(),
      index: z.number().default(0),
      message: chatMessage.nullish(),
    }),
  ),
  usage: chatUsage.nullish(),
});

const CHAT_FINISH = new Map<string, FinishReason>([
  ["content_filter", "content-filter"],
  ["length", "length"],
]);

const joinCalls = (messages: z.infer<typeof chatMessage>[]) => {
  const calls = new Map<number, { id: string; input: string; name: string }>();

  for (const message of messages) {
    for (const [place, call] of (message.tool_calls ?? []).entries()) {
      const index = call.index ?? place;
      const known = calls.get(index) ?? { id: "", input: "", name: "" };

      calls.set(index, {
        id: known.id === "" ? call.id : known.id,
        input: known.input + call.function.arguments,
        name: known.name + call.function.name,
      });
    }
  }

  return [...calls.values()];
};

const readChat = (values: JsonValue[]) => {
  const chunks = values.flatMap((value) => chatReply.safeParse(value).data ?? []);

  const choices = chunks.flatMap((chunk) => chunk.choices.find(({ index }) => index === 0) ?? []);
  const messages = choices.flatMap((choice) => choice.delta ?? choice.message ?? []);

  return [
    ...textParts(
      "reasoning",
      messages
        .map((message) =>
          message.reasoning_content === "" ? message.reasoning : message.reasoning_content,
        )
        .join(""),
    ),
    ...textParts("text", messages.map((message) => message.content).join("")),
    ...joinCalls(messages).flatMap(({ id, input, name }) =>
      callPart(id, name, input === "" ? {} : parseArguments(input)),
    ),
    ...finishParts(CHAT_FINISH, choices.flatMap((choice) => choice.finish_reason ?? []).at(-1)),
    ...(chunks.flatMap((chunk) => (chunk.usage ? [chunk.usage] : [])).at(-1) ?? []),
  ];
};

const messageUsage = z.object({
  cache_creation_input_tokens: count,
  cache_read_input_tokens: count,
  input_tokens: count,
  output_tokens: count,
});

const contentBlock = z.object({
  id: written,
  input: jsonValue.default({}),
  name: written,
  text: written,
  thinking: written,
  type: z.string(),
});

type ContentBlock = z.infer<typeof contentBlock>;

const anthropicMessage = z.object({
  content: z.array(contentBlock),
  stop_reason: z.string().nullish(),
  usage: messageUsage.default({}),
});

const messageEvent = z.discriminatedUnion("type", [
  z.object({ message: z.object({ usage: messageUsage }), type: z.literal("message_start") }),
  z.object({
    content_block: contentBlock,
    index: z.number(),
    type: z.literal("content_block_start"),
  }),
  z.object({
    delta: z.object({ partial_json: written, text: written, thinking: written }),
    index: z.number(),
    type: z.literal("content_block_delta"),
  }),
  z.object({
    delta: z.object({ stop_reason: z.string().nullish() }),
    type: z.literal("message_delta"),
    usage: messageUsage.default({}),
  }),
]);

const joinMessage = (values: JsonValue[]) => {
  const blocks = new Map<number, { block: ContentBlock; json: string }>();
  const usage: z.infer<typeof messageUsage> = {};
  let stopReason: string | undefined;

  for (const event of values.flatMap((value) => messageEvent.safeParse(value).data ?? [])) {
    switch (event.type) {
      case "message_start": {
        Object.assign(usage, event.message.usage);
        break;
      }

      case "content_block_start": {
        blocks.set(event.index, { block: event.content_block, json: "" });
        break;
      }

      case "content_block_delta": {
        const open = blocks.get(event.index);

        if (open !== undefined) {
          open.block.text += event.delta.text;
          open.block.thinking += event.delta.thinking;
          open.json += event.delta.partial_json;
        }

        break;
      }

      case "message_delta": {
        Object.assign(usage, event.usage);
        stopReason = event.delta.stop_reason ?? undefined;
        break;
      }

      default: {
        break;
      }
    }
  }

  const message: z.infer<typeof anthropicMessage> = {
    content: [...blocks.values()].map(({ block, json }) =>
      json === "" ? block : { ...block, input: parseArguments(json) },
    ),
    stop_reason: stopReason,
    usage,
  };

  return message;
};

const MESSAGE_FINISH = new Map<string, FinishReason>([
  ["max_tokens", "length"],
  ["refusal", "content-filter"],
]);

const inputTokensOf = (usage: z.infer<typeof messageUsage>) =>
  usage.input_tokens === undefined || usage.input_tokens === null
    ? undefined
    : usage.input_tokens +
      (usage.cache_read_input_tokens ?? 0) +
      (usage.cache_creation_input_tokens ?? 0);

const readMessage = (values: JsonValue[], streamed: boolean) => {
  const message = streamed ? joinMessage(values) : anthropicMessage.safeParse(values[0]).data;

  if (message === undefined) {
    return [];
  }

  const { content, stop_reason: stopReason, usage } = message;

  return [
    ...content.flatMap((block) =>
      block.type === "tool_use"
        ? callPart(block.id, block.name, block.input)
        : [...textParts("reasoning", block.thinking), ...textParts("text", block.text)],
    ),
    ...finishParts(MESSAGE_FINISH, stopReason),
    ...usagePart({
      cachedInputTokens: usage.cache_read_input_tokens,
      inputTokens: inputTokensOf(usage),
      outputTokens: usage.output_tokens,
      reasoningTokens: undefined,
    }),
  ];
};

const outputTexts = z.array(z.object({ text: z.string().optional() })).nullish();

const responseReply = z.object({
  incomplete_details: z.object({ reason: z.string().nullish() }).nullish(),
  output: z.array(
    z.object({
      arguments: written,
      call_id: written,
      content: outputTexts,
      name: written,
      summary: outputTexts,
      type: z.string(),
    }),
  ),
  usage: z
    .object({
      input_tokens: count,
      input_tokens_details: z.object({ cached_tokens: count }).nullish(),
      output_tokens: count,
      output_tokens_details: z.object({ reasoning_tokens: count }).nullish(),
    })
    .nullish(),
});

const RESPONSE_FINISH = new Map<string, FinishReason>([
  ["content_filter", "content-filter"],
  ["max_output_tokens", "length"],
]);

const joinTexts = (texts: z.infer<typeof outputTexts>) =>
  (texts ?? []).map(({ text }) => text ?? "").join("");

const readResponse = (values: JsonValue[], streamed: boolean) => {
  const last = values.at(-1);
  const whole = streamed && isJsonObject(last) ? last.response : last;
  const response = responseReply.safeParse(whole).data;

  return [
    ...(response?.output ?? []).flatMap((item) => {
      switch (item.type) {
        case "function_call": {
          return callPart(item.call_id, item.name, parseArguments(item.arguments));
        }

        case "message": {
          return textParts("text", joinTexts(item.content));
        }

        case "reasoning": {
          return textParts("reasoning", joinTexts(item.summary));
        }

        default: {
          return [];
        }
      }
    }),
    ...finishParts(RESPONSE_FINISH, response?.incomplete_details?.reason),
    ...usagePart({
      cachedInputTokens: response?.usage?.input_tokens_details?.cached_tokens,
      inputTokens: response?.usage?.input_tokens,
      outputTokens: response?.usage?.output_tokens,
      reasoningTokens: response?.usage?.output_tokens_details?.reasoning_tokens,
    }),
  ];
};

const failure = z.object({ error: z.object({ message: z.string() }) });

/** The endpoints whose answers can be read back into a reply. */
export type RecordedEndpoint = "/v1/chat/completions" | "/v1/messages" | "/v1/responses";

/** What a provider answered, as the parts of a reply. */
export const readReply = (endpoint: RecordedEndpoint, { content, status }: RecordedResponse) => {
  const streamed = content.type === "events";
  const values = content.type === "json" ? [content.value] : eventValues(content);

  if (status >= 400) {
    const message = failure.safeParse(values[0]).data?.error.message;

    const error: ReplyPart[] = [
      message === undefined ? { status, type: "error" } : { message, status, type: "error" },
    ];

    return error;
  }

  switch (endpoint) {
    case "/v1/chat/completions": {
      return readChat(values);
    }

    case "/v1/messages": {
      return readMessage(values, streamed);
    }

    case "/v1/responses": {
      return readResponse(values, streamed);
    }

    default: {
      const _exhaustive: never = endpoint;

      return _exhaustive;
    }
  }
};
