import type { AddressInfo } from "node:net";
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { text as readText } from "node:stream/consumers";
import { pipeline } from "node:stream/promises";

import type { MockEngine, MockEngineOptions, RequestLog } from "../engine.ts";
import { createMockEngine } from "../engine.ts";
import { isString } from "../guards.ts";
import { MockProblemError } from "../problem.ts";
import type { Mock } from "../types.ts";
import { inspectorPage } from "./inspector.ts";

export { loadMock, type LoadMockOptions } from "../cli/load-mock.ts";

export interface MockServerOptions extends Omit<MockEngineOptions, "onRequest"> {
  /** 0, the default, takes any free port. */
  port?: number;
  onRequest?: (log: RequestLog, slug: string) => void;
}

export interface MockServer {
  /** Where the server listens, without a trailing slash. */
  url: string;
  engines: ReadonlyMap<string, MockEngine>;
  close: () => Promise<void>;
  [Symbol.asyncDispose]: () => Promise<void>;
}

const MOCK_PATH = /^\/m\/(?<slug>[^/]+)(?:\/|$)/u;

const inspect = (engines: ReadonlyMap<string, MockEngine>, url: URL) => {
  if (url.pathname === "/_inspect") {
    return new Response(inspectorPage, { headers: { "content-type": "text/html; charset=utf-8" } });
  }

  const slug = url.searchParams.get("mock");
  const listed = [...engines].filter(([name]) => slug === null || name === slug);

  return Response.json(
    listed
      .flatMap(([mock, engine]) => engine.requests.map((log) => ({ ...log, mock })))
      .toSorted((left, right) => left.at.localeCompare(right.at)),
  );
};

const answer = async (engines: ReadonlyMap<string, MockEngine>, request: Request) => {
  const url = new URL(request.url);

  if (url.pathname === "/healthz") {
    return Response.json({ mocks: [...engines.keys()], ok: true });
  }

  if (url.pathname === "/_inspect" || url.pathname === "/_inspect/requests") {
    return inspect(engines, url);
  }

  const slug = MOCK_PATH.exec(url.pathname)?.groups?.slug;
  const engine = slug === undefined ? undefined : engines.get(slug);

  if (engine === undefined) {
    return new MockProblemError(
      "mock-not-found",
      `No mock is served at ${url.pathname}. This server has ${[...engines.keys()].map((name) => `/m/${name}`).join(", ") || "none"}.`,
    ).toResponse();
  }

  return await engine.handle(request);
};

const toRequest = async (incoming: IncomingMessage, origin: string, signal: AbortSignal) => {
  const headers = new Headers();

  for (const [name, value] of Object.entries(incoming.headersDistinct)) {
    for (const item of value ?? []) {
      headers.append(name, item);
    }
  }

  const { method = "GET" } = incoming;
  const hasBody = method !== "GET" && method !== "HEAD";
  const body = hasBody ? await readText(incoming) : null;

  return new Request(new URL(incoming.url ?? "/", origin), {
    body,
    headers,
    method,
    signal,
  });
};

const reply = async (
  engines: ReadonlyMap<string, MockEngine>,
  incoming: IncomingMessage,
  outgoing: ServerResponse,
  origin: string,
) => {
  const gone = new AbortController();

  outgoing.once("close", () => {
    gone.abort();
  });

  try {
    const response = await answer(engines, await toRequest(incoming, origin, gone.signal));
    outgoing.writeHead(response.status, Object.fromEntries(response.headers));
    outgoing.flushHeaders();

    if (response.body === null) {
      outgoing.end();
    } else {
      await pipeline(response.body, outgoing);
    }
  } catch {
    // WARNING: a scripted fault lands here, and the client must see its connection drop, not a 500.
    outgoing.destroy();
  }
};

const isAddress = (address: AddressInfo | string | null): address is AddressInfo =>
  !isString(address) && address !== null;

/** Serves mocks over HTTP, each at `/m/<slug>`, with an inspector at `/_inspect`. */
export const startMockServer = async (mocks: Mock[], options: MockServerOptions = {}) => {
  const { onRequest, port = 0, ...engineOptions } = options;

  const engines = new Map(
    mocks.map((mock) => [
      mock.slug,
      createMockEngine(mock, {
        ...engineOptions,
        onRequest: (log) => {
          onRequest?.(log, mock.slug);
        },
      }),
    ]),
  );

  let origin = "http://localhost";

  const server = createServer((incoming, outgoing) => {
    void reply(engines, incoming, outgoing, origin);
  });

  const { promise, reject, resolve } = Promise.withResolvers<undefined>();
  server.once("error", reject);
  server.listen(port, "127.0.0.1", () => {
    resolve(undefined);
  });
  await promise;

  const address = server.address();
  origin = `http://localhost:${isAddress(address) ? address.port : port}`;

  const close = async () => {
    const closed = Promise.withResolvers<undefined>();
    server.close(() => {
      closed.resolve(undefined);
    });
    server.closeAllConnections();
    await closed.promise;
  };

  const running: MockServer = { [Symbol.asyncDispose]: close, close, engines, url: origin };

  return running;
};
