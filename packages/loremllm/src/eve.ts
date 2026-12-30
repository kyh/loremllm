import type { MockEngine } from "./engine.ts";
import { createMockEngine } from "./engine.ts";
import type { Mock } from "./types.ts";

/**
 * A mock as a request handler for eve clients. Mount it in any server that speaks `Request` and
 * `Response`. Pass an engine to set its options or read its requests.
 */
export const mockEveHandler = (source: Mock | Pick<MockEngine, "handle">) =>
  "handle" in source ? source.handle : createMockEngine(source).handle;
