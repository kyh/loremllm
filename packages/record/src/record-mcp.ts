import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";

import { z } from "zod";

import { childEnv } from "./env.ts";
import { isJsonObject, jsonValue, parseJson } from "./json.ts";
import type { JsonObject, JsonValue } from "./json.ts";
import { MCP_PATH } from "./matching.ts";
import { playResponse } from "./playback.ts";
import { openRecordings } from "./recorder.ts";
import type { RecorderOptions } from "./recorder.ts";
import type { RecordedRequest } from "./recording.ts";

export interface RecordMcpOptions extends RecorderOptions {
  /** Starts the real server, which must speak MCP over stdio. */
  command: string;
  args?: string[];
  /** Added to this process's own environment for the server. */
  env?: Record<string, string>;
  /** Where the client writes. This process's stdin by default. */
  input?: Readable;
  /** Where the client reads. This process's stdout by default. */
  output?: Writable;
  /** Stops serving. */
  signal?: AbortSignal;
}

const messageId = z.union([z.string(), z.number()]);

const requestMessage = z.object({
  id: messageId,
  method: z.string(),
  params: jsonValue.optional(),
});

const answerMessage = z.object({ id: messageId, method: z.undefined().optional() });

type RequestMessage = z.infer<typeof requestMessage>;

const HANDSHAKE_ID = "loremllm-initialize";

const NO_RECORDING = -32_001;

const SERVER_GONE = -32_000;

const CLOSE_GRACE_MS = 2000;

const withoutMeta = (params: JsonValue | undefined) => {
  if (!isJsonObject(params)) {
    return {};
  }

  const { _meta, ...rest } = params;

  return rest;
};

const toRecorded = ({ method, params }: RequestMessage) =>
  ({
    body: method === "initialize" ? {} : withoutMeta(params),
    method,
    path: MCP_PATH,
  }) satisfies RecordedRequest;

const describe = ({ method, params }: RequestMessage) =>
  method === "tools/call" && isJsonObject(params)
    ? `${method} ${JSON.stringify(params.name)}`
    : method;

const send = (stream: Writable, message: JsonValue) => {
  stream.write(`${JSON.stringify(message)}\n`);
};

interface Pending {
  startedAt: number;
  settle: (answer: JsonObject) => void;
}

const failure = (message: string) => ({ error: { code: SERVER_GONE, message } });

const respond = (id: number | string, body: JsonObject) => ({ id, jsonrpc: "2.0", ...body });

const startServer = (options: RecordMcpOptions, forward: (message: JsonValue) => void) => {
  const child = spawn(options.command, options.args ?? [], {
    env: childEnv(options.env),
    stdio: ["pipe", "pipe", "inherit"],
  });

  const pending = new Map<number | string, Pending>();
  const exited = Promise.withResolvers<undefined>();
  let gone: string | undefined;

  const end = (message: string) => {
    gone ??= message;

    for (const { settle } of pending.values()) {
      settle(failure(gone));
    }

    pending.clear();
    exited.resolve(undefined);
  };

  child.once("error", (error) => {
    end(`The MCP server didn't start: ${error.message}`);
  });

  child.once("close", (code) => {
    end(`The MCP server exited${code === null ? "" : ` with ${String(code)}`}.`);
  });

  child.stdin.on("error", () => {
    end("The MCP server closed its input.");
  });

  createInterface({ input: child.stdout }).on("line", (line) => {
    const message = parseJson(line);
    const answer = answerMessage.safeParse(message);
    const waiting = answer.success ? pending.get(answer.data.id) : undefined;

    if (answer.success && waiting !== undefined && isJsonObject(message)) {
      const { id, jsonrpc, ...body } = message;
      pending.delete(answer.data.id);
      waiting.settle(body);
    } else if (message !== undefined) {
      forward(message);
    }
  });

  return {
    ask: async (request: RequestMessage) => {
      const { promise, resolve } = Promise.withResolvers<JsonObject>();
      const startedAt = performance.now();

      if (gone === undefined) {
        pending.set(request.id, { settle: resolve, startedAt });
        send(child.stdin, { jsonrpc: "2.0", ...request, params: request.params ?? {} });
      } else {
        resolve(failure(gone));
      }

      const body = await promise;

      return {
        answered: gone === undefined,
        atMs: Math.round(performance.now() - startedAt),
        body,
      };
    },
    close: async () => {
      child.stdin.end();

      const timer = setTimeout(() => {
        child.kill();
      }, CLOSE_GRACE_MS);

      await exited.promise;
      clearTimeout(timer);
    },
    notify: (message: JsonValue) => {
      if (gone === undefined) {
        send(child.stdin, message);
      }
    },
  };
};

