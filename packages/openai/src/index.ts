import { createMockEngine } from "loremllm";
import type { Mock, MockEngine, MockEngineOptions } from "loremllm";

export type OpenAIMock = Pick<MockEngine, "fetch" | "requests" | "reset">;

/** Runs a mock in this process. Pass its `fetch` to any OpenAI SDK client. */
export const createOpenAIMock = (mock: Mock, options: MockEngineOptions = {}) => {
  const { fetch, requests, reset } = createMockEngine(mock, options);
  const running: OpenAIMock = { fetch, requests, reset };

  return running;
};
