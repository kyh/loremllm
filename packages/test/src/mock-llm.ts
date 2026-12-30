import { createOpenAI } from "@ai-sdk/openai";
import { isReplyFunction, isString } from "./guards.ts";
import type { Embed, Latency, Mock, Reply, RequestLog, Scenario, When } from "loremllm";
import { loadMock, startMockServer } from "loremllm/node";

import type { Expected } from "./compare.ts";
import {
  hasMatchedScenario,
  hasReceivedToolResult,
  hasRequestedTool,
  wasPrompted,
} from "./requests.ts";

export interface MockLLMOptions {
  /** Changes which weighted result each request draws. */
  seed?: string;
  /** Stream timing. `"none"` by default, so tests don't wait. */
  latency?: Latency;
  /** Embeds text for `semantic` conditions. By default a small model on this machine does. */
  embed?: Embed;
}

/** What to answer when a condition set with `llm.on` is met. */
export interface ReplyHandle {
  /** Answers every matching request, once any `replyOnce` replies are used up. */
  reply: (...parts: Reply[]) => ReplyHandle;
  /** Answers one matching request. Call it again to queue another. */
  replyOnce: (...parts: Reply[]) => ReplyHandle;
}

export interface MockLLM {
  /** The mock's base URL. Add `/v1` for OpenAI clients. */
  url: string;
  /** The same mock as a `fetch`, with no server in between. */
  fetch: typeof globalThis.fetch;
  /** The same mock as an AI SDK language model. */
  model: ReturnType<ReturnType<typeof createOpenAI>["responses"]>;
  /** Every request so far, oldest first, with the scenario that answered it. */
  requests: readonly RequestLog[];
  /** Adds a scenario ahead of the mock's own. A string or RegExp matches the prompt. */
  on: (when: string | RegExp | When) => ReplyHandle;
  /** Always picks this weighted result when this scenario answers. */
  pin: (scenario: string, result: string) => void;
  /** Whether some prompt contains the text, or matches the RegExp. */
  prompted: (match: string | RegExp) => boolean;
  /** Whether the mock asked for this tool. `input` can be part of the real one. */
  requested: (tool: string, input?: Expected) => boolean;
  /** Whether this tool's result was sent back. `output` can be part of the real one. */
  received: (tool: string, output?: Expected) => boolean;
  /** Whether this scenario answered a request. With `result`, by that weighted result. */
  matched: (scenario: string, result?: string) => boolean;
  /** Forgets requests, conversations, pins, and scenarios added with `on`. */
  reset: () => Promise<void>;
  close: () => Promise<void>;
  [Symbol.asyncDispose]: () => Promise<void>;
}

const running = new Set<MockLLM>();

/** Closes every mock that is still running. The setup files call it when a test file ends. */
export const closeAll = async () => {
  await Promise.all(
    [...running].map(async (llm) => {
      await llm.close();
    }),
  );
};

const describeWhen = (when: string | RegExp | When) => {
  const written =
    when instanceof RegExp
      ? String(when)
      : JSON.stringify(when, (_key, value: When[keyof When]) =>
          value instanceof RegExp ? String(value) : value,
        );

  return `on(${written.length > 80 ? `${written.slice(0, 80)}…` : written})`;
};

const toWhen = (when: string | RegExp | When) => {
  const conditions: When = isString(when) || when instanceof RegExp ? { prompt: when } : when;

  return conditions;
};

interface Results {
  names: string[];
  isComplete: boolean;
}

const resultsOfAll = (replies: Reply[], names: string[]) => {
  const inside = replies.map(resultsOf);

  const results: Results = {
    isComplete: inside.every((found) => found.isComplete),
    names: [...names, ...inside.flatMap((found) => found.names)],
  };

  return results;
};

const resultsOf: (reply: Reply) => Results = (reply) => {
  if (isReplyFunction(reply)) {
    return { isComplete: false, names: [] };
  }

  if (Array.isArray(reply)) {
    return resultsOfAll(reply, []);
  }

  if (reply.type === "sequence") {
    return resultsOfAll(reply.replies, []);
  }

  return reply.type === "one-of"
    ? resultsOfAll(
        reply.choices.map((choice) => choice.reply),
        reply.choices.map((choice, index) => choice.name ?? String(index)),
      )
    : { isComplete: true, names: [] };
};

