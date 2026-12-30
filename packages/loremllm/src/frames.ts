import { isString } from "./guards.ts";
import type { Random } from "./random.ts";
import type { ResolvedPart } from "./resolve.ts";
import type {
  ChunkDelay,
  ErrorPart,
  FaultPart,
  FinishReason,
  JsonValue,
  Latency,
  MockRequest,
  Range,
  RegexSource,
  StreamChunk,
  StreamSettings,
} from "./types.ts";
import type { ReportedUsage } from "./usage.ts";

/** One write to a stream, or something that happens between two. */
export type Frame =
  | { kind: "data"; data: string; chunk?: StreamChunk; opensTool?: boolean }
  | { kind: "fault"; fault: FaultPart }
  | { kind: "pause"; ms: number };

/** A frame with its wait worked out. */
export type TimedFrame =
  | { kind: "data"; data: string; waitMs: number }
  | { kind: "fault"; fault: FaultPart; waitMs: number };

export type ContentPart = Extract<
  ResolvedPart,
  { type: "json" | "reasoning" | "source" | "text" | "tool-call" }
>;

export interface WireReply {
  id: string;
  /** Unix seconds. */
  createdAt: number;
  model: string;
  request: MockRequest;
  parts: ResolvedPart[];
  split: (part: { text: string; chunking?: "line" }) => string[];
  finishReason: FinishReason;
  usage: ReportedUsage;
  scenario: string;
  result: string | undefined;
}

/** How one endpoint writes a reply. */
export interface Wire {
  streamHeaders: Record<string, string>;
  frames: (reply: WireReply) => Frame[];
  body: (reply: WireReply) => JsonValue;
  /** The body of a scripted HTTP error. */
  error: (part: ErrorPart) => JsonValue;
}

const isContent = (part: ResolvedPart): part is ContentPart =>
  part.type === "json" ||
  part.type === "reasoning" ||
  part.type === "source" ||
  part.type === "text" ||
  part.type === "tool-call";

export const contentParts = (parts: ResolvedPart[]) => parts.filter(isContent);

/**
 * Writes `parts` in order: content through `write`, pauses and faults as they are. A scripted error
 * ends the stream through `fail`, and only a reply that gets to its end is closed by `end`.
 */
export const writeParts = (
  parts: ResolvedPart[],
  writer: {
    write: (part: ContentPart) => Frame[];
    fail: (part: ErrorPart) => Frame[];
    end: () => Frame[];
  },
) => {
  const frames: Frame[] = [];

  for (const part of parts) {
    if (part.type === "error") {
      return [...frames, ...writer.fail(part)];
    }

    if (part.type === "delay") {
      frames.push({ kind: "pause", ms: part.ms });
    } else if (part.type === "fault") {
      frames.push({ fault: part, kind: "fault" });
    } else if (isContent(part)) {
      frames.push(...writer.write(part));
    }
  }

  return [...frames, ...writer.end()];
};

const WORDS = /\s*\S+\s*$|\s*\S+/gu;
const LINES = /[^\n]*\n+|[^\n]+$/gu;

const splitAfter = (value: string, pattern: RegExp) => {
  const chunks: string[] = [];
  let end = 0;

  for (const match of value.matchAll(pattern)) {
    if (match[0].length > 0) {
      chunks.push(value.slice(end, match.index + match[0].length));
      end = match.index + match[0].length;
    }
  }

  return end < value.length ? [...chunks, value.slice(end)] : chunks;
};

type Chunking = NonNullable<StreamSettings["chunking"]>;

const isNamed = (chunking: Chunking): chunking is "line" | "word" => isString(chunking);

const toPattern = (chunking: RegExp | RegexSource) => {
  const flags = new Set(`${chunking.flags ?? ""}g`);
  flags.delete("y");

  return new RegExp(
    chunking instanceof RegExp ? chunking.source : chunking.regex,
    [...flags].join(""),
  );
};

export const isDelayFunction = (delay: ChunkDelay): delay is Exclude<ChunkDelay, Range> =>
  typeof delay === "function";

/** Splits text into chunks that join back into it. */
export const createSplitter = (chunking: Chunking = "word") => {
  const custom = isNamed(chunking) ? undefined : toPattern(chunking);

  return (part: { text: string; chunking?: "line" }) =>
    splitAfter(part.text, custom ?? ((part.chunking ?? chunking) === "line" ? LINES : WORDS));
};

const JSON_FIELDS = /(?:"(?:[^"\\]|\\.)*"|[^",])+,?|,/gu;

/** Splits JSON between its fields, so a partial parser sees it grow a key at a time. */
export const splitJson = (value: string) => value.match(JSON_FIELDS) ?? [];

const LATENCY_SCALE = { fast: 0.1, none: 0, real: 1 } satisfies Record<Latency, number>;

const BURST: Range = [4, 9];

const chunkWait = (settings: StreamSettings, chunk: StreamChunk, random: Random) => {
  const { chunkDelayMs = [10, 30] } = settings;
  const range = isDelayFunction(chunkDelayMs) ? chunkDelayMs(chunk) : chunkDelayMs;

  return range === undefined ? 0 : random.within(range);
};

