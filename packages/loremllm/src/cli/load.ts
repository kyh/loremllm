import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { z } from "zod";

import type { LoremLLMConfig } from "../config.ts";
import { jsonValue } from "../json.ts";
import { parseMock } from "../mock-schema.ts";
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

const loadConfig = async (file: string) => {
  const loaded: unknown = await import(pathToFileURL(file).href);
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

/** The config and every mock it serves. A mock in the config wins over a JSON one of its slug. */
export const loadProject = async (cwd: string, configPath: string | undefined) => {
  const config = await findConfig(cwd, configPath);
  const saved = await loadJsonMocks(mocksDirOf(cwd, config));

  const mocks = new Map<string, Mock>([...saved, ...config.mocks].map((mock) => [mock.slug, mock]));

  if (mocks.size === 0) {
    throw new CliError(
      `No mocks found in ${DEFAULT_CONFIG} or ${DEFAULT_MOCKS_DIR}. Run \`loremllm init\` to start with one.`,
    );
  }

  return { config, mocks: [...mocks.values()] };
};

/** The slugs of the mocks someone wrote, in the config or as JSON, whatever else `loadProject` finds. */
export const writtenSlugs = async (cwd: string, config: LoremLLMConfig) => {
  const saved = await loadJsonMocks(mocksDirOf(cwd, config));

  return new Set([...saved, ...config.mocks].map((mock) => mock.slug));
};

export const findMock = (mocks: Mock[], slug: string) => {
  const mock = mocks.find((candidate) => candidate.slug === slug);

  if (mock === undefined) {
    throw new CliError(
      `There's no mock named "${slug}". This project has ${mocks.map((candidate) => candidate.slug).join(", ")}.`,
    );
  }

  return mock;
};

/** One mock of the project in the current folder, from its config or its JSON files. */
export const loadMock = async (slug: string, options: { config?: string; cwd?: string } = {}) => {
  const { mocks } = await loadProject(options.cwd ?? process.cwd(), options.config);

  return findMock(mocks, slug);
};
