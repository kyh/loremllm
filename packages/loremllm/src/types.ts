import type { McpDefinition } from "./mcp/types.ts";

export type MaybePromise<T> = T | Promise<T>;

export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };

export interface JsonObject {
  [key: string]: JsonValue;
}

/** The wire formats a mock answers in. */
export type Endpoint =
  | "ai-sdk-ui"
  | "anthropic-messages"
  | "eve"
  | "mcp"
  | "openai-chat"
  | "openai-responses";

/** The finish reasons a reply can end with, named as the AI SDK names them. */
export type FinishReason = "content-filter" | "length" | "stop" | "tool-calls";

/** A RegExp as a JSON mock writes it. */
export interface RegexSource {
  regex: string;
  flags?: string;
}

/** A string matches text that contains it, ignoring case. A RegExp is tested as written. */
export type TextMatch = string | RegExp | RegexSource;

/** A length, or a `[min, max]` range one is drawn from. */
export type Range = number | [number, number];

export interface LoremOptions {
  words?: Range;
  sentences?: Range;
  paragraphs?: Range;
  /** Words to build the text from, in place of the usual Latin. */
  vocabulary?: string[];
}

export interface Usage {
  inputTokens?: number;
  outputTokens?: number;
  cachedInputTokens?: number;
  reasoningTokens?: number;
}

export interface TextPart {
  type: "text";
  text: string;
}

export interface MarkdownPart {
  type: "markdown";
  text: string;
}

export interface LoremPart extends LoremOptions {
  type: "lorem";
}

export interface ReasoningPart {
  type: "reasoning";
  text: string;
}

export interface ToolCallPart {
  type: "tool-call";
  toolName: string;
  input: JsonValue;
  toolCallId?: string;
  /** Resolves the call: AI SDK and eve clients get the result with it. */
  output?: JsonValue;
  /** Fails the call: AI SDK and eve clients get this message with it. */
  error?: string;
}

/** Structured output: a fixed `value`, or one built from the request's schema. */
export type JsonPart =
  | { type: "json"; value: JsonValue }
  | { type: "json"; schema: true; values?: JsonObject };

export interface SourcePart {
  type: "source";
  url: string;
  title?: string;
}

export interface UsagePart extends Usage {
  type: "usage";
}

export interface FinishPart {
  type: "finish";
  reason: FinishReason;
}

export interface DelayPart {
  type: "delay";
  ms: number;
}

export interface ErrorPart {
  type: "error";
  /** An HTTP status. From an MCP tool, a JSON-RPC code. */
  status: number;
  message?: string;
  /** Seconds, sent as the `retry-after` header. */
  retryAfter?: number;
}

export interface FaultPart {
  type: "fault";
  fault: "abort" | "malformed" | "timeout";
  /** How many content chunks arrive first. By default, everything before the fault does. */
  afterChunks?: number;
  /** For `timeout`: how long the connection hangs before it closes. */
  afterMs?: number;
}

/** One piece of a reply, once every choice in it has been made. */
export type ReplyPart =
  | DelayPart
  | ErrorPart
  | FaultPart
  | FinishPart
  | JsonPart
  | LoremPart
  | MarkdownPart
  | ReasoningPart
  | SourcePart
  | TextPart
  | ToolCallPart
  | UsagePart;

/** Plays its replies in order, one each time the scenario answers in a conversation. */
export interface SequenceReply<PART = ReplyPart, CONTEXT = ReplyContext> {
  type: "sequence";
  replies: Reply<PART, CONTEXT>[];
  loop?: boolean;
}

export interface Choice<PART = ReplyPart, CONTEXT = ReplyContext> {
  /** Shown in the `loremllm-result` header, and what a pin names. */
  name?: string;
  /** Its share of the draw, against the other weights. 1 by default. */
  weight?: number;
  reply: Reply<PART, CONTEXT>;
}

/** Draws one of its choices by weight, from the request's seed. */
export interface OneOfReply<PART = ReplyPart, CONTEXT = ReplyContext> {
  type: "one-of";
  choices: Choice<PART, CONTEXT>[];
}

export type ReplyFunction<PART = ReplyPart, CONTEXT = ReplyContext> = (
  context: CONTEXT,
) => MaybePromise<Reply<PART, CONTEXT>>;

export type Reply<PART = ReplyPart, CONTEXT = ReplyContext> =
  | PART
  | SequenceReply<PART, CONTEXT>
  | OneOfReply<PART, CONTEXT>
  | ReplyFunction<PART, CONTEXT>
  | Reply<PART, CONTEXT>[];

export interface MockTextContent {
  type: "text";
  text: string;
}

export interface MockToolCallContent {
  type: "tool-call";
  toolCallId: string;
  toolName: string;
  input: JsonValue;
}

