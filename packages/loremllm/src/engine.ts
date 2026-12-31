import { createMemoryEveSessionStore } from "@loremllm/eve";
import type { EveSessionStore } from "@loremllm/eve";
import { z } from "zod";

import type { TimedFrame, Wire, WireReply } from "./frames.ts";
import {
  connectionClosed,
  contentParts,
  createSplitter,
  hangMs,
  playFrames,
  timeFrames,
  wait,
} from "./frames.ts";
import { jsonValue } from "./json.ts";
import { embedLocally } from "./local-embed.ts";
import type { McpServer } from "@modelcontextprotocol/server";
import type { Embed, ScenarioTrace } from "./match.ts";
import { createSimilarity, matchScenario, scenarioLabel, toolResultsByName } from "./match.ts";
import type { McpRuntime, WatchMcp } from "./mcp/server.ts";
import type { McpCall } from "./mcp/types.ts";
import { asError, MockProblemError, toProblem } from "./problem.ts";
import { createRandom, hashText } from "./random.ts";
import type { ParsedRequest } from "./request.ts";
import { completeRequest, requestContent } from "./request.ts";
import type { ResolvedPart } from "./resolve.ts";
import { resolveReply } from "./resolve.ts";
import type { ConversationStore } from "./store.ts";
import { createMemoryStore } from "./store.ts";
import type {
  ErrorPart,
  FinishReason,
  Guard,
  JsonValue,
  Latency,
  Mock,
  MockMessage,
  MockRequest,
  MockTextContent,
  MockToolCallContent,
  Scenario,
  StreamSettings,
} from "./types.ts";
import type { ReportedUsage } from "./usage.ts";
import { reportUsage, requestTokens } from "./usage.ts";
import { parseUiChat, uiChatWire } from "./wire/ai-sdk-ui.ts";
import { createMessagesWire, parseMessages } from "./wire/anthropic.ts";
import { handleEve } from "./wire/eve.ts";
import { createChatWire, parseChat } from "./wire/openai-chat.ts";
import { answerEmbeddings } from "./wire/openai-embeddings.ts";
import type { PreviousResponse } from "./wire/openai-responses.ts";
import { createResponsesWire, parseResponses, responseId } from "./wire/openai-responses.ts";

/** One request a mock answered, and why it answered as it did. */
export interface RequestLog {
  id: string;
  /** ISO time the request arrived. */
  at: string;
  /** The request as scenarios saw it, without its credentials. */
  request: MockRequest;
  status: number;
  /** The scenario that answered, by name or place. Undefined when none did. */
  scenario: string | undefined;
  /** The `oneOf` result that was picked. */
  result: string | undefined;
  /** How every scenario compared. */
  trace: ScenarioTrace[];
  parts: ResolvedPart[];
  /** What was written, and how many milliseconds after the request. */
  chunks: { atMs: number; data: string }[];
  usage: ReportedUsage | undefined;
  /** Why LoremLLM couldn't answer. */
  error: string | undefined;
  /** What was asked and answered, when the request came over MCP. */
  mcp?: McpCall;
}

export interface MockEngineOptions {
  /** Used in place of the mock's own seed. */
  seed?: string;
  /** Stream timing, unless a request asks for its own. `"real"` by default. */
  latency?: Latency;
  /** Embeds text for `semantic` conditions. By default a small model on this machine does. */
  embed?: Embed;
  /** Lowest similarity a `semantic` condition matches at when it sets none. Fits it to `embed`. 0.5 by default. */
  semanticThreshold?: number;
  store?: ConversationStore;
  eveSessionStore?: EveSessionStore;
  /** The result to pick for a scenario, by scenario. */
  pins?: ReadonlyMap<string, string>;
  /** Called as soon as a scenario is chosen, before another request is matched. */
  onMatch?: (scenario: Scenario) => void;
  /** Called for every request, before its reply is sent. */
  onRequest?: (log: RequestLog) => void;
  /** How many requests to remember. 1,000 by default. */
  maxRequests?: number;
  /** Runs matching, rendering and chunking. By default nothing limits them. */
  guard?: Guard;
  /** The most characters `{{placeholders}}` can add to a reply. No limit by default. */
  maxPlaceholderChars?: number;
  /**
   * Called when an MCP client starts to listen for changes. Call `changed` each time the mock's
   * tools, resources or prompts may have changed, until the returned function is called. Without
   * it, clients can't listen.
   */
  watchMcp?: WatchMcp;
}

