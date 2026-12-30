import {
  createMcpHandler,
  McpServer,
  ProtocolError,
  ProtocolErrorCode,
  ResourceNotFoundError,
  UriTemplate,
} from "@modelcontextprotocol/server";
import type {
  CallToolResult,
  GetPromptResult,
  ReadResourceResult,
  ServerCapabilities,
  ServerContext,
  ServerEventBus,
} from "@modelcontextprotocol/server";

import type { RequestLog } from "../engine.ts";
import { connectionClosed } from "../frames.ts";
import { isString } from "../guards.ts";
import { isJsonObject, jsonObject, parseJson } from "../json.ts";
import { asError, MockProblemError, toProblem } from "../problem.ts";
import type { ConversationStore } from "../store.ts";
import { createTemplater } from "../template.ts";
import type { Guard, JsonObject, Latency, Mock, MockRequest } from "../types.ts";
import { matchTool } from "./match.ts";
import { toJsonSchema } from "./schema.ts";
import { inputMismatch, playToolReply, resolveToolReply, toToolResult } from "./tool.ts";
import type { McpCall, McpDefinition, McpPrompt, McpResource } from "./types.ts";

type Headers = Record<string, string>;

export type WatchMcp = (changed: () => void) => () => void;

/** What an engine shares with its MCP server, so both keep one log, one seed and one memory. */
export interface McpRuntime {
  mock: Mock;
  store: ConversationStore;
  guard: Guard;
  maxPlaceholderChars: number;
  watch: WatchMcp | undefined;
  latencyOf: (headers: Headers) => Latency;
  pinOf: (headers: Headers, scenario: string) => string | undefined;
  readHeaders: (headers: globalThis.Headers) => Headers;
  record: (log: RequestLog) => void;
  seedOf: (headers: Headers, scenario: string, content: string) => string;
}

const CONVERSATION = "mcp";

const CONNECTION_CLOSED = -32_000;

const definitionOf = (mock: Mock) => {
  if (mock.mcp === undefined) {
    throw new MockProblemError(
      "invalid-request",
      `${mock.slug} has no mcp block, so it isn't an MCP server.`,
    );
  }

  return mock.mcp;
};

const createLog = (call: McpCall, headers: Headers) => {
  const request: MockRequest = {
    conversationId: headers["loremllm-conversation-id"] ?? CONVERSATION,
    endpoint: "mcp",
    headers,
    lastUserMessage: "",
    messages: [],
    metadata: {},
    model: "",
    schema: undefined,
    stream: false,
    system: "",
    toolResults: [],
    tools: [],
    turn: 0,
  };

  const log: RequestLog & { mcp: McpCall } = {
    at: new Date().toISOString(),
    chunks: [],
    error: undefined,
    id: `req_${crypto.randomUUID().replaceAll("-", "")}`,
    mcp: call,
    parts: [],
    request,
    result: undefined,
    scenario: undefined,
    status: 200,
    trace: [],
    usage: undefined,
  };

  return log;
};

type Log = ReturnType<typeof createLog>;

const writtenObject = (result: CallToolResult | GetPromptResult | ReadResourceResult) => {
  const written = parseJson(JSON.stringify(result));

  return isJsonObject(written) ? written : undefined;
};

const toProtocolError = (error: Error, log: Log) => {
  if (error instanceof ProtocolError) {
    return error;
  }

  const problem = toProblem(error);
  log.status = problem.status;
  log.error = problem.message;

  return new ProtocolError(ProtocolErrorCode.InternalError, problem.message, {
    type: problem.type,
  });
};

const findResource = (resources: McpResource[], uri: string) => {
  const fixed = resources.find((resource) => resource.uri === uri);

  if (fixed !== undefined) {
    return { params: {}, resource: fixed };
  }

  for (const resource of resources) {
    if (resource.uriTemplate !== undefined) {
      const params = new UriTemplate(resource.uriTemplate).match(uri);

      if (params !== null) {
        return { params, resource };
      }
    }
  }

  throw new ResourceNotFoundError(uri);
};

const promptMessages = async (
  { guard, maxPlaceholderChars }: McpRuntime,
  prompt: McpPrompt,
  input: Record<string, string>,
  seed: string,
) => {
  const missing = prompt.arguments?.find(
    (argument) => argument.required === true && input[argument.name] === undefined,
  );

  if (missing !== undefined) {
    throw new ProtocolError(
      ProtocolErrorCode.InvalidParams,
      `The prompt ${prompt.name} needs the argument "${missing.name}".`,
    );
  }

  if (!Array.isArray(prompt.messages)) {
    return await prompt.messages(input);
  }

  const { messages } = prompt;

  const { fillText } = await createTemplater(
    messages,
    { arguments: input },
    seed,
    maxPlaceholderChars,
  );

  return guard(() =>
    messages.map(({ content, role }) => ({
      content: content.type === "text" ? { ...content, text: fillText(content.text) } : content,
      role,
    })),
  );
};

