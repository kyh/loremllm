import { parseJson } from "./json.ts";
import { playResponse } from "./playback.ts";
import { openRecordings } from "./recorder.ts";
import type { RecorderOptions, Recordings } from "./recorder.ts";
import type { RecordedRequest, RecordedResponse } from "./recording.ts";

export interface RecordFetchOptions extends RecorderOptions {
  /** Reaches the provider. The global `fetch` by default. */
  fetch?: typeof globalThis.fetch;
}

const KEPT_HEADERS = new Set(["content-type", "request-id", "x-request-id"]);

const CREDENTIAL_PARAMS = ["access_token", "api-key", "api_key", "key", "token"];

const pathOf = (address: string) => {
  const { pathname, searchParams } = new URL(address);

  for (const name of CREDENTIAL_PARAMS) {
    searchParams.delete(name);
  }

  const versioned = /\/v\d+(?:\/.*)?$/u.exec(pathname)?.[0] ?? pathname;

  return searchParams.size === 0 ? versioned : `${versioned}?${searchParams.toString()}`;
};

const readRequest = async (request: Request) => {
  const text = await request.text();
  const body = text === "" ? null : parseJson(text);

  return body === undefined
    ? undefined
    : ({ body, method: request.method, path: pathOf(request.url) } satisfies RecordedRequest);
};

const isTransient = (status: number) =>
  status === 401 ||
  status === 403 ||
  status === 408 ||
  status === 409 ||
  status === 429 ||
  status >= 500;

const isStream = (response: Response) =>
  response.headers.get("content-type")?.includes("text/event-stream") === true;

const keptHeaders = (response: Response) =>
  Object.fromEntries([...response.headers].filter(([name]) => KEPT_HEADERS.has(name)));

const readContent = (bytes: Uint8Array) => {
  let text: string | undefined;

  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    text = undefined;
  }

  const value = text === undefined ? undefined : parseJson(text);

  if (value !== undefined) {
    return { type: "json", value } satisfies RecordedResponse["content"];
  }

  return text === undefined
    ? ({
        base64: Buffer.from(bytes).toString("base64"),
        type: "bytes",
      } satisfies RecordedResponse["content"])
    : ({ text, type: "text" } satisfies RecordedResponse["content"]);
};

const EVENT_END = /\r?\n\r?\n/u;

const LAST_EVENT =
  /^data: \[DONE\]|"type":\s*"(?:message_stop|response\.(?:completed|failed|incomplete))"/mu;

const createEventLog = (elapsed: () => number) => {
  const decoder = new TextDecoder();
  const events: { atMs: number; data: string }[] = [];
  let pending = "";

  const push = (data: string) => {
    events.push({ atMs: elapsed(), data });
  };

  return {
    add: (chunk: Uint8Array) => {
      pending += decoder.decode(chunk, { stream: true });

      for (let end = EVENT_END.exec(pending); end !== null; end = EVENT_END.exec(pending)) {
        const length = end.index + end[0].length;
        push(pending.slice(0, length));
        pending = pending.slice(length);
      }
    },
    events,
    finish: () => {
      if (pending !== "") {
        push(pending);
        pending = "";
      }
    },
    hasEnded: () => events.some(({ data }) => LAST_EVENT.test(data)),
  };
};

// WARNING: the save must finish before the last read resolves, because a caller that has seen the end may exit.
const recordStream = (
  body: ReadableStream<Uint8Array>,
  elapsed: () => number,
  save: (content: RecordedResponse["content"]) => Promise<void>,
) => {
  const reader = body.getReader();
  const log = createEventLog(elapsed);

  const finish = async () => {
    log.finish();
    await save({ events: log.events, type: "events" });
  };

  return new ReadableStream<Uint8Array>({
    cancel: async (reason) => {
      if (log.hasEnded()) {
        await finish();
      }

      await reader.cancel(reason);
    },
    pull: async (controller) => {
      const { done, value } = await reader.read();

      if (done) {
        await finish();
        controller.close();

        return;
      }

      log.add(value);
      controller.enqueue(value);
    },
  });
};

const refuse = (message: string) =>
  Response.json(
    { error: { code: "no_recording", message, param: null, type: "no_recording" }, type: "error" },
    { headers: { "x-should-retry": "false" }, status: 404 },
  );

const recordResponse = async (
  recordings: Recordings,
  request: RecordedRequest,
  send: () => Promise<Response>,
) => {
  const startedAt = performance.now();
  const elapsed = () => Math.round(performance.now() - startedAt);
  const response = await send();

  if (isTransient(response.status)) {
    recordings.stats.unsaved.push(
      `${request.method} ${request.path} answered ${String(response.status)}`,
    );

    return response;
  }

  const atMs = elapsed();
  const headers = keptHeaders(response);

  const save = async (content: RecordedResponse["content"], answeredAtMs = atMs) => {
    await recordings.save(request, {
      atMs: answeredAtMs,
      content,
      headers,
      status: response.status,
    });
  };

  if (isStream(response) && response.body !== null) {
    const init = { headers: response.headers, status: response.status };

    return new Response(recordStream(response.body, elapsed, save), init);
  }

  const bytes = new Uint8Array(await response.clone().arrayBuffer());
  await save(readContent(bytes), elapsed());

  return response;
};

/** `recordFetch` over recordings that are already open. */
export const createRecordingFetch = (
  recordings: Recordings,
  real: typeof globalThis.fetch = globalThis.fetch,
) => {
  const recordingFetch: typeof globalThis.fetch = async (input, init) => {
    const send = async () => await real(input, init);

    const request =
      init?.body instanceof ReadableStream
        ? undefined
        : new Request(input instanceof Request ? input.clone() : input, init);

    const readable = request === undefined ? undefined : await readRequest(request);

    if (request === undefined || readable === undefined) {
      return recordings.mode === "replay"
        ? refuse("LoremLLM records only JSON requests, so there is no recording of this one.")
        : await send();
    }

    const recorded = await recordings.find(readable);

    if (recorded !== undefined) {
      return await playResponse(recorded, recordings.latency, request.signal);
    }

    if (recordings.mode === "replay") {
      return refuse(recordings.miss(readable, `${readable.method} ${readable.path}`));
    }

    return await recordResponse(recordings, readable, send);
  };

  return recordingFetch;
};

/** A `fetch` for an SDK client that saves what the provider answers, and answers with it later. */
export const recordFetch = ({ fetch, ...options }: RecordFetchOptions) =>
  createRecordingFetch(openRecordings(options), fetch);
