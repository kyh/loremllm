import { parseMock } from "../mock-schema.ts";
import { callApi } from "./api.ts";
import { settingsOf } from "./credentials.ts";
import { hostedDetail } from "./hosted.ts";
import { findConfig, findMock, listMocks } from "./load.ts";

const PULL_TIMEOUT_MS = 30_000;

export interface LoadMockOptions {
  config?: string;
  cwd?: string;
  /** This process's own by default. */
  env?: Record<string, string | undefined>;
}

/**
 * One mock by its slug: from the config or files of the current folder's project, or else, with
 * `LOREMLLM_KEY` set, the hosted one.
 */
export const loadMock = async (slug: string, options: LoadMockOptions = {}) => {
  const cwd = options.cwd ?? process.cwd();
  const mocks = await listMocks(cwd, await findConfig(cwd, options.config));

  const context = { env: options.env, signal: AbortSignal.timeout(PULL_TIMEOUT_MS) };
  const { key } = settingsOf(context);

  // WARNING: a saved login is left out on purpose, or a test would pass on the one machine that has it.
  if (key === undefined || mocks.some((mock) => mock.slug === slug)) {
    return findMock(mocks, slug);
  }

  const { definition } = await callApi(
    context,
    { key, path: `/mocks/${encodeURIComponent(slug)}` },
    hostedDetail,
  );

  return parseMock(definition);
};
