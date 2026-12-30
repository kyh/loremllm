import { z } from "zod";

import type { JsonObject } from "./fields.ts";
import { jsonObject, jsonValue } from "./fields.ts";
import { newScenario } from "./scenario-draft.ts";

const content = z.union([
  z.string().transform((text) => [{ text, type: "text" }] satisfies JsonObject[]),
  z.array(jsonObject),
]);

const loggedRequest = z.object({
  lastUserMessage: z.string().catch(""),
  messages: z.array(z.object({ content, role: z.string() })).catch([]),
  model: z.string().catch(""),
  toolResults: z.array(z.object({ output: jsonValue.optional(), toolName: z.string() })).catch([]),
});

const mcpCall = z.object({
  arguments: jsonValue.optional(),
  error: jsonValue.optional(),
  method: z.string(),
  name: z.string(),
  result: jsonValue.optional(),
});

const requestLog = z.object({
  chunks: z.array(z.object({ atMs: z.number(), data: z.string() })).catch([]),
  error: z.string().optional().catch(undefined),
  mcp: mcpCall.optional().catch(undefined),
  parts: z.array(jsonObject).catch([]),
  request: loggedRequest.catch({ lastUserMessage: "", messages: [], model: "", toolResults: [] }),
  result: z.string().nullable().catch(null),
  scenario: z.string().nullable().catch(null),
  status: z.number().catch(0),
  trace: z
    .array(
      z.object({
        conditions: z.array(z.object({ condition: z.string(), passed: z.boolean() })).catch([]),
        passed: z.boolean(),
        scenario: z.string(),
        similarity: z.number().nullable().catch(null),
      }),
    )
    .catch([]),
  trimmed: z.boolean().catch(false),
});

export type RequestLog = z.infer<typeof requestLog>;

export const readLog = (log: JsonObject) => requestLog.parse(log);

const toolCall = z.object({
  input: jsonValue,
  toolName: z.string(),
  type: z.literal("tool-call"),
});

const toolResult = z.object({
  output: z.object({ value: jsonValue }),
  toolName: z.string(),
  type: z.literal("tool-result"),
});

const written = z.object({ text: z.string(), type: z.string() });

/** One line for a message or a reply part. */
export const describePart = (part: JsonObject) => {
  const call = toolCall.safeParse(part);

  if (call.success) {
    const { input, toolName } = call.data;

    return { label: `tool-call ${toolName}`, text: JSON.stringify(input, null, 2) };
  }

  const result = toolResult.safeParse(part);

  if (result.success) {
    const { output, toolName } = result.data;

    return { label: `tool-result ${toolName}`, text: JSON.stringify(output.value, null, 2) };
  }

  const text = written.safeParse(part);

  if (text.success) {
    return { label: text.data.type === "text" ? "" : text.data.type, text: text.data.text };
  }

  const { type, ...rest } = part;

  return { label: z.string().catch("part").parse(type), text: JSON.stringify(rest) };
};

/** A scenario that matches a request like this one, with its reply still to write. */
export const scenarioFromRequest = ({ request }: RequestLog) => {
  const [answered] = request.toolResults;

  return answered === undefined
    ? newScenario("prompt", { text: request.lastUserMessage })
    : newScenario("toolResult", { name: answered.toolName });
};
