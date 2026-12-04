import type { ToolUIPart } from "ai";
import type { JSONValue, LanguageModelV3StreamPart } from "@ai-sdk/provider";
import {
  createUIMessageStreamResponse,
  simulateReadableStream,
  streamText,
  toUIMessageStream,
} from "ai";
import { MockLanguageModelV3 } from "ai/test";
import { parse as parseYaml } from "yaml";
import { z } from "zod";

type ToolInvocationState = ToolUIPart["state"];

interface TextChunk {
  type: "text";
  value: string;
}

interface ToolCallChunk {
  type: "tool";
  toolCallId: string;
  toolName: string;
  state?: ToolInvocationState;
  input?: JSONValue;
  output?: JSONValue;
  errorText?: string;
}

type MarkdownChunk = TextChunk | ToolCallChunk;

const TOOL_FENCE_REGEX = /```tool[^\n]*\n[\s\S]*?```/giu;

const stripSurroundingQuotes = (value: string) => {
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    return value.slice(1, -1);
  }

  return value;
};

const parseToolFenceInfo = (infoString: string) => {
  const tokens = infoString.trim().split(/\s+/u).filter(Boolean);

  if (!tokens.length) {
    return {};
  }

  let headerToolName: string | undefined;
  let headerToolCallId: string | undefined;

  for (const token of tokens) {
    const [rawKey = token, rawValue] = token.includes("=")
      ? token.split(/[=]/u, 2)
      : [token, undefined];

    if (rawValue !== undefined) {
      const key = rawKey.toLowerCase();
      const value = stripSurroundingQuotes(rawValue.trim());

      if (!value.length) {
        continue;
      }

      if (
        ["name", "tool", "toolname"].includes(key) &&
        (headerToolName === undefined || headerToolName === "")
      ) {
        headerToolName = value;
      } else if (
        ["id", "toolcallid", "call", "callid"].includes(key) &&
        (headerToolCallId === undefined || headerToolCallId === "")
      ) {
        headerToolCallId = value;
      }

      continue;
    }

    if (headerToolName === undefined || headerToolName === "") {
      headerToolName = token;
    } else if (headerToolCallId === undefined || headerToolCallId === "") {
      headerToolCallId = token;
    }
  }

  return { headerToolCallId, headerToolName };
};

const toolInvocationState = z.enum([
  "input-streaming",
  "input-available",
  "approval-requested",
  "approval-responded",
  "output-available",
  "output-error",
  "output-denied",
]);

const parseToolState = (value: JSONValue | undefined) => {
  const result = toolInvocationState.safeParse(value);

  return result.success ? result.data : undefined;
};

const stringValue = z.string();

const toolFenceData = z.record(z.string(), z.json());

type ToolFenceData = z.infer<typeof toolFenceData>;

const isNonBlankString = (value: unknown): value is string => {
  const parsed = stringValue.safeParse(value);

  return parsed.success && parsed.data.trim().length > 0;
};

const getStringField = (data: ToolFenceData, keys: string[]) =>
  keys.map((key) => data[key]).find(isNonBlankString);

const parseToolCallChunk = (rawContent: string, fallbackId: string) => {
  const lines = rawContent.split("\n");

  if (lines.length === 0) {
    return null;
  }

  const [rawHeaderLine] = lines;

  if (rawHeaderLine === undefined || rawHeaderLine === "") {
    return null;
  }

  const infoString = rawHeaderLine.replace(/^```tool/iu, "");
  const { headerToolName, headerToolCallId } = parseToolFenceInfo(infoString);

  const bodyLines = lines.slice(1);

  while (bodyLines.length > 0) {
    const lastLine = bodyLines.at(-1);

    if (lastLine === undefined || lastLine === "" || lastLine.trim() !== "```") {
      break;
    }

    bodyLines.pop();
  }

  const bodyContent = bodyLines.join("\n").trim();

  let data: ToolFenceData = {};

  if (bodyContent.length) {
    let parsedYaml: unknown;

    try {
      parsedYaml = parseYaml(bodyContent);
    } catch (error) {
      console.error("Failed to parse tool call fence:", error);

      return null;
    }

    const result = toolFenceData.safeParse(parsedYaml);

    if (!result.success) {
      return null;
    }

    ({ data } = result);
  }

  const toolCallId =
    headerToolCallId ??
    getStringField(data, ["toolCallId", "tool_call_id", "callId", "id", "toolCall"]) ??
    fallbackId;

  const toolName =
    headerToolName ?? getStringField(data, ["toolName", "tool_name", "name", "tool"]) ?? "tool";

  const state = parseToolState(data.state);
  const errorText = getStringField(data, ["errorText", "error_text", "error"]) ?? undefined;

  const chunk: ToolCallChunk = {
    errorText,
    state,
    toolCallId,
    toolName,
    type: "tool",
  };

  if ("input" in data) {
    chunk.input = data.input;
  }

  if ("output" in data) {
    chunk.output = data.output;
  }

  return chunk;
};

const splitIntoTextChunks = (segment: string) => {
  if (!segment.length) {
    return [];
  }

  const tokens = segment.split(/(?<whitespace>\s+)/u);

  return tokens
    .filter((token) => token.length > 0)
    .map((token) => ({ type: "text" as const, value: token }));
};

const parseMarkdownIntoChunks = (markdown: string) => {
  const chunks: MarkdownChunk[] = [];
  let lastIndex = 0;
  let toolIndex = 1;

  for (const match of markdown.matchAll(TOOL_FENCE_REGEX)) {
    const [fullMatch] = match;
    const content = fullMatch;
    const startIndex = match.index ?? 0;
    const endIndex = startIndex + fullMatch.length;

    const precedingText = markdown.slice(lastIndex, startIndex);
    chunks.push(...splitIntoTextChunks(precedingText));

    const fallbackId = `tool-call-${toolIndex}`;
    toolIndex += 1;
    const toolChunk = parseToolCallChunk(content, fallbackId);

    if (toolChunk) {
      chunks.push(toolChunk);
    } else {
      chunks.push(...splitIntoTextChunks(fullMatch));
    }

    lastIndex = endIndex;
  }

  const remainingText = markdown.slice(lastIndex);
  chunks.push(...splitIntoTextChunks(remainingText));

  return chunks;
};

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

const normalizeToolResult = (output: JSONValue | undefined) => output ?? {};

const createStreamChunks = (chunks: MarkdownChunk[], userQuery: string, output: string) =>
  [
    { id: "text-1", type: "text-start" },
    ...chunks.flatMap<LanguageModelV3StreamPart>((chunk) => {
      if (chunk.type === "text") {
        return [
          {
            delta: chunk.value,
            id: "text-1",
            type: "text-delta",
          },
        ];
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

      const finalState = chunk.state;

      if (
        finalState === "output-error" ||
        finalState === "output-denied" ||
        (chunk.errorText !== undefined && chunk.errorText !== "")
      ) {
        events.push({
          isError: true,
          result: chunk.errorText ?? "An unknown tool error occurred.",
          toolCallId: chunk.toolCallId,
          toolName: chunk.toolName,
          type: "tool-result",
        });
      } else if (finalState === "output-available" || chunk.output !== undefined) {
        events.push({
          result: normalizeToolResult(chunk.output),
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
  const chunks = createStreamChunks(parseMarkdownIntoChunks(markdown), prompt, markdown);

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
