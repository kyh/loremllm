import type { CallToolResult, ContentBlock } from "@modelcontextprotocol/server";

import { hangMs, wait } from "../frames.ts";
import { schemaMismatch } from "../json-schema.ts";
import { generateLorem } from "../lorem.ts";
import { jsonValue, parseJson } from "../json.ts";
import { MockProblemError } from "../problem.ts";
import { createRandom } from "../random.ts";
import { jsonText, walkReply } from "../resolve.ts";
import type { ConversationStore } from "../store.ts";
import { createTemplater } from "../template.ts";
import type {
  DelayPart,
  ErrorPart,
  FaultPart,
  Guard,
  JsonObject,
  JsonPart,
  JsonValue,
  Latency,
} from "../types.ts";
import { toJsonSchema } from "./schema.ts";
import type {
  ImagePart,
  McpCallContext,
  McpReplyPart,
  McpScenario,
  McpTool,
  ResourceLinkPart,
  ToolErrorPart,
} from "./types.ts";

type ResolvedToolPart =
  | DelayPart
  | ErrorPart
  | FaultPart
  | ImagePart
  | ResourceLinkPart
  | ToolErrorPart
  | { type: "json"; text: string }
  | { type: "text"; text: string };

interface ResolveToolInput {
  context: McpCallContext;
  conversationId: string;
  guard: Guard;
  label: string;
  maxPlaceholderChars: number;
  pin: string | undefined;
  scenario: McpScenario;
  store: ConversationStore;
  tool: McpTool;
}

/** What a tool's scenario comes to for one call. */
export const resolveToolReply = async (input: ResolveToolInput) => {
  const { context, guard, scenario, tool } = input;
  const random = createRandom(context.seed);
  const output = tool.outputSchema === undefined ? undefined : toJsonSchema(tool.outputSchema);

  const templater = await createTemplater(
    scenario.reply,
    { headers: context.headers, input: context.input },
    context.seed,
    input.maxPlaceholderChars,
  );

  const resolvePart = (part: McpReplyPart, isStatic: boolean) => {
    const fill = isStatic ? templater.fillText : (value: string) => value;
    const fillValue = isStatic ? templater.fillValue : (value: JsonValue) => jsonValue.parse(value);

    switch (part.type) {
      case "json": {
        const filled: JsonPart =
          "value" in part ? { type: "json", value: fillValue(part.value) } : part;

        const resolved: ResolvedToolPart = {
          text: jsonText(filled, output, context.seed),
          type: "json",
        };

        return resolved;
      }

      case "lorem": {
        const resolved: ResolvedToolPart = { text: generateLorem(part, random), type: "text" };

        return resolved;
      }

      case "markdown":
      case "text": {
        const resolved: ResolvedToolPart = { text: fill(part.text), type: "text" };

        return resolved;
      }

      case "tool-error": {
        const resolved: ResolvedToolPart = { text: fill(part.text), type: "tool-error" };

        return resolved;
      }

      case "resource-link": {
        const resolved: ResolvedToolPart = { ...part, uri: fill(part.uri) };

        return resolved;
      }

      case "error": {
        if (part.status >= 0) {
          throw new MockProblemError(
            "internal",
            `A tool's error takes a JSON-RPC code, such as -32602, not ${part.status}. For a failure the model reads, use toolError.`,
          );
        }

        return part;
      }

      case "fault": {
        if (part.fault === "malformed") {
          throw new MockProblemError("internal", "A tool's fault can be abort or timeout.");
        }

        return part;
      }

      case "delay":
      case "image": {
        const resolved: ResolvedToolPart = part;

        return resolved;
      }

      default: {
        throw new MockProblemError("internal", `A tool can't return ${JSON.stringify(part)}.`);
      }
    }
  };

  return await walkReply<McpReplyPart, McpCallContext, ResolvedToolPart>({
    context,
    conversationId: input.conversationId,
    pin: input.pin,
    random,
    reply: scenario.reply,
    resolvePart: (part, isStatic) => guard(() => resolvePart(part, isStatic)),
    scenario: input.label,
    store: input.store,
  });
};

const LATENCY_SCALE = { fast: 0.1, none: 0, real: 1 } satisfies Record<Latency, number>;

interface PlayInput {
  latency: Latency;
  parts: ResolvedToolPart[];
  /** Tells the client how many of the reply's delays are over. */
  progress: (done: number, total: number) => Promise<void>;
  signal: AbortSignal;
}

type Pause = Extract<ResolvedToolPart, { type: "delay" }>;

const isPause = (part: ResolvedToolPart): part is Pause => part.type === "delay";

/** Waits out a reply's delays, up to what ends it early, and resolves that ending. */
export const playToolReply = async ({ latency, parts, progress, signal }: PlayInput) => {
  const scale = LATENCY_SCALE[latency];
  const end = parts.findIndex((part) => part.type === "error" || part.type === "fault");
  const pauses = (end === -1 ? parts : parts.slice(0, end)).filter(isPause);
  const total = parts.filter(isPause).length;

  const pauseFrom: (index: number) => Promise<void> = async (index) => {
    const pause = pauses[index];

    if (pause !== undefined) {
      await wait(pause.ms * scale, signal);
      await progress(index + 1, total);
      await pauseFrom(index + 1);
    }
  };

  await pauseFrom(0);
  const ending = parts[end];

  if (ending?.type === "fault" && ending.fault === "timeout") {
    await wait(hangMs(ending), signal);
  }

  return ending;
};

const toContent = (part: ResolvedToolPart) => {
  const blocks: ContentBlock[] = [];

  switch (part.type) {
    case "image": {
      blocks.push(part);
      break;
    }

    case "json":
    case "text":
    case "tool-error": {
      blocks.push({ text: part.text, type: "text" });
      break;
    }

    case "resource-link": {
      blocks.push({ ...part, name: part.name ?? part.uri, type: "resource_link" });
      break;
    }

    default: {
      break;
    }
  }

  return blocks;
};

/** The `tools/call` result a reply makes. */
export const toToolResult = (parts: ResolvedToolPart[], tool: McpTool) => {
  const content = parts.flatMap(toContent);
  const result: CallToolResult = { content };

  if (parts.some((part) => part.type === "tool-error")) {
    result.isError = true;

    return result;
  }

  const json = parts.findLast((part) => part.type === "json");

  if (json !== undefined) {
    result.structuredContent = parseJson(json.text) ?? null;
  } else if (tool.outputSchema !== undefined) {
    throw new MockProblemError(
      "reply-schema-mismatch",
      "The tool has an outputSchema, so its reply needs a json part or a toolError.",
    );
  }

  return result;
};

/** Why a call's arguments don't fit the tool, or undefined when they do. */
export const inputMismatch = (input: JsonObject, tool: McpTool) =>
  tool.inputSchema === undefined
    ? undefined
    : schemaMismatch(input, toJsonSchema(tool.inputSchema));
