import { z } from "zod";

import type { Frame, Wire, WireReply } from "../frames.ts";
import { contentParts, splitJson, sse, SSE_HEADERS, writeParts } from "../frames.ts";
import { isString } from "../guards.ts";
import { jsonObject, jsonValue } from "../json.ts";
import type { ParsedRequest } from "../request.ts";
import {
  parseArguments,
  parseBody,
  textContent,
  textOf,
  toolNameOf,
  toolResult,
} from "../request.ts";
import type { FinishReason, JsonObject, JsonValue, MockMessage } from "../types.ts";
import { openAIError } from "./openai-shared.ts";

const inputItem = z.union([
  z.object({
    arguments: z.string(),
    call_id: z.string(),
    name: z.string(),
    type: z.literal("function_call"),
  }),
  z.object({
    call_id: z.string(),
    output: jsonValue,
    type: z.literal("function_call_output"),
  }),
  z.object({
    content: jsonValue,
    role: z.enum(["assistant", "developer", "system", "user"]),
    type: z.literal("message").optional(),
  }),
  z.object({ type: z.string() }),
]);

const responsesBody = z.object({
  conversation: z.union([z.string(), z.object({ id: z.string() })]).nullish(),
  input: z.union([z.string(), z.array(inputItem)]).default([]),
  instructions: z.string().nullish(),
  metadata: jsonObject.nullish(),
  model: z.string().default("loremllm-1"),
  previous_response_id: z.string().nullish(),
  stream: z.boolean().nullish(),
  text: z
    .object({
      format: z
        .object({ name: z.string().optional(), schema: jsonObject.optional(), type: z.string() })
        .nullish(),
    })
    .nullish(),
  tools: z.array(z.object({ name: z.string().optional() })).nullish(),
});

const readInput = (input: z.infer<typeof responsesBody>["input"], history: MockMessage[]) => {
  const read: MockMessage[] = [...history];

  if (isString(input)) {
    read.push({ content: [textContent(input)], role: "user" });

    return read;
  }

  for (const item of input) {
    if ("role" in item) {
      const text = textOf(item.content);

      if (item.role === "user" || item.role === "assistant") {
        read.push({ content: [textContent(text)], role: item.role });
      } else {
        read.push({ content: text, role: "system" });
      }
    } else if ("arguments" in item) {
      read.push({
        content: [
          {
            input: parseArguments(item.arguments),
            toolCallId: item.call_id,
            toolName: item.name,
            type: "tool-call",
          },
        ],
        role: "assistant",
      });
    } else if ("call_id" in item) {
      const output = Array.isArray(item.output) ? textOf(item.output) : item.output;

      read.push({
        content: [toolResult(item.call_id, toolNameOf(read, item.call_id), output)],
        role: "tool",
      });
    }
  }

  return read;
};

export interface PreviousResponse {
  conversationId: string;
  messages: MockMessage[];
}

/** `loadPrevious` finds the turns behind a `previous_response_id`. */
export const parseResponses = async (
  input: JsonValue,
  loadPrevious: (id: string) => Promise<PreviousResponse>,
) => {
  const body = parseBody(responsesBody, input);
  const previousId = body.previous_response_id ?? undefined;
  const previous = previousId === undefined ? undefined : await loadPrevious(previousId);
  const named = isString(body.conversation) ? body.conversation : body.conversation?.id;
  const conversationId = previous?.conversationId ?? named;
  const format = body.text?.format;
  const messages = readInput(body.input, previous?.messages ?? []);
  const { instructions } = body;

  if (isString(instructions) && instructions !== "") {
    messages.unshift({ content: instructions, role: "system" });
  }

  const parsed: ParsedRequest = {
    conversationId,
    endpoint: "openai-responses",
    messages,
    metadata: body.metadata ?? {},
    model: body.model,
    schema:
      format === undefined || format === null || format.type === "text"
        ? undefined
        : { name: format.name, schema: format.schema },
    stream: body.stream === true,
    tools: (body.tools ?? []).flatMap((tool) => tool.name ?? []),
  };

  return { parsed, previousId };
};

const usageOf = ({ usage }: WireReply) => ({
  input_tokens: usage.inputTokens,
  input_tokens_details: { cache_write_tokens: 0, cached_tokens: usage.cachedInputTokens },
  output_tokens: usage.outputTokens,
  output_tokens_details: { reasoning_tokens: usage.reasoningTokens },
  total_tokens: usage.inputTokens + usage.outputTokens,
});

