import type { RequestLog } from "loremllm";

import type { Expected } from "./compare.ts";
import {
  describeRequests,
  hasMatchedScenario,
  hasReceivedToolResult,
  hasRequestedTool,
  wasPrompted,
} from "./requests.ts";

/** What the setup files add to `expect`. */
export interface LLMMatchers<R> {
  /** Some request's last user message contains the text, or matches the RegExp. */
  toHaveBeenPrompted: (match: string | RegExp) => R;
  /** The mock was asked exactly this many times. */
  toHaveBeenRequestedTimes: (times: number) => R;
  /** This scenario answered a request. With `result`, by that weighted result. */
  toHaveMatchedScenario: (name: string, result?: string) => R;
  /** Your code sent back this tool's result. */
  toHaveReceivedToolResult: (name: string, output?: Expected) => R;
  /** The mock asked your code to call this tool. */
  toHaveRequestedTool: (name: string, input?: Expected) => R;
}

type Received = { requests?: readonly RequestLog[] } | undefined;

const requestsOf = (received: Received) => {
  if (received?.requests === undefined) {
    throw new TypeError("expect() needs what mockLLM() resolved. Did you forget to await it?");
  }

  return received.requests;
};

const write = (value: Expected | RegExp) =>
  value instanceof RegExp ? String(value) : JSON.stringify(value);

const withDetail = (name: string, detail: Expected | undefined) =>
  detail === undefined ? `"${name}"` : `"${name}" with ${write(detail)}`;

const outcome = (requests: readonly RequestLog[], pass: boolean, what: string) => ({
  message: () => `Expected the mock ${pass ? "not " : ""}${what}.\n\n${describeRequests(requests)}`,
  pass,
});

export const matchers = {
  toHaveBeenPrompted: (received: Received, match: string | RegExp) => {
    const requests = requestsOf(received);

    return outcome(requests, wasPrompted(requests, match), `to be prompted with ${write(match)}`);
  },
  toHaveBeenRequestedTimes: (received: Received, times: number) => {
    const requests = requestsOf(received);

    return outcome(requests, requests.length === times, `to get ${times} requests`);
  },
  toHaveMatchedScenario: (received: Received, name: string, result?: string) => {
    const requests = requestsOf(received);

    return outcome(
      requests,
      hasMatchedScenario(requests, name, result),
      `to answer with the scenario "${name}"${result === undefined ? "" : `, result "${result}"`}`,
    );
  },
  toHaveReceivedToolResult: (received: Received, name: string, output?: Expected) => {
    const requests = requestsOf(received);

    return outcome(
      requests,
      hasReceivedToolResult(requests, name, output),
      `to receive a result of ${withDetail(name, output)}`,
    );
  },
  toHaveRequestedTool: (received: Received, name: string, input?: Expected) => {
    const requests = requestsOf(received);

    return outcome(
      requests,
      hasRequestedTool(requests, name, input),
      `to request the tool ${withDetail(name, input)}`,
    );
  },
};
