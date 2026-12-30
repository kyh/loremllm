import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

import { firstDifference, parseJson } from "./json.ts";
import {
  answeredWith,
  conversationFile,
  createComparer,
  createRedactor,
  previousResponseOf,
} from "./matching.ts";
import type { Rule } from "./matching.ts";
import { recordingSchema } from "./recording.ts";
import type { Exchange, RecordedRequest, RecordedResponse } from "./recording.ts";

/**
 * `record` sends every request to the provider and saves the answer. `replay` answers from what is
 * saved and refuses the rest. `auto` replays what is saved and records what isn't.
 */
export type RecordMode = "auto" | "record" | "replay";

/** Replay timing: as it was recorded, ten times quicker, or none. */
export type ReplayLatency = "fast" | "none" | "real";

export interface RecorderOptions {
  /** The mock to keep recordings under: lowercase letters, numbers and hyphens. */
  mock: string;
  /** `"auto"` by default. */
  mode?: RecordMode;
  /** Folder of every mock's recordings. `loremllm/recordings` by default. */
  dir?: string;
  match?: {
    /** Paths and text that don't count when a request is compared with a recording. */
    ignore?: Rule[];
  };
  /** Paths and text to save as `[redacted]`. Common API key formats always are. */
  redact?: Rule[];
  /** `"real"` by default. */
  latency?: ReplayLatency;
}

export interface RecorderStats {
  recorded: number;
  replayed: number;
  /** Why each request with no recording was refused. */
  missed: string[];
  /** Each answer passed on without being saved, because another try may go differently. */
  unsaved: string[];
}

export const DEFAULT_RECORDINGS_DIR = "loremllm/recordings";

const MOCK_NAME = /^[a-z0-9][a-z0-9-]*$/u;

interface Entry {
  exchange: Exchange;
  file: string;
  key: string;
  used: boolean;
}

const readRecording = async (file: string) => {
  if (!existsSync(file)) {
    return [];
  }

  const parsed = recordingSchema.safeParse(parseJson(await readFile(file, "utf-8")));

  if (!parsed.success) {
    throw new Error(`${file} isn't a recording. ${parsed.error.issues[0]?.message ?? ""}`.trim());
  }

  return parsed.data.exchanges;
};

const writeRecording = async (file: string, exchanges: Exchange[]) => {
  if (exchanges.length === 0) {
    await rm(file, { force: true });

    return;
  }

  await mkdir(path.dirname(file), { recursive: true });
  const partial = `${file}.${crypto.randomUUID()}.tmp`;
  await writeFile(partial, `${JSON.stringify({ exchanges, version: 1 }, null, 2)}\n`);
  await rename(partial, file);
};

const listRecordings = async (directory: string) => {
  const names = existsSync(directory) ? await readdir(directory) : [];

  return names
    .filter((name) => name.endsWith(".json"))
    .toSorted()
    .map((name) => path.join(directory, name));
};

const settled = async (work: Promise<void>) => {
  await Promise.allSettled([work]);
};

const sharedLength = (left: string, right: string) => {
  let length = 0;

  while (length < left.length && left[length] === right[length]) {
    length += 1;
  }

  return length;
};

/** Every exchange recorded under one mock, a list for each file. */
export const readRecordings = async (directory: string) => {
  const files = await listRecordings(directory);

  return await Promise.all(files.map(readRecording));
};

/**
 * Finds and saves exchanges of one mock, for the transports over it. The same request asked again
 * finds the next recording of it, then the last one from there on. `save` resolves once the exchange
 * is on disk, and `prune` deletes what hasn't been used since this opened.
 */
