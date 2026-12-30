import { z } from "zod";

import type { Frame, Wire, WireReply } from "../frames.ts";
import { splitJson, sse, SSE_HEADERS, writeParts } from "../frames.ts";
import { defined, jsonObject, jsonValue } from "../json.ts";
import type { ParsedRequest } from "../request.ts";
import { parseBody, textContent, toolResult } from "../request.ts";
import type { JsonObject, JsonValue, MockMessage } from "../types.ts";

const uiPart = z.object({
  errorText: z.string().optional(),
  input: jsonValue.optional(),
  output: jsonValue.optional(),
  state: z.string().optional(),
  text: z.string().optional(),
  toolCallId: z.string().optional(),
  toolName: z.string().optional(),
  type: z.string(),
});

export const uiMessages = z
  .array(z.object({ parts: z.array(uiPart), role: z.enum(["assistant", "system", "user"]) }))
  .min(1);

const chatBody = z.object({
  id: z.string().optional(),
  messages: uiMessages,
  metadata: jsonObject.optional(),
  model: z.string().default("loremllm-1"),
});

type UiPart = z.infer<typeof uiPart>;

const toolNameOfPart = (part: UiPart) => part.toolName ?? part.type.replace(/^tool-/u, "");

const readAssistant = (parts: UiPart[]) => {
  const read: MockMessage[] = [];

  for (const part of parts) {
    if (part.type === "text" && part.text !== undefined) {
      read.push({ content: [textContent(part.text)], role: "assistant" });
    }

    if (part.toolCallId !== undefined) {
      const { toolCallId } = part;
      const toolName = toolNameOfPart(part);

      read.push({
        content: [{ input: part.input ?? {}, toolCallId, toolName, type: "tool-call" }],
        role: "assistant",
      });

      if (part.state === "output-available") {
        read.push({
          content: [toolResult(toolCallId, toolName, part.output ?? null)],
          role: "tool",
        });
      } else if (part.state === "output-error") {
        read.push({
          content: [toolResult(toolCallId, toolName, part.errorText ?? "", true)],
          role: "tool",
        });
      }
    }
  }

  return read;
};

/** Reads UI messages, a tool part with its result as a call and its answer. */
export const readUiMessages = (messages: z.infer<typeof uiMessages>) =>
  messages.flatMap<MockMessage>(({ parts, role }) => {
    const texts = parts.flatMap((part) =>
      part.type === "text" && part.text !== undefined ? [part.text] : [],
    );

    switch (role) {
      case "assistant": {
        return readAssistant(parts);
      }

      case "system": {
        return [{ content: texts.join("\n"), role }];
      }

      case "user": {
        return [{ content: texts.map(textContent), role }];
      }

      default: {
        return [];
      }
    }
  });

export const parseUiChat = (input: JsonValue) => {
  const body = parseBody(chatBody, input);

  const parsed: ParsedRequest = {
    conversationId: body.id,
    endpoint: "ai-sdk-ui",
    messages: readUiMessages(body.messages),
    metadata: body.metadata ?? {},
    model: body.model,
    schema: undefined,
    stream: true,
    tools: [],
  };

  return parsed;
};

const errorText = (part: { message?: string; status: number }) =>
  part.message ?? `The mock answered with status ${part.status}.`;

const uiFrames = (reply: WireReply) => {
  let blocks = 0;
  let resolvedStep = false;

  const takeId = () => {
    blocks += 1;

    return `${reply.id}-${blocks}`;
  };

  const writeBlock = (type: "reasoning" | "text", pieces: string[]) => {
    const id = takeId();

    return [
      sse({ id, type: `${type}-start` }),
      ...pieces.map((delta) => sse({ delta, id, type: `${type}-delta` }, { text: delta, type })),
      sse({ id, type: `${type}-end` }),
    ];
  };

  const { cost, ...usage } = reply.usage;

  const messageMetadata: JsonObject = {
    scenario: reply.scenario,
    usage: { ...usage, totalTokens: usage.inputTokens + usage.outputTokens },
    ...defined({ cost, result: reply.result }),
  };

  return [
    sse({ messageId: `msg_${reply.id}`, type: "start" }),
    sse({ type: "start-step" }),
    ...writeParts(reply.parts, {
      end: () => [
        sse({ type: "finish-step" }),
        sse({ finishReason: reply.finishReason, messageMetadata, type: "finish" }),
        { data: "data: [DONE]\n\n", kind: "data" },
      ],
      fail: (part) => [sse({ errorText: errorText(part), type: "error" })],
      write: (part) => {
        const frames: Frame[] =
          resolvedStep && part.type !== "tool-call"
            ? [sse({ type: "finish-step" }), sse({ type: "start-step" })]
            : [];

        if (part.type !== "tool-call") {
          resolvedStep = false;
        }

        switch (part.type) {
          case "json": {
            return [...frames, ...writeBlock("text", splitJson(part.text))];
          }

          case "reasoning":
          case "text": {
            return [...frames, ...writeBlock(part.type, reply.split(part))];
          }

          case "source": {
            return [
              ...frames,
              sse(
                {
                  sourceId: takeId(),
                  type: "source-url",
                  url: part.url,
                  ...defined({ title: part.title }),
                },
                { text: part.url, type: "source" },
              ),
            ];
          }

          case "tool-call": {
            const { input, toolCallId, toolName } = part;

            frames.push(
              { ...sse({ toolCallId, toolName, type: "tool-input-start" }), opensTool: true },
              ...splitJson(JSON.stringify(input)).map((piece) =>
                sse(
                  { inputTextDelta: piece, toolCallId, type: "tool-input-delta" },
                  { text: piece, type: "tool-call" },
                ),
              ),
              sse({ input, toolCallId, toolName, type: "tool-input-available" }),
            );

            if (part.error !== undefined) {
              resolvedStep = true;
              frames.push(
                sse(
                  { errorText: part.error, toolCallId, type: "tool-output-error" },
                  { text: part.error, type: "tool-result" },
                ),
              );
            } else if (part.output !== undefined) {
              resolvedStep = true;
              frames.push(
                sse(
                  { output: part.output, toolCallId, type: "tool-output-available" },
                  { text: JSON.stringify(part.output), type: "tool-result" },
                ),
              );
            }

            return frames;
          }

          default: {
            return frames;
          }
        }
      },
    }),
  ];
};

export const uiChatWire: Wire = {
  body: () => null,
  error: (part) => ({ error: errorText(part) }),
  frames: uiFrames,
  streamHeaders: { ...SSE_HEADERS, "x-vercel-ai-ui-message-stream": "v1" },
};
