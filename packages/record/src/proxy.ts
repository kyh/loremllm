import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { text as readText } from "node:stream/consumers";
import { pipeline } from "node:stream/promises";

import { isString } from "./json.ts";
import { createRecordingFetch } from "./record-fetch.ts";
import { openRecordings } from "./recorder.ts";
import type { RecorderOptions, RecorderStats } from "./recorder.ts";

/** A provider the proxy can stand in for. */
export type ProxyProvider = "anthropic" | "openai";

export interface RecordingProxyOptions extends RecorderOptions {
  /** Where each provider is really reached, up to and including its `/v1`. */
  upstreams?: Partial<Record<ProxyProvider, string>>;
}

export interface RecordingProxy {
  /** The base URL each provider's own SDK takes. */
  baseUrls: Record<ProxyProvider, string>;
  stats: RecorderStats;
  /** Deletes every recording no request has used, and resolves how many. */
  prune: () => Promise<number>;
  close: () => Promise<void>;
  [Symbol.asyncDispose]: () => Promise<void>;
}

const UPSTREAMS = {
  anthropic: "https://api.anthropic.com/v1",
  openai: "https://api.openai.com/v1",
} satisfies Record<ProxyProvider, string>;

const ROUTE = /^\/(?<provider>anthropic|openai)(?:\/v1)?(?<rest>\/.*)$/u;

const isProvider = (name: string | undefined): name is ProxyProvider =>
  name === "anthropic" || name === "openai";

const HOP_HEADERS = new Set([
  "accept-encoding",
  "connection",
  "content-encoding",
  "content-length",
  "host",
  "keep-alive",
  "transfer-encoding",
]);

const readHeaders = (incoming: IncomingMessage) => {
  const headers = new Headers();

  for (const [name, values] of Object.entries(incoming.headersDistinct)) {
    for (const value of HOP_HEADERS.has(name) ? [] : (values ?? [])) {
      headers.append(name, value);
    }
  }

  return headers;
};

const writeResponse = async (response: Response, outgoing: ServerResponse) => {
  const headers = [...response.headers].filter(([name]) => !HOP_HEADERS.has(name));
  outgoing.writeHead(response.status, Object.fromEntries(headers));
  outgoing.flushHeaders();

  if (response.body === null) {
    outgoing.end();
  } else {
    await pipeline(response.body, outgoing);
  }
};

const upstreamUrl = (upstreams: Record<ProxyProvider, string>, address: string) => {
  const { provider, rest = "" } = ROUTE.exec(address)?.groups ?? {};

  return isProvider(provider) ? `${upstreams[provider].replace(/\/+$/u, "")}${rest}` : undefined;
};

/** Stands between a program and its provider: point the program's base URL here and it records. */
export const startRecordingProxy = async (options: RecordingProxyOptions) => {
  const { upstreams, ...recorderOptions } = options;
  const recordings = openRecordings(recorderOptions);
  const recordingFetch = createRecordingFetch(recordings);
  const reached = { ...UPSTREAMS, ...upstreams };

  const answer = async (incoming: IncomingMessage, signal: AbortSignal) => {
    const url = upstreamUrl(reached, incoming.url ?? "/");
    const { method = "GET" } = incoming;

    if (url === undefined) {
      return Response.json(
        { error: { message: `Nothing is proxied at ${incoming.url ?? "/"}.` } },
        { status: 404 },
      );
    }

    const hasBody = method !== "GET" && method !== "HEAD";

    return await recordingFetch(url, {
      body: hasBody ? await readText(incoming) : null,
      headers: readHeaders(incoming),
      method,
      signal,
    });
  };

  const reply = async (incoming: IncomingMessage, outgoing: ServerResponse) => {
    const gone = new AbortController();

    outgoing.once("close", () => {
      gone.abort();
    });

    try {
      await writeResponse(await answer(incoming, gone.signal), outgoing);
    } catch (error) {
      if (outgoing.headersSent) {
        outgoing.destroy();
      } else {
        const message = error instanceof Error ? error.message : "The provider can't be reached.";
        outgoing.writeHead(502, { "content-type": "application/json" });
        outgoing.end(JSON.stringify({ error: { message, type: "recorder_error" }, type: "error" }));
      }
    }
  };

  const server = createServer((incoming, outgoing) => {
    void reply(incoming, outgoing);
  });

  const { promise, reject, resolve } = Promise.withResolvers<undefined>();
  server.once("error", reject);
  server.listen(0, "127.0.0.1", () => {
    resolve(undefined);
  });
  await promise;

  const address = server.address();
  const port = address === null || isString(address) ? 0 : address.port;
  const origin = `http://127.0.0.1:${String(port)}`;

  const close = async () => {
    const closed = Promise.withResolvers<undefined>();
    server.close(() => {
      closed.resolve(undefined);
    });
    server.closeAllConnections();
    await closed.promise;
  };

  const proxy: RecordingProxy = {
    [Symbol.asyncDispose]: close,
    baseUrls: { anthropic: `${origin}/anthropic`, openai: `${origin}/openai/v1` },
    close,
    prune: recordings.prune,
    stats: recordings.stats,
  };

  return proxy;
};
