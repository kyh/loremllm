import type { Rule } from "@loremllm/record";

import type { Latency, Mock } from "./types.ts";

export interface LoremLLMConfig {
  mocks: Mock[];
  /** The hosted project `push` and `pull` work with, as its addresses name it. */
  project?: string;
  /** Folder of mocks written as JSON. `loremllm/mocks` by default. */
  mocksDir?: string;
  /** Folder of recordings, one inside it for each mock. `loremllm/recordings` by default. */
  recordingsDir?: string;
  /** What `loremllm record` leaves out: `ignore` when it compares requests, `redact` when it saves. */
  record?: { ignore?: Rule[]; redact?: Rule[] };
  /** Defaults for `loremllm dev`. */
  server?: { port?: number; latency?: Latency };
}

/** The default export of `loremllm.config.ts`. */
export const defineConfig = (config: LoremLLMConfig) => config;