interface Added {
  once: Scenario[];
  always: Scenario | undefined;
}

const EMPTY: Mock = { scenarios: [], slug: "mock" };

/**
 * Starts a fake model in this process. Pass a mock, the slug of one in your project, or nothing
 * for one that answers only what `llm.on` tells it to.
 */
export const mockLLM = async (mock: Mock | string = EMPTY, options: MockLLMOptions = {}) => {
  const base = isString(mock) ? await loadMock(mock) : mock;

  // WARNING: a scenario's label seeds its draws and keys its sequences, so an unnamed one keeps the place it had before `on` put others ahead of it.
  const own = base.scenarios.map((scenario, index) => ({
    ...scenario,
    name: scenario.name ?? String(index),
  }));

  const live: Mock = { ...base, scenarios: own };
  const pins = new Map<string, string>();
  const labels = new Map<string, number>();
  let added: Added[] = [];

  const refresh = () => {
    live.scenarios = [
      ...added.flatMap(({ always, once }) => [...once, ...(always === undefined ? [] : [always])]),
      ...own,
    ];
  };

  const server = await startMockServer([live], {
    ...options,
    latency: options.latency ?? "none",
    maxRequests: Number.POSITIVE_INFINITY,
    onMatch: (scenario) => {
      const group = added.find(({ once }) => once.includes(scenario));

      if (group !== undefined) {
        group.once = group.once.filter((item) => item !== scenario);
        refresh();
      }
    },
    pins,
  });

  const engine = server.engines.get(live.slug);

  if (engine === undefined) {
    throw new Error(`${live.slug} didn't start.`);
  }

  const { fetch, requests } = engine;
  const url = `${server.url}/m/${live.slug}`;

  const labelFor = (when: string | RegExp | When) => {
    const label = describeWhen(when);
    const count = (labels.get(label) ?? 0) + 1;
    labels.set(label, count);

    return count === 1 ? label : `${label} #${count}`;
  };

  const on = (when: string | RegExp | When) => {
    const conditions = toWhen(when);
    const label = labelFor(when);
    const group: Added = { always: undefined, once: [] };
    let queued = 0;
    added.push(group);

    const handle: ReplyHandle = {
      reply: (...parts) => {
        group.always = { name: label, reply: parts, when: conditions };
        refresh();

        return handle;
      },
      replyOnce: (...parts) => {
        queued += 1;
        group.once.push({ name: `${label} once ${queued}`, reply: parts, when: conditions });
        refresh();

        return handle;
      },
    };

    return handle;
  };

  const pin = (name: string, result: string) => {
    const scenario = live.scenarios.find((item) => item.name === name);

    if (scenario === undefined) {
      throw new Error(
        `${live.slug} has no scenario named "${name}". It has ${live.scenarios.map((item) => item.name).join(", ") || "none"}.`,
      );
    }

    const { isComplete, names } = resultsOf(scenario.reply);

    if (isComplete && !names.includes(result)) {
      throw new Error(
        `"${name}" has no result named "${result}". It has ${names.join(", ") || "none"}.`,
      );
    }

    pins.set(name, result);
  };

  const close = async () => {
    running.delete(llm);
    await server.close();
  };

  const llm: MockLLM = {
    [Symbol.asyncDispose]: close,
    close,
    fetch,
    matched: (scenario, result) => hasMatchedScenario(requests, scenario, result),
    model: createOpenAI({ apiKey: "mock", baseURL: `${url}/v1`, fetch }).responses(
      live.model ?? "loremllm-1",
    ),
    on,
    pin,
    prompted: (match) => wasPrompted(requests, match),
    received: (tool, output) => hasReceivedToolResult(requests, tool, output),
    requested: (tool, input) => hasRequestedTool(requests, tool, input),
    requests,
    reset: async () => {
      added = [];
      labels.clear();
      pins.clear();
      refresh();
      await engine.reset();
    },
    url,
  };

  running.add(llm);

  return llm;
};