type Server = ReturnType<typeof startServer>;

/**
 * Serves MCP over stdio in place of a real server, saving each answer it gives and answering with it
 * later. The real server only starts when something has to be recorded. Resolves when the client
 * disconnects, with what was recorded, replayed and missed.
 */
export const recordMcp = async (options: RecordMcpOptions) => {
  const { input = process.stdin, output = process.stdout, signal } = options;
  const recordings = openRecordings(options);
  const never = new AbortController();
  const working = new Set<Promise<void>>();
  let server: Promise<Server> | undefined;
  let handshake: JsonValue = {};

  const reply = (message: JsonValue) => {
    send(output, message);
  };

  const connect = async (initializes: boolean) => {
    const started = startServer(options, reply);

    if (!initializes) {
      await started.ask({ id: HANDSHAKE_ID, method: "initialize", params: handshake });
      started.notify({ jsonrpc: "2.0", method: "notifications/initialized" });
    }

    return started;
  };

  const answer = async (request: RequestMessage) => {
    const { id, method, params } = request;

    if (method === "initialize") {
      handshake = params ?? {};
    }

    const asked = toRecorded(request);
    const recorded = method === "ping" ? undefined : await recordings.find(asked);

    if (recorded !== undefined) {
      const played = await playResponse(recorded, recordings.latency, signal ?? never.signal);
      const body = jsonValue.parse(await played.json());

      return respond(id, isJsonObject(body) ? body : {});
    }

    if (method === "ping" && server === undefined) {
      return respond(id, { result: {} });
    }

    if (recordings.mode === "replay") {
      const message = recordings.miss(asked, describe(request));

      return respond(id, { error: { code: NO_RECORDING, message } });
    }

    server ??= connect(method === "initialize");
    const running = await server;
    const { answered, atMs, body } = await running.ask(request);

    if (answered && method !== "ping") {
      await recordings.save(asked, {
        atMs,
        content: { type: "json", value: body },
        headers: {},
        status: 200,
      });
    }

    return respond(id, body);
  };

  const receive = async (line: string) => {
    const message = parseJson(line);
    const request = requestMessage.safeParse(message);

    if (request.success) {
      reply(await answer(request.data));
    } else if (message !== undefined && server !== undefined) {
      const running = await server;
      running.notify(message);
    }
  };

  const track = async (line: string) => {
    try {
      await receive(line);
    } catch (error) {
      const parsed = requestMessage.safeParse(parseJson(line));
      const message = error instanceof Error ? error.message : "The recorder failed.";

      if (parsed.success) {
        reply(respond(parsed.data.id, failure(message)));
      }
    }
  };

  const lines = createInterface(signal === undefined ? { input } : { input, signal });

  lines.on("line", (line) => {
    const work = track(line);
    working.add(work);

    void work.finally(() => {
      working.delete(work);
    });
  });

  const closed = Promise.withResolvers<undefined>();
  lines.once("close", () => {
    closed.resolve(undefined);
  });
  await closed.promise;
  await Promise.all(working);

  if (server !== undefined) {
    const running = await server;
    await running.close();
  }

  return recordings.stats;
};
