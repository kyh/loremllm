import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { DEFAULT_RECORDINGS_DIR, readRecordings } from "@loremllm/record";
import { z } from "zod";

import type { LoremLLMConfig } from "../config.ts";
import { jsonValue } from "../json.ts";
import { parseMock } from "../mock-schema.ts";
import { mockFromRecordings } from "../recorded/mock.ts";
import type { Mock } from "../types.ts";

export const DEFAULT_CONFIG = "loremllm.config.ts";

const DEFAULT_MOCKS_DIR = "loremllm/mocks";

/** An error whose message is all the person needs to see. */
export class CliError extends Error {
  override name = "CliError";
}

const configModule = z.object({
  default: z.custom<LoremLLMConfig>(
    (value) =>
      z.object({ mocks: z.array(z.object({ slug: z.string() })) }).safeParse(value).success,
    "loremllm.config.ts must `export default defineConfig({ mocks: […] })`.",
  ),
});

const importConfig = async (file: string) => {
  try {
    const loaded: unknown = await import(pathToFileURL(file).href);

    return loaded;
  } catch (error) {
    const missing =
      error instanceof Error
        ? /^Cannot find package '(?<name>[^']+)'/u.exec(error.message)?.groups?.name
        : undefined;

    if (missing === undefined) {
      throw error;
    }

    throw new CliError(
      `${path.basename(file)} needs ${missing}, which isn't installed here. Run \`npm install -D ${missing}\`, then try again.`,
      { cause: error },
    );
  }
};

const loadConfig = async (file: string) => {
  const loaded = await importConfig(file);
  const parsed = configModule.safeParse(loaded);

  if (!parsed.success) {
    throw new CliError(parsed.error.issues[0]?.message ?? `${file} isn't a LoremLLM config.`);
  }

  return parsed.data.default;
};

const loadJsonMocks = async (directory: string) => {
  if (!existsSync(directory)) {
    return [];
  }

  const names = await readdir(directory);

  return await Promise.all(
    names
      .filter((name) => name.endsWith(".json"))
      .toSorted()
      .map(async (name) => {
        const file = path.join(directory, name);

        try {
          return parseMock(jsonValue.parse(JSON.parse(await readFile(file, "utf-8"))));
        } catch (error) {
          throw new CliError(`${file}: ${error instanceof Error ? error.message : "unreadable"}`, {
            cause: error,
          });
        }
      }),
  );
};

export const mocksDirOf = (cwd: string, config: LoremLLMConfig) =>
  path.resolve(cwd, config.mocksDir ?? DEFAULT_MOCKS_DIR);

export const recordingsDirOf = (cwd: string, config: LoremLLMConfig) =>
  path.resolve(cwd, config.recordingsDir ?? DEFAULT_RECORDINGS_DIR);

/** The recordings of one mock as a mock, or undefined when none of them holds an answer it can give. */
export const loadRecordedMock = async (directory: string, slug: string) => {
  try {
    const recorded = await mockFromRecordings(
      slug,
      await readRecordings(path.join(directory, slug)),
    );

    return recorded.scenarios.length === 0 && recorded.mcp === undefined ? undefined : recorded;
  } catch (error) {
    throw new CliError(error instanceof Error ? error.message : `${slug} can't be read.`, {
      cause: error,
    });
  }
};

const loadRecordedMocks = async (directory: string) => {
  const found = existsSync(directory) ? await readdir(directory, { withFileTypes: true }) : [];

  const mocks = await Promise.all(
    found.map(async (entry) =>
      entry.isDirectory() ? await loadRecordedMock(directory, entry.name) : undefined,
    ),
  );

  return mocks.flatMap((mock) => mock ?? []);
};

/** The config, or an empty one when there's no file and none was asked for. */
export const findConfig = async (cwd: string, configPath: string | undefined) => {
  const file = path.resolve(cwd, configPath ?? DEFAULT_CONFIG);
  const found = existsSync(file);

  if (!found && configPath !== undefined) {
    throw new CliError(`There's no config at ${file}.`);
  }

  const config: LoremLLMConfig = found ? await loadConfig(file) : { mocks: [] };

  return config;
};

/**
 * Every mock of the project. For one slug, a mock in the config wins over a JSON one, and either
 * wins over recordings.
 */
export const listMocks = async (cwd: string, config: LoremLLMConfig) => {
  const recorded = await loadRecordedMocks(recordingsDirOf(cwd, config));
  const saved = await loadJsonMocks(mocksDirOf(cwd, config));

  const mocks = new Map<string, Mock>(
    [...recorded, ...saved, ...config.mocks].map((mock) => [mock.slug, mock]),
  );

  return [...mocks.values()];
};

/** The config and every mock it serves. */
export const loadProject = async (cwd: string, configPath: string | undefined) => {
  const config = await findConfig(cwd, configPath);
  const mocks = await listMocks(cwd, config);

  if (mocks.length === 0) {
    throw new CliError(
      `No mocks found in ${DEFAULT_CONFIG}, ${DEFAULT_MOCKS_DIR} or ${DEFAULT_RECORDINGS_DIR}. Run \`loremllm init\` to start with one.`,
    );
  }

  return { config, mocks };
};

/** The slugs of the mocks someone wrote, in the config or as JSON, whatever else `loadProject` finds. */
export const writtenSlugs = async (cwd: string, config: LoremLLMConfig) => {
  const saved = await loadJsonMocks(mocksDirOf(cwd, config));

  return new Set([...saved, ...config.mocks].map((mock) => mock.slug));
};

export const findMock = (mocks: Mock[], slug: string) => {
  const mock = mocks.find((candidate) => candidate.slug === slug);

  if (mock === undefined) {
    const names = mocks.map((candidate) => candidate.slug).join(", ");

    throw new CliError(
      `There's no mock named "${slug}". This project has ${names === "" ? "none" : names}.`,
    );
  }

  return mock;
};
