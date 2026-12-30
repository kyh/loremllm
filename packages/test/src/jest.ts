/* oxlint-disable typescript/no-empty-interface, typescript/no-empty-object-type, typescript/ban-types -- the way to add matchers to Jest's own interface */
import { afterAll, expect } from "@jest/globals";

import type { LLMMatchers } from "./matchers.ts";
import { matchers } from "./matchers.ts";
import { closeAll } from "./mock-llm.ts";

declare module "expect" {
  interface Matchers<R extends void | Promise<void>, T = unknown> extends LLMMatchers<R> {}
}

declare global {
  // oxlint-disable-next-line typescript/no-namespace -- where @types/jest declares its matchers
  namespace jest {
    interface Matchers<R, T = {}> extends LLMMatchers<R> {}
  }
}

expect.extend(matchers);

afterAll(closeAll);
