import type { Latency, Mock } from "./types.ts";

export interface LoremLLMConfig {
  mocks: Mock[];
  /** The hosted project `push` and `pull` work with, as its addresses name it. */
  project?: string;
  /** Folder of mocks written as JSON. `loremllm/mocks` by default. */
  mocksDir?: string;
  /** Defaults for `loremllm dev`. */
  server?: { port?: number; latency?: Latency };
}

/** The default export of `loremllm.config.ts`. */
export const defineConfig = (config: LoremLLMConfig) => config;