const listTools = ({ tools = {} }: McpDefinition) =>
  Object.entries(tools).map(([name, tool]) => ({
    annotations: tool.annotations,
    description: tool.description,
    inputSchema: { ...toJsonSchema(tool.inputSchema ?? {}), type: "object" as const },
    name,
    outputSchema: tool.outputSchema === undefined ? undefined : toJsonSchema(tool.outputSchema),
    title: tool.title,
  }));

const listed = ({ description, mimeType, name, title }: McpResource) => ({
  description,
  mimeType,
  name,
  title,
});

/**
 * A server for the mock's `mcp` block. `drop` is how a scripted fault breaks the connection; by
 * default the server closes its transport. `listChanged` promises notifications when a list changes.
 */
export const createMcpServer = (
  runtime: McpRuntime,
  { drop, listChanged = false }: { drop?: () => void; listChanged?: boolean } = {},
) => {
  const { guard, maxPlaceholderChars, mock, store } = runtime;
  const definition = definitionOf(mock);
  const { prompts, resources, tools } = definition;

  const capabilities: ServerCapabilities = {};
  const lists = { listChanged };

  if (prompts !== undefined) {
    capabilities.prompts = lists;
  }

  if (resources !== undefined) {
    capabilities.resources = lists;
  }

  if (tools !== undefined) {
    capabilities.tools = lists;
  }

  const mcp = new McpServer(
    { name: definition.name ?? mock.slug, version: definition.version ?? "1.0.0" },
    { capabilities, instructions: definition.instructions },
  );

  const { server } = mcp;

  const breakConnection = async () => {
    if (drop === undefined) {
      await mcp.close();
    } else {
      drop();
    }
  };

  const answer = async <RESULT extends CallToolResult | GetPromptResult | ReadResourceResult>(
    call: Pick<McpCall, "arguments" | "method" | "name">,
    context: ServerContext,
    run: (log: Log, headers: Headers) => Promise<RESULT>,
  ) => {
    const incoming = context.http?.req?.headers;
    const headers = incoming === undefined ? {} : runtime.readHeaders(incoming);
    const log = createLog({ ...call, error: undefined, result: undefined }, headers);

    try {
      const result = await run(log, headers);
      log.mcp.result = writtenObject(result);
      runtime.record(log);

      return result;
    } catch (error) {
      const failure = toProtocolError(asError(error) ? error : new Error("The mock failed."), log);

      log.mcp.error = { code: failure.code, message: failure.message };

      if (log.status === 200) {
        log.status = failure.code;
      }

      if (log.scenario === undefined) {
        log.error ??= failure.message;
      }

      runtime.record(log);

      throw failure;
    }
  };

  const callTool = async (
    name: string,
    input: JsonObject,
    context: ServerContext,
    log: Log,
    headers: Headers,
  ) => {
    const tool = Object.hasOwn(tools ?? {}, name) ? tools?.[name] : undefined;

    if (tool === undefined) {
      throw new ProtocolError(ProtocolErrorCode.InvalidParams, `Tool ${name} not found`);
    }

    const mismatch = guard(() => inputMismatch(input, tool));

    if (mismatch !== undefined) {
      const message = `Input validation error: Invalid arguments for tool ${name}: ${mismatch}`;
      log.status = 400;
      log.error = message;

      const refused: CallToolResult = {
        content: [{ text: message, type: "text" }],
        isError: true,
      };

      return refused;
    }

    const latency = runtime.latencyOf(headers);
    const { best, trace } = guard(() => matchTool(tools ?? {}, name, { headers, input }));
    log.trace = trace;

    if (best === undefined) {
      throw new MockProblemError(
        "no-scenario-matched",
        `No scenario of the tool ${name} matched the arguments ${JSON.stringify(input)}.`,
      );
    }

    const { label, scenario } = best;
    log.scenario = label;

    const { parts, result } = await resolveToolReply({
      context: { headers, input, seed: runtime.seedOf(headers, label, JSON.stringify(input)) },
      conversationId: log.request.conversationId,
      guard,
      label,
      maxPlaceholderChars,
      pin: runtime.pinOf(headers, label),
      scenario,
      store,
      tool,
    });

    log.result = result;
    const token = context.mcpReq._meta?.progressToken;

    const ending = await playToolReply({
      latency,
      parts,
      progress: async (progress, total) => {
        if (token !== undefined) {
          await context.mcpReq.notify({
            method: "notifications/progress",
            params: { progress, progressToken: token, total },
          });
        }
      },
      signal: context.mcpReq.signal,
    });

    if (ending?.type === "fault") {
      await breakConnection();

      throw new ProtocolError(CONNECTION_CLOSED, connectionClosed().message);
    }

    if (ending?.type === "error") {
      throw new ProtocolError(ending.status, ending.message ?? "The mock scripted this error.");
    }

    return server.projectCallToolResult(
      toToolResult(parts, tool),
      tool.outputSchema === undefined ? undefined : toJsonSchema(tool.outputSchema),
    );
  };

  if (tools !== undefined) {
    server.setRequestHandler("tools/list", () => ({ tools: listTools(definition) }));

    server.setRequestHandler("tools/call", async ({ params }, context) => {
      const input = jsonObject.parse(params.arguments ?? {});

      return await answer(
        { arguments: input, method: "tools/call", name: params.name },
        context,
        async (log, headers) => await callTool(params.name, input, context, log, headers),
      );
    });
  }

  if (resources !== undefined) {
    server.setRequestHandler("resources/list", () => ({
      resources: resources.flatMap((resource) =>
        resource.uri === undefined ? [] : [{ ...listed(resource), uri: resource.uri }],
      ),
    }));

    server.setRequestHandler("resources/templates/list", () => ({
      resourceTemplates: resources.flatMap((resource) =>
        resource.uriTemplate === undefined
          ? []
          : [{ ...listed(resource), uriTemplate: resource.uriTemplate }],
      ),
    }));

    server.setRequestHandler(
      "resources/read",
      async ({ params: { uri } }, context) =>
        await answer(
          { arguments: {}, method: "resources/read", name: uri },
          context,
          async (log, headers) => {
            const { params, resource } = guard(() => findResource(resources, uri));
            log.scenario = resource.name;
            const { blob, mimeType, text = "" } = resource;

            if (blob !== undefined) {
              return { contents: [{ blob, mimeType, uri }] };
            }

            const { fillText } = await createTemplater(
              text,
              { params, uri },
              runtime.seedOf(headers, resource.name, uri),
              maxPlaceholderChars,
            );

            return {
              contents: [
                {
                  mimeType,
                  text: isString(text) ? guard(() => fillText(text)) : await text({ params, uri }),
                  uri,
                },
              ],
            };
          },
        ),
    );
  }

  if (prompts !== undefined) {
    server.setRequestHandler("prompts/list", () => ({
      prompts: prompts.map(({ arguments: input, description, name, title }) => ({
        arguments: input,
        description,
        name,
        title,
      })),
    }));

    server.setRequestHandler("prompts/get", async ({ params }, context) => {
      const { arguments: input = {}, name } = params;

      return await answer(
        { arguments: input, method: "prompts/get", name },
        context,
        async (log, headers) => {
          const prompt = prompts.find((candidate) => candidate.name === name);

          if (prompt === undefined) {
            throw new ProtocolError(ProtocolErrorCode.InvalidParams, `Prompt ${name} not found`);
          }

          log.scenario = name;
          const seed = runtime.seedOf(headers, name, JSON.stringify(input));

          return {
            description: prompt.description,
            messages: await promptMessages(runtime, prompt, input, seed),
          };
        },
      );
    });
  }

  return mcp;
};

