import { createMockEngine } from "loremllm";
import type { Mock, MockEngine, MockEngineOptions } from "loremllm";

export type AnthropicMock = Pick<MockEngine, "fetch" | "requests" | "reset">;

/** Runs a mock in this process. Pass its `fetch` to the Anthropic SDK. */
export const createAnthropicMock = (mock: Mock, options: MockEngineOptions = {}) => {
  const { fetch, requests, reset } = createMockEngine(mock, options);
  const running: AnthropicMock = { fetch, requests, reset };

  return running;
};
