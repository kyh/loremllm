import { z } from "zod";

import { jsonObject, jsonValue } from "./json.ts";
import { isSchemaSource, toJsonSchema } from "./mcp/schema.ts";
import type { McpReplyPart, McpWhen } from "./mcp/types.ts";
import type { JsonObject, JsonValue, Mock, Reply, ReplyPart, When } from "./types.ts";

const regex = z.strictObject({ flags: z.string().optional(), regex: z.string() });

const textMatch = z.union([z.string(), regex]);

const range = z.union([z.number(), z.tuple([z.number(), z.number()])]);

const endpoint = z.enum([
  "ai-sdk-ui",
  "anthropic-messages",
  "eve",
  "mcp",
  "openai-chat",
  "openai-responses",
]);

const when: z.ZodType<When> = z.lazy(() =>
  z.strictObject({
    anyOf: z.array(when).optional(),
    endpoint: z.union([endpoint, z.array(endpoint)]).optional(),
    header: z.record(z.string(), z.string()).optional(),
    model: textMatch.optional(),
    not: when.optional(),
    prompt: textMatch.optional(),
    schema: z.union([z.literal(true), z.string()]).optional(),
    semantic: z
      .union([
        z.string(),
        z.strictObject({ text: z.string(), threshold: z.number().min(-1).max(1).optional() }),
      ])
      .optional(),
    system: textMatch.optional(),
    tools: z.array(z.string()).optional(),
    toolResult: z
      .union([
        z.string(),
        z.strictObject({
          isError: z.boolean().optional(),
          name: z.string(),
          output: jsonValue.optional(),
        }),
      ])
      .optional(),
    turn: z.int().min(1).optional(),
  }),
);

const replyOf = <PART>(part: z.ZodType<PART>) => {
  const reply: z.ZodType<Reply<PART, unknown>> = z.lazy(() =>
    z.union([
      z.array(reply),
      part,
      z.strictObject({
        loop: z.boolean().optional(),
        replies: z.array(reply).min(1),
        type: z.literal("sequence"),
      }),
      z.strictObject({
        choices: z
          .array(
            z.strictObject({
              name: z.string().optional(),
              reply,
              weight: z.number().min(0).optional(),
            }),
          )
          .min(1),
        type: z.literal("one-of"),
      }),
    ]),
  );

  return reply;
};

const json = z.union([
  z.strictObject({ type: z.literal("json"), value: jsonValue }),
  z.strictObject({
    schema: z.literal(true),
    type: z.literal("json"),
    values: jsonObject.optional(),
  }),
]);

const text = z.strictObject({ text: z.string(), type: z.literal("text") });

const markdown = z.strictObject({ text: z.string(), type: z.literal("markdown") });

const lorem = z.strictObject({
  paragraphs: range.optional(),
  sentences: range.optional(),
  type: z.literal("lorem"),
  vocabulary: z.array(z.string()).optional(),
  words: range.optional(),
});

const delay = z.strictObject({ ms: z.number().min(0), type: z.literal("delay") });

const reply = replyOf<ReplyPart>(
  z.union([
    json,
    z.discriminatedUnion("type", [
      text,
      markdown,
      lorem,
      delay,
      z.strictObject({ text: z.string(), type: z.literal("reasoning") }),
      z.strictObject({
        error: z.string().optional(),
        input: jsonValue.default({}),
        output: jsonValue.optional(),
        toolCallId: z.string().optional(),
        toolName: z.string(),
        type: z.literal("tool-call"),
      }),
      z.strictObject({
        title: z.string().optional(),
        type: z.literal("source"),
        url: z.string(),
      }),
      z.strictObject({
        cachedInputTokens: z.number().optional(),
        inputTokens: z.number().optional(),
        outputTokens: z.number().optional(),
        reasoningTokens: z.number().optional(),
        type: z.literal("usage"),
      }),
      z.strictObject({
        reason: z.enum(["content-filter", "length", "stop", "tool-calls"]),
        type: z.literal("finish"),
      }),
      z.strictObject({
        message: z.string().optional(),
        retryAfter: z.number().optional(),
        status: z.int().min(400).max(599),
        type: z.literal("error"),
      }),
      z.strictObject({
        afterChunks: z.int().min(0).optional(),
        afterMs: z.number().min(0).optional(),
        fault: z.enum(["abort", "malformed", "timeout"]),
        type: z.literal("fault"),
      }),
    ]),
  ]),
);