export interface MockToolResultContent {
  type: "tool-result";
  toolCallId: string;
  toolName: string;
  output:
    | { type: "error-json" | "json"; value: JsonValue }
    | { type: "error-text" | "text"; value: string };
}

/** A message of the conversation, whatever format it arrived in. Reads as an AI SDK `ModelMessage`. */
export type MockMessage =
  | { role: "system"; content: string }
  | { role: "user"; content: MockTextContent[] }
  | { role: "assistant"; content: (MockTextContent | MockToolCallContent)[] }
  | { role: "tool"; content: MockToolResultContent[] };

export interface ReplyContext {
  messages: MockMessage[];
  /** Text of the last user message. */
  lastUserMessage: string;
  /** The tool results the request ends with, by tool name. */
  toolResults: Record<string, JsonValue>;
  /** What the scenario's RegExp condition matched. */
  match: RegExpExecArray | undefined;
  turn: number;
  model: string;
  headers: Record<string, string>;
  metadata: JsonObject;
  /** The request's seed, for randomness of your own. */
  seed: string;
}

export interface SemanticMatch {
  text: string;
  /** Lowest cosine similarity that matches. 0.5 by default, 0.4 for a hosted mock. */
  threshold?: number;
}

export interface ToolResultMatch {
  name: string;
  output?: JsonValue;
  isError?: boolean;
}

/** The conditions of a scenario. All of them must pass. */
export interface When {
  /** The last user message, when the request ends with it. */
  prompt?: TextMatch;
  system?: TextMatch;
  /** The last user message is close in meaning to this text. */
  semantic?: string | SemanticMatch;
  /** 1 is the first user message. */
  turn?: number;
  model?: TextMatch;
  header?: Record<string, string>;
  /** The request offers every one of these tools. */
  tools?: string[];
  /** The request ends with a result of this tool. */
  toolResult?: string | ToolResultMatch;
  /** The request asks for structured output, or for the schema of this name. */
  schema?: true | string;
  endpoint?: Endpoint | Endpoint[];
  anyOf?: When[];
  not?: When;
}

/** One chunk of a reply about to be sent, as `chunkDelayMs` sees it. */
export interface StreamChunk {
  type: "reasoning" | "source" | "text" | "tool-call" | "tool-result";
  text: string;
}

export type ChunkDelay = Range | ((chunk: StreamChunk) => Range | undefined);

export interface StreamSettings {
  /** Wait before the first content chunk. 200 by default. */
  initialDelayMs?: number;
  /** How text is split: by `"word"` (the default), by `"line"`, or into what a RegExp matches. */
  chunking?: "line" | "word" | RegExp | RegexSource;
  /** Wait between chunks. `[10, 30]` by default. */
  chunkDelayMs?: ChunkDelay;
  /** Extra wait before each tool call. 300 by default. */
  toolDelayMs?: number;
  /** `"steady"` by default, `"bursty"` groups chunks between pauses, `"jitter"` varies widely. */
  pattern?: "bursty" | "jitter" | "steady";
}

export interface Scenario {
  name?: string;
  /** Leave out to match every request. */
  when?: When;
  reply: Reply;
  /** Overrides the mock's own settings. */
  stream?: StreamSettings;
  /** Overrides the model name the mock reports. */
  model?: string;
}

export interface Pricing {
  inputPerMillion: number;
  outputPerMillion: number;
}

export type Visibility = "private" | "public";

export interface MockOptions {
  /** The model name a response reports. By default, the one the request asked for. */
  model?: string;
  description?: string;
  stream?: StreamSettings;
  /** What the mock answers as a model. */
  scenarios?: Scenario[];
  /** What the mock answers as an MCP server. */
  mcp?: McpDefinition;
  /** Changes every random draw the mock makes. */
  seed?: string;
  /** Rates for the cost a response reports. Without them no cost is. */
  pricing?: Pricing;
  /** Who can call it once it's hosted: anyone, or requests with a project key. `"private"` by default. */
  visibility?: Visibility;
}

export interface Mock extends MockOptions {
  slug: string;
  scenarios: Scenario[];
}

/** Stream timing: as the mock sets it, ten times quicker, or none. */
export type Latency = "fast" | "none" | "real";

/**
 * Runs a step of an answer and returns what it returns. A server that takes mocks from people it
 * doesn't know passes one that stops a step which takes too long, such as a slow RegExp.
 */
export type Guard = <RESULT>(run: () => RESULT) => RESULT;

/** A request in the shape scenarios match on, whatever format it arrived in. */
export interface MockRequest {
  endpoint: Endpoint;
  messages: MockMessage[];
  system: string;
  lastUserMessage: string;
  toolResults: MockToolResultContent[];
  tools: string[];
  /** The structured output the request asks for. */
  schema: { name: string | undefined; schema: JsonObject | undefined } | undefined;
  model: string;
  headers: Record<string, string>;
  metadata: JsonObject;
  stream: boolean;
  conversationId: string;
  turn: number;
}