const LISTS = ["tools_list_changed", "prompts_list_changed", "resources_list_changed"] as const;

const toEventBus = (watch: WatchMcp) =>
  ({
    publish: () => {
      throw new Error("Only the engine's watchMcp reports changes.");
    },
    subscribe: (listener) =>
      watch(() => {
        for (const kind of LISTS) {
          listener({ kind });
        }
      }),
  }) satisfies ServerEventBus;

type Break = Promise<"broken">;

const breakable = (body: ReadableStream<Uint8Array>, fault: Break) => {
  const reader = body.getReader();

  return new ReadableStream<Uint8Array>({
    cancel: async (reason) => {
      await reader.cancel(reason);
    },
    pull: async (controller) => {
      const read = await Promise.race([fault, reader.read()]);

      if (read === "broken") {
        controller.error(connectionClosed());
      } else if (read.done) {
        controller.close();
      } else {
        controller.enqueue(read.value);
      }
    },
  });
};

/**
 * Answers one Streamable HTTP request. Every request stands alone, as the 2026-07-28 protocol has
 * it, and clients of the older one are served the same way, without a session.
 */
export const answerMcp = async (runtime: McpRuntime, request: Request) => {
  definitionOf(runtime.mock);
  const fault = Promise.withResolvers<"broken">();

  const { watch } = runtime;

  const handler = createMcpHandler(
    ({ era }) =>
      createMcpServer(runtime, {
        drop: () => {
          fault.resolve("broken");
        },
        listChanged: watch !== undefined && era === "modern",
      }),
    watch === undefined ? {} : { bus: toEventBus(watch) },
  );

  const response = await Promise.race([fault.promise, handler.fetch(request)]);

  if (response === "broken") {
    throw connectionClosed();
  }

  return response.body === null
    ? response
    : new Response(breakable(response.body, fault.promise), response);
};
