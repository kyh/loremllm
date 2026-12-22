import type { JSONValue } from "@ai-sdk/provider";
import { parse as parseYaml } from "yaml";
import { z } from "zod";

interface TextChunk {
  type: "text";
  text: string;
}

type ToolChunk = {
  type: "tool";
  toolCallId: string;
  toolName: string;
  input: JSONValue | undefined;
} & (
  | { state: "input-available" }
  | { state: "output-available"; output: NonNullable<JSONValue> }
  | { state: "output-error"; errorText: string }
);

type MarkdownChunk = TextChunk | ToolChunk;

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

const parseFenceBody = (lines: string[]) => {
  const bodyLines = [...lines];

  while (bodyLines.length > 0) {
    const lastLine = bodyLines.at(-1);

    if (lastLine === undefined || lastLine === "" || lastLine.trim() !== "```") {
      break;
    }

    bodyLines.pop();
  }

  const bodyContent = bodyLines.join("\n").trim();

  if (bodyContent.length === 0) {
    return {};
  }

  let parsedYaml: unknown;

  try {
    parsedYaml = parseYaml(bodyContent);
  } catch (error) {
    console.error("Failed to parse tool call fence:", error);

    return null;
  }

  const result = toolFenceData.safeParse(parsedYaml);

  return result.success ? result.data : null;
};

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

  const data: ToolFenceData | null = parseFenceBody(lines.slice(1));

  if (data === null) {
    return null;
  }

  const toolCallId =
    headerToolCallId ??
    getStringField(data, ["toolCallId", "tool_call_id", "callId", "id", "toolCall"]) ??
    fallbackId;

  const toolName =
    headerToolName ?? getStringField(data, ["toolName", "tool_name", "name", "tool"]) ?? "tool";

  const state = parseToolState(data.state);
  const errorText = getStringField(data, ["errorText", "error_text", "error"]);

  const call = { input: data.input, toolCallId, toolName, type: "tool" as const };

  if (state === "output-error" || state === "output-denied" || errorText !== undefined) {
    return {
      ...call,
      errorText: errorText ?? "An unknown tool error occurred.",
      state: "output-error",
    } satisfies ToolChunk;
  }

  if (state === "output-available" || data.output !== undefined) {
    return {
      ...call,
      output: data.output ?? {},
      state: "output-available",
    } satisfies ToolChunk;
  }

  return { ...call, state: "input-available" } satisfies ToolChunk;
};

/**
 * Splits a stored markdown reply into its text and its ```tool fences (YAML
 * body: `input`, `output`, `state`, `errorText`), in order. A fence that
 * doesn't parse stays in the text. A fence without an id gets `tool-call-<n>`,
 * unique within this markdown only.
 */
export const parseMarkdownChunks = (markdown: string) => {
  const chunks: MarkdownChunk[] = [];
  let textStart = 0;
  let toolIndex = 1;

  const pushText = (end: number) => {
    if (end > textStart) {
      chunks.push({ text: markdown.slice(textStart, end), type: "text" });
    }
  };

  for (const match of markdown.matchAll(TOOL_FENCE_REGEX)) {
    const [fence] = match;
    const toolChunk = parseToolCallChunk(fence, `tool-call-${toolIndex}`);
    toolIndex += 1;

    if (toolChunk) {
      pushText(match.index);
      chunks.push(toolChunk);
      textStart = match.index + fence.length;
    }
  }

  pushText(markdown.length);

  return chunks;
};
