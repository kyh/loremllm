import type {
  Choice,
  DelayPart,
  ErrorPart,
  FaultPart,
  FinishPart,
  FinishReason,
  JsonObject,
  JsonPart,
  JsonValue,
  LoremOptions,
  LoremPart,
  MarkdownPart,
  Mock,
  MockOptions,
  OneOfReply,
  ReasoningPart,
  Reply,
  ReplyContext,
  ReplyPart,
  SequenceReply,
  SourcePart,
  TextPart,
  ToolCallPart,
  Usage,
  UsagePart,
} from "./types.ts";

/** Assistant text. */
export const text = (value: string) => ({ text: value, type: "text" }) satisfies TextPart;

/** Text streamed a line at a time, so lists and code blocks arrive whole. */
export const markdown = (value: string) =>
  ({ text: value, type: "markdown" }) satisfies MarkdownPart;

/** Filler text. The same request always gets the same one. */
export const lorem = (options: LoremOptions = {}) =>
  ({ ...options, type: "lorem" }) satisfies LoremPart;

/** A reasoning (thinking) block. */
export const reasoning = (value: string) =>
  ({ text: value, type: "reasoning" }) satisfies ReasoningPart;

/** A tool call. With `output` or `error`, the call is resolved in the same reply. */
export const toolCall = (
  toolName: string,
  input: JsonValue = {},
  options: Pick<ToolCallPart, "error" | "output" | "toolCallId"> = {},
) => ({ ...options, input, toolName, type: "tool-call" }) satisfies ToolCallPart;

const asksForSchema = (
  value: JsonValue | { schema: true; values?: JsonObject },
): value is { schema: true; values?: JsonObject } =>
  typeof value === "object" && value !== null && "schema" in value && value.schema === true;

/** Structured output: the value itself, or `{ schema: true }` to build one from the request's schema. */
export const json = (value: JsonValue | { schema: true; values?: JsonObject }) => {
  const part: JsonPart = asksForSchema(value)
    ? { ...value, type: "json" }
    : { type: "json", value };

  return part;
};

/** A cited source. */
export const source = (options: Omit<SourcePart, "type">) =>
  ({ ...options, type: "source" }) satisfies SourcePart;

/** The token usage to report, in place of the estimate. */
export const usage = (value: Usage) => ({ ...value, type: "usage" }) satisfies UsagePart;

/** How the response ends. */
export const finish = (reason: FinishReason) => ({ reason, type: "finish" }) satisfies FinishPart;

/** A pause in the stream. */
export const delay = (ms: number) => ({ ms, type: "delay" }) satisfies DelayPart;

/** An HTTP error in the endpoint's own shape. After other parts, an error inside the stream. */
export const error = (status: number, options: Omit<ErrorPart, "status" | "type"> = {}) =>
  ({ ...options, status, type: "error" }) satisfies ErrorPart;

/** A connection that breaks. */
export const fault = (
  kind: FaultPart["fault"],
  options: Pick<FaultPart, "afterChunks" | "afterMs"> = {},
) => ({ ...options, fault: kind, type: "fault" }) satisfies FaultPart;

const isSequenceOptions = (value: unknown): value is { loop: boolean } =>
  typeof value === "object" && value !== null && "loop" in value && !("type" in value);

/** A different reply each time the scenario answers in a conversation. The last one repeats, or `{ loop: true }` starts over. */
export const sequence = <PART = ReplyPart, CONTEXT = ReplyContext>(
  ...items: (Reply<NoInfer<PART>, NoInfer<CONTEXT>> | { loop: boolean })[]
) => {
  const options = items.find((item) => isSequenceOptions(item));

  const reply: SequenceReply<PART, CONTEXT> = {
    replies: items.flatMap((item) => (isSequenceOptions(item) ? [] : [item])),
    type: "sequence",
  };

  if (options !== undefined) {
    reply.loop = options.loop;
  }

  return reply;
};

/** One of several replies, drawn by weight. The same request always draws the same one. */
export const oneOf = <PART = ReplyPart, CONTEXT = ReplyContext>(
  choices: Choice<NoInfer<PART>, NoInfer<CONTEXT>>[],
) => {
  const reply: OneOfReply<PART, CONTEXT> = { choices, type: "one-of" };

  return reply;
};

const SLUG = /^[a-z0-9][a-z0-9-]*$/u;

/** A mock: one fake model, the scenarios it answers with, and the MCP server beside it. */
export const defineMock = (slug: string, options: MockOptions) => {
  if (!SLUG.test(slug)) {
    throw new Error(
      `"${slug}" can't be a mock's slug. Use lowercase letters, numbers and hyphens, like "support-bot".`,
    );
  }

  const mock: Mock = { ...options, scenarios: options.scenarios ?? [], slug };

  return mock;
};