export const openRecordings = (options: RecorderOptions) => {
  const { dir = DEFAULT_RECORDINGS_DIR, latency = "real", mock, mode = "auto" } = options;

  if (!MOCK_NAME.test(mock)) {
    throw new TypeError(`"${mock}" isn't a mock name. Use lowercase letters, numbers and hyphens.`);
  }

  const directory = path.resolve(dir, mock);
  const redactor = createRedactor(options.redact);
  const { compared, keyOf } = createComparer(options.match?.ignore);
  const stats: RecorderStats = { missed: [], recorded: 0, replayed: 0, unsaved: [] };
  const plays = new Map<string, number>();
  const rerecorded = new Set<string>();
  let entries: Entry[] = [];
  let loading: Promise<void> | undefined;
  let writing = Promise.resolve();

  const load = async () => {
    const files = await listRecordings(directory);
    const recordings = await Promise.all(files.map(readRecording));

    entries = recordings.flatMap((exchanges, index) =>
      exchanges.map((exchange) => ({
        exchange,
        file: files[index] ?? "",
        key: keyOf(exchange.request),
        used: false,
      })),
    );
  };

  const ready = async () => {
    loading ??= load();
    await loading;
  };

  const find = async (request: RecordedRequest) => {
    await ready();

    const key = keyOf(redactor.request(request));
    const matching = mode === "record" ? [] : entries.filter((entry) => entry.key === key);
    const played = plays.get(key) ?? 0;
    const entry = matching[Math.min(played, matching.length - 1)];

    if (entry !== undefined) {
      plays.set(key, played + 1);
      entry.used = true;
      stats.replayed += 1;
    }

    return entry?.exchange.response;
  };

  const fileFor = (request: RecordedRequest) => {
    const previous = previousResponseOf(request);

    const continued =
      previous === undefined
        ? undefined
        : entries.find((entry) => answeredWith(entry.exchange, previous));

    return (
      continued?.file ?? path.join(directory, conversationFile(request.path, compared(request)))
    );
  };

  const write = async (entry: Entry, replaces: boolean) => {
    const saved = await readRecording(entry.file);
    const kept = replaces ? saved.filter(({ request }) => keyOf(request) !== entry.key) : saved;
    await writeRecording(entry.file, [...kept, entry.exchange]);
  };

  const save = async (request: RecordedRequest, response: RecordedResponse) => {
    await ready();
    const exchange = { request: redactor.request(request), response: redactor.response(response) };
    const key = keyOf(exchange.request);
    const replaces = mode === "record" && !rerecorded.has(key);
    const entry: Entry = { exchange, file: fileFor(exchange.request), key, used: true };
    rerecorded.add(key);
    entries = [...entries.filter((other) => !replaces || other.key !== key), entry];
    stats.recorded += 1;

    const earlier = writing;

    const written = (async () => {
      await earlier;
      await write(entry, replaces);
    })();

    writing = settled(written);
    await written;
  };

  const closest = (request: RecordedRequest) => {
    const wanted = redactor.request(request);
    const wantedKey = keyOf(wanted);

    const [nearest] = entries
      .filter(({ exchange }) => exchange.request.path === wanted.path)
      .toSorted(
        (left, right) => sharedLength(right.key, wantedKey) - sharedLength(left.key, wantedKey),
      );

    return (
      nearest && {
        difference: firstDifference(compared(nearest.exchange.request), compared(wanted)) ?? "",
        file: nearest.file,
      }
    );
  };

  const miss = (request: RecordedRequest, name: string) => {
    const nearest = closest(request);

    const hint =
      nearest === undefined
        ? `Nothing is recorded for it in ${directory}.`
        : `The closest, ${path.relative(process.cwd(), nearest.file)}, differs at "${nearest.difference}".`;

    const message = `No recording of ${mock} answers ${name}. ${hint} Record it with mode "auto" or "record".`;
    stats.missed.push(message);

    return message;
  };

  const prune = async () => {
    await ready();
    await writing;
    const unused = entries.filter((entry) => !entry.used);
    entries = entries.filter((entry) => entry.used);

    await Promise.all(
      [...new Set(unused.map((entry) => entry.file))].map(async (file) => {
        await writeRecording(
          file,
          entries.filter((entry) => entry.file === file).map((entry) => entry.exchange),
        );
      }),
    );

    return unused.length;
  };

  return { find, latency, miss, mode, prune, save, stats };
};

export type Recordings = ReturnType<typeof openRecordings>;