interface TextItem {
  text: string;
  annotations: JsonObject[];
}

const messageItem = (id: string, { annotations, text }: TextItem, status = "completed") => ({
  content: [{ annotations, logprobs: [], text, type: "output_text" }],
  id,
  role: "assistant",
  status,
  type: "message",
});

const reasoningItem = (id: string, text: string) => ({
  id,
  summary: [{ text, type: "summary_text" }],
  type: "reasoning",
});

const callItem = (
  id: string,
  call: { input: JsonValue; toolCallId: string; toolName: string },
  status = "completed",
) => ({
  arguments: JSON.stringify(call.input),
  call_id: call.toolCallId,
  id,
  name: call.toolName,
  status,
  type: "function_call",
});

const citation = (part: { title?: string; url: string }, text: string) => ({
  end_index: text.length,
  start_index: 0,
  title: part.title ?? part.url,
  type: "url_citation",
  url: part.url,
});

const outputItems = (reply: WireReply) => {
  const items: JsonObject[] = [];
  let open: TextItem | undefined;

  for (const [index, part] of contentParts(reply.parts).entries()) {
    const id = `${reply.id}_${index}`;

    if (part.type === "source") {
      open?.annotations.push(citation(part, open.text));
    } else if (part.type === "tool-call") {
      open = undefined;
      items.push(callItem(`fc_${id}`, part));
    } else if (part.type === "reasoning") {
      open = undefined;
      items.push(reasoningItem(`rs_${id}`, part.text));
    } else {
      open = { annotations: [], text: part.text };
      items.push(messageItem(`msg_${id}`, open));
    }
  }

  return items;
};

export const responseId = (reply: Pick<WireReply, "id">) => `resp_${reply.id}`;

const INCOMPLETE = {
  "content-filter": "content_filter",
  length: "max_output_tokens",
  stop: undefined,
  "tool-calls": undefined,
} satisfies Record<FinishReason, string | undefined>;

const createResponse = (previousId: string | undefined) => {
  const envelope = (
    reply: WireReply,
    status: string,
    output: JsonObject[],
    more: JsonObject = {},
  ) => ({
    background: false,
    created_at: reply.createdAt,
    error: null,
    id: responseId(reply),
    incomplete_details: null,
    instructions: null,
    max_output_tokens: null,
    metadata: reply.request.metadata,
    model: reply.model,
    object: "response",
    output,
    parallel_tool_calls: true,
    previous_response_id: previousId ?? null,
    reasoning: { effort: null, summary: null },
    status,
    temperature: 1,
    text: { format: { type: "text" } },
    tool_choice: "auto",
    tools: [],
    top_p: 1,
    truncation: "disabled",
    usage: null,
    ...more,
  });

  const finished = (reply: WireReply, output: JsonObject[]) => {
    const reason = INCOMPLETE[reply.finishReason];

    return envelope(reply, reason === undefined ? "completed" : "incomplete", output, {
      incomplete_details: reason === undefined ? null : { reason },
      usage: usageOf(reply),
    });
  };

  return { envelope, finished };
};