export interface MockEngine {
  /** Answers a request to any of the mock's endpoints, by the end of its path. */
  handle: (request: Request) => Promise<Response>;
  /** The same as a `fetch`, for a client that takes one. */
  fetch: typeof globalThis.fetch;
  /** The requests answered so far, oldest first. */
  requests: readonly RequestLog[];
  /** A new MCP server for the mock's `mcp` block, to connect to a transport of your own. */
  createMcpServer: () => Promise<McpServer>;
  /** Forgets every request and conversation. */
  reset: () => Promise<void>;
}

const CREDENTIALS = new Set(["api-key", "authorization", "cookie", "x-api-key"]);

const LATENCY = z.enum(["fast", "none", "real"]);

const readHeaders = (headers: Headers) =>
  Object.fromEntries([...headers].filter(([name]) => !CREDENTIALS.has(name)));

const readBody = async (request: Request) => {
  try {
    const body: unknown = await request.json();

    return jsonValue.parse(body);
  } catch {
    throw new MockProblemError("invalid-request", "The request body must be valid JSON.");
  }
};

const isHttpError = (parts: ResolvedPart[], stream: boolean) => {
  const index = parts.findIndex((part) => part.type === "error");
  const part = parts[index];

  return part?.type === "error" && (!stream || contentParts(parts.slice(0, index)).length === 0)
    ? part
    : undefined;
};

const finishReasonOf = (parts: ResolvedPart[], request: MockRequest) => {
  const stated = parts.findLast((part) => part.type === "finish");
  const resolves = request.endpoint === "ai-sdk-ui";

  const calls = parts.some(
    (part) =>
      part.type === "tool-call" &&
      !(resolves && (part.output !== undefined || part.error !== undefined)),
  );

  const reason: FinishReason = stated?.reason ?? (calls ? "tool-calls" : "stop");

  return reason;
};

const toMessage = (parts: ResolvedPart[]) => {
  const message: MockMessage = {
    content: contentParts(parts).flatMap<MockTextContent | MockToolCallContent>((part) => {
      if (part.type === "tool-call") {
        const { input, toolCallId, toolName } = part;

        return [{ input, toolCallId, toolName, type: "tool-call" }];
      }

      return part.type === "text" || part.type === "json"
        ? [{ text: part.text, type: "text" }]
        : [];
    }),
    role: "assistant",
  };

  return message;
};

const messagesValue = z.array(
  z.custom<MockMessage>((value) => z.object({ role: z.string() }).safeParse(value).success),
);

const previousResponse = z.object({ conversationId: z.string(), messages: messagesValue });

const PREVIOUS_KEY = "previous";

interface Answer {
  id: string;
  label: string;
  result: string | undefined;
  parts: ResolvedPart[];
  settings: StreamSettings;
  latency: Latency;
  model: string;
  seed: string;
  usage: ReportedUsage;
  log: RequestLog;
}

const EXPOSED_HEADERS = [
  "loremllm-request-id",
  "loremllm-result",
  "loremllm-scenario",
  "retry-after",
  "mcp-protocol-version",
  "x-eve-session-id",
  "x-eve-stream-format",
  "x-eve-stream-tail-index",
  "x-eve-stream-version",
].join(", ");

const withCors = (request: Request, response: Response) => {
  const headers = new Headers(response.headers);
  headers.set("access-control-allow-origin", "*");
  headers.set("access-control-expose-headers", EXPOSED_HEADERS);

  if (request.method === "OPTIONS") {
    headers.set("access-control-allow-methods", "DELETE, GET, OPTIONS, POST");
    headers.set(
      "access-control-allow-headers",
      request.headers.get("access-control-request-headers") ?? "authorization, content-type",
    );
    headers.set("access-control-max-age", "86400");
  }

  return new Response(response.body, { headers, status: response.status });
};

const answerHeaders = (settled: Answer) => {
  const headers = new Map([
    ["loremllm-request-id", settled.id],
    ["loremllm-scenario", encodeURI(settled.label)],
  ]);

  if (settled.result !== undefined) {
    headers.set("loremllm-result", encodeURI(settled.result));
  }

  return Object.fromEntries(headers);
};

type EndpointPath =
  | "/api/chat"
  | "/mcp"
  | "/v1/chat/completions"
  | "/v1/embeddings"
  | "/v1/messages"
  | "/v1/messages/count_tokens"
  | "/v1/models"
  | "/v1/responses";

