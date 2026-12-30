import { z } from "zod";

import { jsonValue } from "./json.ts";

const requestSchema = z.strictObject({
  body: jsonValue,
  method: z.string(),
  path: z.string(),
});

const contentSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("json"), value: jsonValue }),
  z.strictObject({ text: z.string(), type: z.literal("text") }),
  z.strictObject({ base64: z.string(), type: z.literal("bytes") }),
  z.strictObject({
    events: z.array(z.strictObject({ atMs: z.number().min(0), data: z.string() })),
    type: z.literal("events"),
  }),
]);

const responseSchema = z.strictObject({
  atMs: z.number().min(0),
  content: contentSchema,
  headers: z.record(z.string(), z.string()),
  status: z.int().min(200).max(599),
});

const exchangeSchema = z.strictObject({ request: requestSchema, response: responseSchema });

/** Checks what a recording file holds. */
export const recordingSchema = z.strictObject({
  exchanges: z.array(exchangeSchema),
  version: z.literal(1),
});

/**
 * What was asked. `path` runs from the version on, such as `/v1/chat/completions`, and is `mcp` for an
 * MCP message. `body` is null when there was none.
 */
export type RecordedRequest = z.infer<typeof requestSchema>;

/** What came back. `atMs` is how long a whole body took, or the headers of a stream. */
export type RecordedResponse = z.infer<typeof responseSchema>;

/** One request and what the provider answered. */
export type Exchange = z.infer<typeof exchangeSchema>;

/** One file: a conversation, or everything asked of an MCP server. */
export type Recording = z.infer<typeof recordingSchema>;
