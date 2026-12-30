import type { Transport } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { createMemoryStore, createMockEngine, defineMock } from "loremllm";
import type { Latency, McpCall, McpDefinition, RequestLog } from "loremllm";
import { startMockServer } from "loremllm/node";

export {
  delay,
  error,
  fault,
  image,
  json,
  lorem,
  markdown,
  oneOf,
  resourceLink,
  sequence,
  text,
  toolError,
} from "loremllm";

export type {
  Latency,
  McpCall,
  McpCallContext,
  McpDefinition,
  McpInputMatch,
  McpPrompt,
  McpReply,
  McpResource,
  McpScenario,
  McpTool,
  McpWhen,
} from "loremllm";

export interface MockMcpServerOptions extends McpDefinition {
  name: string;
  /** Changes every random draw the server makes. */
  seed?: string;
  /** How long each `delay` takes: as written (`"real"`, the default), a tenth of it, or no time. */
  latency?: Latency;
}

export interface ListeningMcpServer {
  /** The address an MCP client connects to. */
  url: string;
  close: () => Promise<void>;
  [Symbol.asyncDispose]: () => Promise<void>;
}

export interface MockMcpServer {
  /** Every tool call, resource read and prompt it answered, oldest first. */
  calls: readonly McpCall[];
  /** Serves one client over `transport`: this process's stdin and stdout by default. */
  connect: (transport?: Transport) => { close: () => Promise<void> };
  /** Serves Streamable HTTP on this machine. Port 0, the default, takes any free one. */
  listen: (options?: { port?: number }) => Promise<ListeningMcpServer>;
  /** Streamable HTTP without a socket, for a client transport that takes a `fetch`. */
  fetch: typeof globalThis.fetch;
  /** Forgets its calls, and starts every `sequence` over. */
  reset: () => Promise<void>;
}

const MCP_URL = "http://localhost/mcp";

const toSlug = (name: string) =>
  name
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/gu, "-")
    .replaceAll(/^-|-$/gu, "") || "mcp";

/** An MCP server that answers from scenarios. */
export const createMockMcpServer = (options: MockMcpServerOptions) => {
  const { latency = "real", seed, ...definition } = options;
  const mock = defineMock(toSlug(options.name), { mcp: definition, seed });
  const calls: McpCall[] = [];
  const store = createMemoryStore();

  const engineOptions = {
    latency,
    onRequest: (log: RequestLog) => {
      if (log.mcp !== undefined) {
        calls.push(log.mcp);
      }
    },
    store,
  };

  const engine = createMockEngine(mock, engineOptions);

  const server: MockMcpServer = {
    calls,
    connect: (transport) =>
      serveStdio(engine.createMcpServer, transport === undefined ? {} : { transport }),
    fetch: async (input, init) => {
      const request = new Request(input, init);

      return await engine.handle(new Request(MCP_URL, request));
    },
    listen: async ({ port = 0 } = {}) => {
      const { close, url } = await startMockServer([mock], { ...engineOptions, port });

      return { [Symbol.asyncDispose]: close, close, url: `${url}/m/${mock.slug}/mcp` };
    },
    reset: async () => {
      calls.length = 0;
      await engine.reset();
    },
  };

  return server;
};
