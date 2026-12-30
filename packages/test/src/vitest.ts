/* oxlint-disable typescript/no-empty-interface, typescript/no-empty-object-type -- the way to add matchers to Vitest's own interface */
import { afterAll, expect } from "vitest";

import type { LLMMatchers } from "./matchers.ts";
import { matchers } from "./matchers.ts";
import { closeAll } from "./mock-llm.ts";

declare module "vitest" {
  interface Matchers<
    R extends void | Promise<void> = void | Promise<void>,
    T = unknown,
  > extends LLMMatchers<R> {}
}

expect.extend(matchers);

afterAll(closeAll);