export const createResponsesWire = (previousId: string | undefined) => {
  const { envelope, finished } = createResponse(previousId);

  const responseFrames = (reply: WireReply) => {
    let sequence = 0;
    let index = 0;
    const done: JsonObject[] = [];
    let open: (TextItem & { id: string; index: number }) | undefined;

    const event = (type: string, data: JsonObject, chunk?: Parameters<typeof sse>[1]) => {
      const frame = sse({ type, ...data, sequence_number: sequence }, chunk, type);
      sequence += 1;

      return frame;
    };

    const takeIndex = () => {
      index += 1;

      return index - 1;
    };

    const itemDone = (outputIndex: number, item: JsonObject) => {
      done.push(item);

      return event("response.output_item.done", { item, output_index: outputIndex });
    };

    const closeText = () => {
      if (open === undefined) {
        return [];
      }

      const { id, index: outputIndex } = open;
      const place = { content_index: 0, item_id: id, output_index: outputIndex };
      const item = messageItem(id, open);
      const { text } = open;
      const [part = {}] = item.content;
      open = undefined;

      return [
        event("response.output_text.done", { ...place, logprobs: [], text }),
        event("response.content_part.done", { ...place, part }),
        itemDone(outputIndex, item),
      ];
    };

    const writeText = (id: string, text: string, pieces: string[]) => {
      const closed = closeText();
      const outputIndex = takeIndex();
      const itemId = `msg_${id}`;
      const place = { content_index: 0, item_id: itemId, output_index: outputIndex };
      open = { annotations: [], id: itemId, index: outputIndex, text };

      return [
        ...closed,
        event("response.output_item.added", {
          item: {
            ...messageItem(itemId, { annotations: [], text: "" }, "in_progress"),
            content: [],
          },
          output_index: outputIndex,
        }),
        event("response.content_part.added", {
          ...place,
          part: { annotations: [], logprobs: [], text: "", type: "output_text" },
        }),
        ...pieces.map((delta) =>
          event(
            "response.output_text.delta",
            { ...place, delta, logprobs: [] },
            { text: delta, type: "text" },
          ),
        ),
      ];
    };

    const writeReasoning = (id: string, text: string) => {
      const closed = closeText();
      const outputIndex = takeIndex();
      const itemId = `rs_${id}`;
      const place = { item_id: itemId, output_index: outputIndex, summary_index: 0 };

      return [
        ...closed,
        event("response.output_item.added", {
          item: { id: itemId, summary: [], type: "reasoning" },
          output_index: outputIndex,
        }),
        event("response.reasoning_summary_part.added", {
          ...place,
          part: { text: "", type: "summary_text" },
        }),
        ...reply
          .split({ text })
          .map((delta) =>
            event(
              "response.reasoning_summary_text.delta",
              { ...place, delta },
              { text: delta, type: "reasoning" },
            ),
          ),
        event("response.reasoning_summary_text.done", { ...place, text }),
        event("response.reasoning_summary_part.done", {
          ...place,
          part: { text, type: "summary_text" },
        }),
        itemDone(outputIndex, reasoningItem(itemId, text)),
      ];
    };

    const writeCall = (id: string, part: Parameters<typeof callItem>[1]) => {
      const closed = closeText();
      const outputIndex = takeIndex();
      const itemId = `fc_${id}`;
      const place = { item_id: itemId, output_index: outputIndex };
      const item = callItem(itemId, part);

      const frames: Frame[] = [
        ...closed,
        {
          ...event("response.output_item.added", {
            item: { ...item, arguments: "", status: "in_progress" },
            output_index: outputIndex,
          }),
          opensTool: true,
        },
        ...splitJson(item.arguments).map((delta) =>
          event(
            "response.function_call_arguments.delta",
            { ...place, delta },
            { text: delta, type: "tool-call" },
          ),
        ),
        event("response.function_call_arguments.done", {
          ...place,
          arguments: item.arguments,
          name: part.toolName,
        }),
        itemDone(outputIndex, item),
      ];

      return frames;
    };

    let written = 0;

    return [
      event("response.created", { response: envelope(reply, "in_progress", []) }),
      event("response.in_progress", { response: envelope(reply, "in_progress", []) }),
      ...writeParts(reply.parts, {
        end: () => {
          const closed = closeText();
          const response = finished(reply, done);

          return [...closed, event(`response.${response.status}`, { response })];
        },
        fail: (part) => {
          const { error } = openAIError(part);

          return [event("error", { code: error.code, message: error.message, param: null })];
        },
        write: (part) => {
          const id = `${reply.id}_${written}`;
          written += 1;

          switch (part.type) {
            case "json": {
              return writeText(id, part.text, splitJson(part.text));
            }

            case "reasoning": {
              return writeReasoning(id, part.text);
            }

            case "source": {
              if (open === undefined) {
                return [];
              }

              const annotation = citation(part, open.text);
              open.annotations.push(annotation);

              return [
                event("response.output_text.annotation.added", {
                  annotation,
                  annotation_index: open.annotations.length - 1,
                  content_index: 0,
                  item_id: open.id,
                  output_index: open.index,
                }),
              ];
            }

            case "text": {
              return writeText(id, part.text, reply.split(part));
            }

            case "tool-call": {
              return writeCall(id, part);
            }

            default: {
              return [];
            }
          }
        },
      }),
    ];
  };

  const wire: Wire = {
    body: (reply) => finished(reply, outputItems(reply)),
    error: openAIError,
    frames: responseFrames,
    streamHeaders: SSE_HEADERS,
  };

  return wire;
};