const PATHS: EndpointPath[] = [
  "/api/chat",
  "/mcp",
  "/v1/chat/completions",
  "/v1/embeddings",
  "/v1/messages",
  "/v1/messages/count_tokens",
  "/v1/models",
  "/v1/responses",
];

const DEFAULT_MODEL = "loremllm-1";

/** Serves one mock on every endpoint, wherever a `Request => Response` function runs. */
export const createMockEngine = (mock: Mock, options: MockEngineOptions = {}) => {
  const store = options.store ?? createMemoryStore();
  let eveSessions = options.eveSessionStore ?? createMemoryEveSessionStore();
  const similarity = createSimilarity(options.embed ?? embedLocally, options.semanticThreshold);
  const requests: RequestLog[] = [];
  const maxRequests = options.maxRequests ?? 1000;
  const guard = options.guard ?? ((run) => run());
  const maxPlaceholderChars = options.maxPlaceholderChars ?? Infinity;

  const record = (log: RequestLog) => {
    requests.push(log);

    if (requests.length > maxRequests) {
      requests.shift();
    }

    options.onRequest?.(log);
  };

  const chooseScenario = async (request: MockRequest) => {
    const forced = request.headers["loremllm-scenario"];

    if (forced === undefined) {
      return await matchScenario(mock, request, similarity, guard, options.onMatch);
    }

    const index = mock.scenarios.findIndex(
      (scenario, place) => scenarioLabel(scenario, place) === forced,
    );

    const scenario = mock.scenarios[index];

    if (scenario === undefined) {
      throw new MockProblemError(
        "invalid-request",
        `${mock.slug} has no scenario named "${forced}".`,
      );
    }

    options.onMatch?.(scenario);

    return {
      best: { label: forced, match: undefined, scenario, similarity: undefined },
      trace: [{ conditions: [], passed: true, scenario: forced, similarity: undefined }],
    };
  };

  const seedOf = (headers: Record<string, string>, scenario: string, content: string) => {
    const asked = headers["loremllm-seed"];

    const base =
      asked === "random" ? crypto.randomUUID() : (asked ?? options.seed ?? mock.seed ?? "");

    return hashText(JSON.stringify([base, mock.slug, scenario, content]));
  };

  const pinOf = (headers: Record<string, string>, scenario: string) =>
    headers["loremllm-result"] ?? options.pins?.get(scenario);

  const latencyOf = (headers: Record<string, string>) => {
    const asked = headers["loremllm-latency"];

    if (asked === undefined) {
      return options.latency ?? "real";
    }

    const parsed = LATENCY.safeParse(asked);

    if (!parsed.success) {
      throw new MockProblemError("invalid-request", "loremllm-latency must be none, fast or real.");
    }

    return parsed.data;
  };

  const answer = async (parsed: ParsedRequest, headers: Record<string, string>) => {
    const request = completeRequest(parsed, headers);
    const id = `req_${crypto.randomUUID().replaceAll("-", "")}`;

    const log: RequestLog = {
      at: new Date().toISOString(),
      chunks: [],
      error: undefined,
      id,
      parts: [],
      request,
      result: undefined,
      scenario: undefined,
      status: 200,
      trace: [],
      usage: undefined,
    };

    try {
      const latency = latencyOf(request.headers);
      const { best, trace } = await chooseScenario(request);
      log.trace = trace;

      if (best === undefined) {
        throw new MockProblemError(
          "no-scenario-matched",
          request.toolResults.length === 0
            ? `No scenario in ${mock.slug} matched the prompt ${JSON.stringify(request.lastUserMessage)}.`
            : `No scenario in ${mock.slug} matched the result of ${request.toolResults.map((result) => result.toolName).join(", ")}.`,
        );
      }

      const { label, scenario } = best;
      const seed = seedOf(request.headers, label, requestContent(request));
      const named = request.model === DEFAULT_MODEL ? undefined : request.model;
      const model = scenario.model ?? mock.model ?? named ?? DEFAULT_MODEL;
      log.scenario = label;

      const { parts, result } = await resolveReply({
        context: {
          headers: request.headers,
          lastUserMessage: request.lastUserMessage,
          match: best.match,
          messages: request.messages,
          metadata: request.metadata,
          model: request.model,
          seed,
          toolResults: toolResultsByName(request.toolResults),
          turn: request.turn,
        },
        guard,
        maxPlaceholderChars,
        pin: pinOf(request.headers, label),
        reply: scenario.reply,
        request,
        scenario: label,
        store,
      });

      const usage = reportUsage(request, parts, mock.pricing);
      Object.assign(log, { parts, result, usage });

      const settled: Answer = {
        id,
        label,
        latency,
        log,
        model,
        parts,
        result,
        seed,
        settings: { ...mock.stream, ...scenario.stream },
        usage,
      };

      return { request, settled };
    } catch (error) {
      const problem = toProblem(asError(error) ? error : new Error("The mock failed."));
      log.status = problem.status;
      log.error = problem.message;
      record(log);

      throw problem;
    }
  };

  const sendError = async (
    part: ErrorPart,
    wire: Wire,
    settled: Answer,
    headers: Record<string, string>,
    signal: AbortSignal,
  ) => {
    const status =
      settled.log.request.endpoint !== "anthropic-messages" && part.status === 529
        ? 503
        : part.status;

    const body = wire.error({ ...part, status });
    settled.log.status = status;
    settled.log.chunks = [{ atMs: 0, data: JSON.stringify(body) }];
    record(settled.log);
    await wait(settled.latency === "none" ? 0 : (settled.settings.initialDelayMs ?? 200), signal);

    if (part.retryAfter !== undefined) {
      headers["retry-after"] = String(part.retryAfter);
    }

    return Response.json(body, { headers, status });
  };

  const recordFrames = (settled: Answer, frames: TimedFrame[]) => {
    let atMs = 0;

    for (const frame of frames) {
      atMs += frame.waitMs;
      settled.log.chunks.push({
        atMs,
        data: frame.kind === "data" ? frame.data : `[${frame.fault.fault}]`,
      });
    }

    record(settled.log);
  };

  const send = async (request: MockRequest, settled: Answer, wire: Wire, signal: AbortSignal) => {
    const { latency, parts, settings } = settled;
    const headers = answerHeaders(settled);
    const failure = isHttpError(parts, request.stream);

    if (failure !== undefined) {
      return await sendError(failure, wire, settled, headers, signal);
    }

    const split = createSplitter(settings.chunking);

    const reply: WireReply = {
      createdAt: Math.floor(Date.now() / 1000),
      finishReason: finishReasonOf(parts, request),
      id: settled.id.slice("req_".length),
      model: settled.model,
      parts,
      request,
      result: settled.result,
      scenario: settled.label,
      split,
      usage: settled.usage,
    };

    const random = createRandom(`${settled.seed}:timing`);
    const fault = parts.find((part) => part.type === "fault");

    if (request.stream) {
      const frames = guard(() => timeFrames(wire.frames(reply), settings, latency, random));
      recordFrames(settled, frames);
      const before = fault === undefined ? parts : parts.slice(0, parts.indexOf(fault));

      if (
        fault?.fault === "timeout" &&
        (fault.afterChunks ?? 0) === 0 &&
        contentParts(before).length === 0
      ) {
        await wait(hangMs(fault), signal);

        throw connectionClosed();
      }

      return new Response(playFrames(frames, signal), {
        headers: { ...headers, ...wire.streamHeaders },
      });
    }

    const pauses = parts.reduce((total, part) => total + (part.type === "delay" ? part.ms : 0), 0);
    const body = guard(() => JSON.stringify(wire.body(reply)));

    const frames = timeFrames(
      [
        { kind: "pause", ms: pauses },
        { chunk: { text: body, type: "text" }, data: body, kind: "data" },
      ],
      settings,
      latency,
      random,
    );

    recordFrames(settled, frames);
    await wait(frames[0]?.waitMs ?? 0, signal);

    if (fault?.fault === "malformed") {
      return new Response(body.slice(0, body.length / 2), {
        headers: { ...headers, "content-type": "application/json" },
      });
    }

    if (fault !== undefined) {
      await wait(fault.fault === "timeout" ? hangMs(fault) : 0, signal);

      throw connectionClosed();
    }

    return new Response(body, { headers: { ...headers, "content-type": "application/json" } });
  };

  const loadPrevious = async (id: string) => {
    const saved = previousResponse.safeParse(await store.get(id, PREVIOUS_KEY));

    if (!saved.success) {
      throw new MockProblemError("invalid-request", `No earlier response has the id "${id}".`);
    }

    const previous: PreviousResponse = saved.data;

    return previous;
  };

  const respond = async (
    parsed: ParsedRequest,
    headers: Record<string, string>,
    wire: Wire,
    signal: AbortSignal,
  ) => {
    const { request, settled } = await answer(parsed, headers);

    return await send(request, settled, wire, signal);
  };

  const respondWithResponse = async (
    body: JsonValue,
    headers: Record<string, string>,
    signal: AbortSignal,
  ) => {
    const { parsed, previousId } = await parseResponses(body, loadPrevious);
    const { request, settled } = await answer(parsed, headers);

    await store.set(
      responseId({ id: settled.id.slice("req_".length) }),
      PREVIOUS_KEY,
      jsonValue.parse({
        conversationId: request.conversationId,
        messages: [
          ...request.messages.filter((message) => message.role !== "system"),
          toMessage(settled.parts),
        ],
      }),
    );

    return await send(request, settled, createResponsesWire(previousId), signal);
  };

  const listModels = () => {
    const names = new Set([
      mock.model ?? DEFAULT_MODEL,
      ...mock.scenarios.flatMap((scenario) => scenario.model ?? []),
    ]);

    return Response.json({
      data: [...names].map((id) => ({
        created: 0,
        created_at: "2025-01-01T00:00:00Z",
        display_name: id,
        id,
        object: "model",
        owned_by: "loremllm",
        type: "model",
      })),
      has_more: false,
      object: "list",
    });
  };

  const answerEve = async (request: Request, headers: Record<string, string>) => {
    let settled: Answer | undefined;
    const latency = LATENCY.safeParse(headers["loremllm-latency"]).data ?? options.latency;

    const response = await handleEve(request, {
      answer: async (parsed) => {
        ({ settled } = await answer(parsed, headers));
        record(settled.log);

        return settled;
      },
      chunkDelayMs: latency === "none" ? 0 : (mock.stream?.chunkDelayMs ?? [10, 30]),
      sessionStore: eveSessions,
    });

    if (settled !== undefined) {
      for (const [name, value] of Object.entries(answerHeaders(settled))) {
        response.headers.set(name, value);
      }
    }

    return response;
  };

  const mcp: McpRuntime = {
    guard,
    latencyOf,
    maxPlaceholderChars,
    mock,
    pinOf,
    readHeaders,
    record,
    seedOf,
    store,
    watch: options.watchMcp,
  };

  const route = async (request: Request) => {
    const { pathname } = new URL(request.url);
    const headers = readHeaders(request.headers);
    const { signal } = request;

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204 });
    }

    if (pathname.includes("/eve/v1/")) {
      return await answerEve(request, headers);
    }

    const path = PATHS.find((candidate) => pathname.endsWith(candidate));

    if (path === "/v1/models") {
      return listModels();
    }

    if (path === undefined) {
      throw new MockProblemError("invalid-request", `${mock.slug} serves nothing at ${pathname}.`);
    }

    if (path === "/mcp") {
      const { answerMcp } = await import("./mcp/server.ts");

      return await answerMcp(mcp, request);
    }

    if (request.method !== "POST") {
      throw new MockProblemError("invalid-request", `${path} takes a POST.`);
    }

    const body = await readBody(request);

    switch (path) {
      case "/api/chat": {
        return await respond(parseUiChat(body), headers, uiChatWire, signal);
      }

      case "/v1/chat/completions": {
        const { includeUsage, parsed } = parseChat(body);

        return await respond(parsed, headers, createChatWire(includeUsage), signal);
      }

      case "/v1/embeddings": {
        return Response.json(guard(() => answerEmbeddings(body)));
      }

      case "/v1/messages": {
        const { parsed, ...wireOptions } = parseMessages(body);

        return await respond(parsed, headers, createMessagesWire(wireOptions), signal);
      }

      case "/v1/messages/count_tokens": {
        return Response.json({
          input_tokens: requestTokens(completeRequest(parseMessages(body).parsed, headers)),
        });
      }

      case "/v1/responses": {
        return await respondWithResponse(body, headers, signal);
      }

      default: {
        const _exhaustive: never = path;

        return _exhaustive;
      }
    }
  };

  const handle = async (request: Request) => {
    try {
      return withCors(request, await route(request));
    } catch (error) {
      if (error instanceof MockProblemError) {
        return withCors(request, error.toResponse());
      }

      throw error;
    }
  };

  const engine: MockEngine = {
    createMcpServer: async () => {
      const { createMcpServer } = await import("./mcp/server.ts");

      return createMcpServer(mcp);
    },
    fetch: async (input, init) => await handle(new Request(input, init)),
    handle,
    requests,
    reset: async () => {
      requests.length = 0;
      eveSessions = options.eveSessionStore ?? createMemoryEveSessionStore();
      await store.reset();
    },
  };

  return engine;
};
