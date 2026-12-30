import { z } from "zod";

import { jsonObject, jsonValue } from "./json.ts";
import type { JsonObject, JsonValue, Mock, Reply, When } from "./types.ts";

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

const reply: z.ZodType<Reply> = z.lazy(() =>
  z.union([
    z.array(reply),
    z.strictObject({ type: z.literal("json"), value: jsonValue }),
    z.strictObject({
      schema: z.literal(true),
      type: z.literal("json"),
      values: jsonObject.optional(),
    }),
    z.discriminatedUnion("type", [
      z.strictObject({ text: z.string(), type: z.literal("text") }),
      z.strictObject({ text: z.string(), type: z.literal("markdown") }),
      z.strictObject({ text: z.string(), type: z.literal("reasoning") }),
      z.strictObject({
        paragraphs: range.optional(),
        sentences: range.optional(),
        type: z.literal("lorem"),
        vocabulary: z.array(z.string()).optional(),
        words: range.optional(),
      }),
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
      z.strictObject({ ms: z.number().min(0), type: z.literal("delay") }),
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
  ]),
);

const stream = z.strictObject({
  chunkDelayMs: range.optional(),
  chunking: z.union([z.enum(["line", "word"]), regex]).optional(),
  initialDelayMs: z.number().min(0).optional(),
  pattern: z.enum(["bursty", "jitter", "steady"]).optional(),
  toolDelayMs: z.number().min(0).optional(),
});

const mockSchema = z.strictObject({
  description: z.string().optional(),
  model: z.string().optional(),
  pricing: z.strictObject({ inputPerMillion: z.number(), outputPerMillion: z.number() }).optional(),
  scenarios: z.array(
    z.strictObject({
      model: z.string().optional(),
      name: z.string().optional(),
      reply,
      stream: stream.optional(),
      when: when.optional(),
    }),
  ),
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
