import type { RecordedResponse } from "./recording.ts";
import type { ReplayLatency } from "./recorder.ts";

const SCALE = { fast: 0.1, none: 0, real: 1 } satisfies Record<ReplayLatency, number>;

const wait = async (ms: number, signal?: AbortSignal) => {
  signal?.throwIfAborted();

  if (ms <= 0) {
    return;
  }

  const { promise, reject, resolve } = Promise.withResolvers<undefined>();
  const timer = setTimeout(resolve, ms);

  const abort = () => {
    clearTimeout(timer);
    reject(signal?.reason);
  };

  signal?.addEventListener("abort", abort, { once: true });

  try {
    await promise;
  } finally {
    signal?.removeEventListener("abort", abort);
  }
};

const playEvents = (
  events: { atMs: number; data: string }[],
  startMs: number,
  scale: number,
  signal: AbortSignal,
) => {
  const encoder = new TextEncoder();
  const cancelled = new AbortController();
  const stopped = AbortSignal.any([signal, cancelled.signal]);
  let index = 0;
  let playedMs = startMs;

  return new ReadableStream<Uint8Array>({
    cancel: () => {
      cancelled.abort();
    },
    pull: async (controller) => {
      const event = events[index];
      index += 1;

      if (event === undefined) {
        controller.close();

        return;
      }

      try {
        await wait((event.atMs - playedMs) * scale, stopped);
        playedMs = event.atMs;
        controller.enqueue(encoder.encode(event.data));
      } catch (error) {
        if (!cancelled.signal.aborted) {
          controller.error(error);
        }
      }
    },
  });
};

/** The recorded response again, at the pace it first came. */
export const playResponse = async (
  { atMs, content, headers, status }: RecordedResponse,
  latency: ReplayLatency,
  signal: AbortSignal,
) => {
  const scale = SCALE[latency];
  await wait(atMs * scale, signal);
  const init = { headers, status };

  switch (content.type) {
    case "json": {
      return Response.json(content.value, init);
    }

    case "text": {
      return new Response(content.text === "" ? null : content.text, init);
    }

    case "bytes": {
      return new Response(Buffer.from(content.base64, "base64"), init);
    }

    case "events": {
      return new Response(playEvents(content.events, atMs, scale, signal), init);
    }

    default: {
      const _exhaustive: never = content;

      return _exhaustive;
    }
  }
};
