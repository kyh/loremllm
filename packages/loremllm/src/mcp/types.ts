import type {
  DelayPart,
  ErrorPart,
  FaultPart,
  JsonObject,
  JsonPart,
  JsonValue,
  LoremPart,
  MarkdownPart,
  MaybePromise,
  RegexSource,
  Reply,
  TextPart,
} from "../types.ts";

export interface ImagePart {
  type: "image";
  /** The image as base64. */
  data: string;
  mimeType: string;
}

export interface ResourceLinkPart {
  type: "resource-link";
  uri: string;
  /** The uri by default. */
  name?: string;
  title?: string;
  description?: string;
  mimeType?: string;
}

export interface ToolErrorPart {
  type: "tool-error";
  text: string;
}

/** One piece of what a tool returns. */
export type McpReplyPart =
  | DelayPart
  | ErrorPart
  | FaultPart
  | ImagePart
  | JsonPart
  | LoremPart
  | MarkdownPart
  | ResourceLinkPart
  | TextPart
  | ToolErrorPart;

/** What a reply function gets for a tool call. */
export interface McpCallContext {
  /** The call's arguments. */
  input: JsonObject;
  /** The HTTP request's headers without credentials. Empty over other transports. */
  headers: Record<string, string>;
  /** The call's seed, for randomness of your own. */
  seed: string;
}

export type McpReply = Reply<McpReplyPart, McpCallContext>;

/** A value to compare an argument with. Objects match in part, and a RegExp tests a string. */
export type McpInputMatch =
  | JsonValue
  | RegExp
  | RegexSource
  | McpInputMatch[]
  | { [key: string]: McpInputMatch };

/** The conditions of a tool's scenario. All of them must pass. */
export interface McpWhen {
  /** The call's arguments include these. */
  input?: { [key: string]: McpInputMatch };
  header?: Record<string, string>;
  /** Any one of these passes. */
  anyOf?: McpWhen[];
  not?: McpWhen;
}

export interface McpScenario {
  name?: string;
  /** Leave out to match every call. */
  when?: McpWhen;
  reply: McpReply;
}

/** A schema that can say itself as JSON Schema: Zod 4.2 or later, ArkType, Valibot's adapter. */
export interface McpSchemaSource {
  "~standard": {
    jsonSchema: { input: (options: { target: "draft-2020-12" }) => object };
  };
}

export interface McpTool {
  title?: string;
  description?: string;
  /** JSON Schema, or a Zod schema. Takes any arguments by default. */
  inputSchema?: JsonObject | McpSchemaSource;
  outputSchema?: JsonObject | McpSchemaSource;
  /** Hints for the client, such as `readOnlyHint`. */
  annotations?: McpToolAnnotations;
  scenarios: McpScenario[];
}

export interface McpToolAnnotations {
  title?: string;
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
}

/** What a resource function gets. */
export interface McpResourceContext {
  uri: string;
  /** What the parts of a `uriTemplate` matched. */
  params: Record<string, string | string[]>;
}

interface McpResourceBase {
  name: string;
  title?: string;
  description?: string;
  mimeType?: string;
  /** What reading it returns. */
  text?: string | ((context: McpResourceContext) => MaybePromise<string>);
  /** Binary content as base64, in place of `text`. */
  blob?: string;
}

/** A resource at one `uri`, or a family of them at a `uriTemplate` such as `orders://{id}`. */
export type McpResource =
  | (McpResourceBase & { uri: string; uriTemplate?: never })
  | (McpResourceBase & { uriTemplate: string; uri?: never });

export interface McpPromptArgument {
  name: string;
  description?: string;
  required?: boolean;
}

export type McpPromptContent =
  | { type: "text"; text: string }
  | { type: "image"; data: string; mimeType: string };

export interface McpPromptMessage {
  role: "assistant" | "user";
  content: McpPromptContent;
}

export interface McpPrompt {
  name: string;
  title?: string;
  description?: string;
  arguments?: McpPromptArgument[];
  messages:
    | McpPromptMessage[]
    | ((input: Record<string, string>) => MaybePromise<McpPromptMessage[]>);
}

/** The MCP server a mock is, named as the MCP spec names things. */
export interface McpDefinition {
  /** The server's name. The mock's slug by default. */
  name?: string;
  version?: string;
  /** What the server tells the model about itself. */
  instructions?: string;
  tools?: Record<string, McpTool>;
  resources?: McpResource[];
  prompts?: McpPrompt[];
}

/** One MCP request a mock answered. */
export interface McpCall {
  method: "prompts/get" | "resources/read" | "tools/call";
  /** The tool, the prompt, or the resource's uri. */
  name: string;
  arguments: JsonObject;
  /** The result as the client got it. Undefined when it got an error. */
  result: JsonObject | undefined;
  /** The JSON-RPC error it got instead. A dropped connection is -32000. */
  error: { code: number; message: string } | undefined;
}
