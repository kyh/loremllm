import type { Latency, Mock } from "./types.ts";

export interface LoremLLMConfig {
  mocks: Mock[];
  /** Folder of mocks written as JSON. `loremllm/mocks` by default. */
  mocksDir?: string;
  /** Defaults for `loremllm dev`. */
  server?: { port?: number; latency?: Latency };
}

/** The default export of `loremllm.config.ts`. */
export const defineConfig = (config: LoremLLMConfig) => config;