const moveFault = (frames: Frame[]) => {
  const fault = frames.find(
    (frame) => frame.kind === "fault" && frame.fault.afterChunks !== undefined,
  );

  if (fault?.kind !== "fault") {
    return frames;
  }

  const rest = frames.filter((frame) => frame !== fault);
  let chunks = 0;
  let index = 0;

  for (const frame of rest) {
    if (chunks >= (fault.fault.afterChunks ?? 0)) {
      break;
    }

    chunks += frame.kind === "data" && frame.chunk !== undefined ? 1 : 0;
    index += 1;
  }

  return [...rest.slice(0, index), fault, ...rest.slice(index)];
};

/** Works out when each frame is sent. Nothing follows a fault that ends the connection. */
export const timeFrames = (
  frames: Frame[],
  settings: StreamSettings,
  latency: Latency,
  random: Random,
) => {
  const scale = LATENCY_SCALE[latency];
  const timed: TimedFrame[] = [];
  let waitMs = 0;
  let started = false;
  let burst = random.within(BURST);
  let owed = 0;

  for (const frame of moveFault(frames)) {
    if (frame.kind === "pause") {
      waitMs += frame.ms;
    } else if (frame.kind === "fault") {
      timed.push({ fault: frame.fault, kind: "fault", waitMs: Math.round(waitMs * scale) });
      waitMs = 0;

      if (frame.fault.fault !== "malformed") {
        return timed;
      }
    } else {
      if (frame.opensTool === true) {
        waitMs += settings.toolDelayMs ?? 300;
      }

      if (frame.chunk !== undefined) {
        const wait = started
          ? chunkWait(settings, frame.chunk, random)
          : (settings.initialDelayMs ?? 200);

        if (!started || settings.pattern === undefined || settings.pattern === "steady") {
          waitMs += wait;
        } else if (settings.pattern === "jitter") {
          waitMs += wait * random.next() * 4;
        } else {
          owed += wait;
          burst -= 1;

          if (burst <= 0) {
            waitMs += owed;
            owed = 0;
            burst = random.within(BURST);
          }
        }

        started = true;
      }

      timed.push({ data: frame.data, kind: "data", waitMs: Math.round(waitMs * scale) });
      waitMs = 0;
    }
  }

  return timed;
};

/** Waits, or rejects with the signal's reason as soon as it aborts. */
export const wait = async (ms: number, signal: AbortSignal) => {
  signal.throwIfAborted();

  if (ms <= 0) {
    return;
  }

  const { promise, reject, resolve } = Promise.withResolvers<undefined>();
  const timer = setTimeout(resolve, ms);

  const abort = () => {
    clearTimeout(timer);
    reject(signal.reason);
  };

  signal.addEventListener("abort", abort, { once: true });

  try {
    await promise;
  } finally {
    signal.removeEventListener("abort", abort);
  }
};

const HANG_MS = 30_000;

export const hangMs = (fault: FaultPart) => fault.afterMs ?? HANG_MS;

const MALFORMED = 'data: {"choices":[{"delta":\n\n';

/** What a client sees when the mock breaks the connection. */
export const connectionClosed = () =>
  new Error("The mock closed the connection, as its reply says to.");

const DROP_DELAY_MS = 20;

/** Sends frames on their schedule. A fault that ends the connection makes the body fail. */
export const playFrames = (frames: TimedFrame[], signal: AbortSignal) => {
  const encoder = new TextEncoder();
  const cancelled = new AbortController();
  const stopped = AbortSignal.any([signal, cancelled.signal]);
  let index = 0;

  const source: UnderlyingDefaultSource<Uint8Array> = {
    cancel: () => {
      cancelled.abort();
    },
    pull: async (controller) => {
      const frame = frames[index];
      index += 1;

      if (frame === undefined) {
        controller.close();

        return;
      }

      try {
        await wait(frame.waitMs, stopped);

        if (frame.kind === "data") {
          controller.enqueue(encoder.encode(frame.data));
        } else if (frame.fault.fault === "malformed") {
          controller.enqueue(encoder.encode(MALFORMED));
        } else {
          // WARNING: closing at once makes the client throw away the chunks it has received but not read yet.
          await wait(
            frame.fault.fault === "timeout" ? hangMs(frame.fault) : DROP_DELAY_MS,
            stopped,
          );
          controller.error(connectionClosed());
        }
      } catch (error) {
        if (!cancelled.signal.aborted) {
          controller.error(error);
        }
      }
    },
  };

  return new ReadableStream(source, { highWaterMark: 0 });
};

/** A `data:` line, as every server-sent event here is. */
export const sse = (data: JsonValue, chunk?: StreamChunk, event?: string) => {
  const name = event === undefined ? "" : `event: ${event}\n`;
  const frame: Frame = { data: `${name}data: ${JSON.stringify(data)}\n\n`, kind: "data" };

  if (chunk !== undefined) {
    frame.chunk = chunk;
  }

  return frame;
};

export const SSE_HEADERS = {
  "cache-control": "no-cache, no-transform",
  "content-type": "text/event-stream; charset=utf-8",
  "x-accel-buffering": "no",
};