const mcpReply = replyOf<McpReplyPart>(
  z.union([
    json,
    z.discriminatedUnion("type", [
      text,
      markdown,
      lorem,
      delay,
      z.strictObject({ text: z.string(), type: z.literal("tool-error") }),
      z.strictObject({ data: z.string(), mimeType: z.string(), type: z.literal("image") }),
      z.strictObject({
        description: z.string().optional(),
        mimeType: z.string().optional(),
        name: z.string().optional(),
        title: z.string().optional(),
        type: z.literal("resource-link"),
        uri: z.string(),
      }),
      z.strictObject({
        message: z.string().optional(),
        status: z.int().max(-1, "An MCP tool's error is a JSON-RPC code, such as -32602."),
        type: z.literal("error"),
      }),
      z.strictObject({
        afterMs: z.number().min(0).optional(),
        fault: z.enum(["abort", "timeout"]),
        type: z.literal("fault"),
      }),
    ]),
  ]),
);

const mcpWhen: z.ZodType<McpWhen> = z.lazy(() =>
  z.strictObject({
    anyOf: z.array(mcpWhen).optional(),
    header: z.record(z.string(), z.string()).optional(),
    input: jsonObject.optional(),
    not: mcpWhen.optional(),
  }),
);

const described = {
  description: z.string().optional(),
  name: z.string(),
  title: z.string().optional(),
};

const resource = { ...described, blob: z.string().optional(), mimeType: z.string().optional() };

const mcp = z.strictObject({
  instructions: z.string().optional(),
  name: z.string().optional(),
  prompts: z
    .array(
      z.strictObject({
        ...described,
        arguments: z
          .array(
            z.strictObject({
              description: z.string().optional(),
              name: z.string(),
              required: z.boolean().optional(),
            }),
          )
          .optional(),
        messages: z.array(
          z.strictObject({
            content: z.discriminatedUnion("type", [
              text,
              z.strictObject({ data: z.string(), mimeType: z.string(), type: z.literal("image") }),
            ]),
            role: z.enum(["assistant", "user"]),
          }),
        ),
      }),
    )
    .optional(),
  resources: z
    .array(
      z.union([
        z.strictObject({ ...resource, text: z.string().optional(), uri: z.string() }),
        z.strictObject({ ...resource, text: z.string().optional(), uriTemplate: z.string() }),
      ]),
    )
    .optional(),
  tools: z
    .record(
      z.string(),
      z.strictObject({
        annotations: z
          .strictObject({
            destructiveHint: z.boolean().optional(),
            idempotentHint: z.boolean().optional(),
            openWorldHint: z.boolean().optional(),
            readOnlyHint: z.boolean().optional(),
            title: z.string().optional(),
          })
          .optional(),
        description: z.string().optional(),
        inputSchema: jsonObject.optional(),
        outputSchema: jsonObject.optional(),
        scenarios: z.array(
          z.strictObject({
            name: z.string().optional(),
            reply: mcpReply,
            when: mcpWhen.optional(),
          }),
        ),
        title: z.string().optional(),
      }),
    )
    .optional(),
  version: z.string().optional(),
});

const stream = z.strictObject({
  chunkDelayMs: range.optional(),
  chunking: z.union([z.enum(["line", "word"]), regex]).optional(),
  initialDelayMs: z.number().min(0).optional(),
  pattern: z.enum(["bursty", "jitter", "steady"]).optional(),
  toolDelayMs: z.number().min(0).optional(),
});

const mockSchema = z.strictObject({
  description: z.string().optional(),
  mcp: mcp.optional(),
  model: z.string().optional(),
  pricing: z.strictObject({ inputPerMillion: z.number(), outputPerMillion: z.number() }).optional(),
  scenarios: z
    .array(
      z.strictObject({
        model: z.string().optional(),
        name: z.string().optional(),
        reply,
        stream: stream.optional(),
        when: when.optional(),
      }),
    )
    .default([]),
  seed: z.string().optional(),
  slug: z.string().regex(/^[a-z0-9][a-z0-9-]*$/u, "Use lowercase letters, numbers and hyphens."),
  stream: stream.optional(),
  visibility: z.enum(["private", "public"]).optional(),
});

/** Reads a mock written as JSON. Throws with the path of what's wrong. */
export const parseMock = (value: JsonValue) => {
  const parsed = mockSchema.safeParse(value);

  if (!parsed.success) {
    throw new Error(`This isn't a mock. ${z.prettifyError(parsed.error)}`);
  }

  const mock: Mock = parsed.data;

  return mock;
};

const anything = z.unknown();

const anyFunction = z.instanceof(Function);

/** Writes a mock as JSON. A function has no JSON form, so a mock that holds one throws. */
export const serializeMock = (mock: Mock) => {
  const written = JSON.stringify(mock, (key, value: z.input<typeof anything>) => {
    if (isSchemaSource(value)) {
      return toJsonSchema(value);
    }

    if (anyFunction.safeParse(value).success) {
      throw new TypeError(
        `${mock.slug} has a function at "${key}", which can't be saved as JSON. Use a {{template}} instead.`,
      );
    }

    return value instanceof RegExp ? { flags: value.flags, regex: value.source } : value;
  });

  const parsed: JsonObject = jsonObject.parse(JSON.parse(written));

  return parsed;
};
