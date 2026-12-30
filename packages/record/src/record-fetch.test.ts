import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import type { ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { text as readText } from "node:stream/consumers";
import { describe, it } from "node:test";

import type { JsonObject, JsonValue } from "./json.ts";
import { isString } from "./json.ts";
import { startRecordingProxy } from "./proxy.ts";
import { recordFetch } from "./record-fetch.ts";
import type { RecordFetchOptions } from "./record-fetch.ts";
import { readRecordings } from "./recorder.ts";

type Answer = (outgoing: ServerResponse, count: number, body: string) => void;

const countCalls: Answer = (outgoing, count) => {
  outgoing.writeHead(200, { "content-type": "application/json", "set-cookie": "session=1" });
  outgoing.end(JSON.stringify({ answer: count }));
};

const startProvider = async (answer: Answer = countCalls) => {
  const dir = await mkdtemp(path.join(tmpdir(), "loremllm-record-"));
  let calls = 0;

  const server = createServer((incoming, outgoing) => {
    void (async () => {
      const body = await readText(incoming);
      calls += 1;
      answer(outgoing, calls, body);
    })();
  });

  const listening = Promise.withResolvers<undefined>();
  server.listen(0, "127.0.0.1", () => {
    listening.resolve(undefined);
  });
  await listening.promise;
  const address = server.address();
  const origin = `http://127.0.0.1:${isString(address) ? "" : String(address?.port)}`;

  const open = (options: Partial<RecordFetchOptions> = {}) =>
    recordFetch({ dir, latency: "none", mock: "bot", ...options });

  return {
    [Symbol.asyncDispose]: async () => {
      server.closeAllConnections();
      server.close();
      await rm(dir, { force: true, recursive: true });
    },
    ask: async (
      body: JsonValue,
      options: Partial<RecordFetchOptions> = {},
      send = open(options),
    ) => {
      const response = await send(`${origin}/v1/chat/completions?key=url-secret`, {
        body: JSON.stringify(body),
        headers: { authorization: "Bearer header-secret", "content-type": "application/json" },
        method: "POST",
      });

      return { status: response.status, text: await response.text() };
    },
    calls: () => calls,
    dir,
    open,
    origin,
    saved: async () => {
      const names = await readdir(path.join(dir, "bot"));

      const files = await Promise.all(
        names.map(async (name) => await readFile(path.join(dir, "bot", name), "utf-8")),
      );

      return { names, text: files.join("\n") };
    },
  };
};

const prompt = (content: string, extra: Record<string, JsonValue> = {}) => ({
  messages: [{ content, role: "user" }],
  model: "gpt-4.1",
  ...extra,
});

const conversation = (id: string, order: string, metadata: JsonValue) => {
  const messages: JsonObject[] = [
    { content: "Look it up", role: "user" },
    {
      content: null,
      role: "assistant",
      tool_calls: [
        { function: { arguments: `{"id":"${order}"}`, name: "find" }, id, type: "function" },
      ],
    },
    { content: "found", role: "tool", tool_call_id: id },
  ];

  return { messages, metadata, model: "gpt-4.1" };
};

const call = (order: string) => ({
  messages: [
    { content: "Look it up", role: "user" },
    {
      content: [{ id: "toolu_1", input: { id: order }, name: "find", type: "tool_use" }],
      role: "assistant",
    },
  ],
});

const at = (time: string, requestId: string) =>
  prompt(`It is ${time}. Hello`, { options: { requestId } });

const post = async (url: string, content: string) => {
  const response = await fetch(url, { body: JSON.stringify(prompt(content)), method: "POST" });

  return await response.text();
};

describe("recordFetch", () => {
  it("asks the provider once, then answers from the recording", async () => {
    await using provider = await startProvider();
    const first = await provider.ask(prompt("Where is my order?"));
    const again = await provider.ask(prompt("Where is my order?"), { mode: "replay" });
    const other = await provider.ask(prompt("Refund it"));

    assert.deepEqual(
      [first.text, again.text, other.text],
      ['{"answer":1}', '{"answer":1}', '{"answer":2}'],
    );
    assert.equal(provider.calls(), 2);

    const { names } = await provider.saved();
    assert.match(names.join(" "), /refund-it-\w{8}\.json where-is-my-order-\w{8}\.json/u);
  });

  it("refuses an unrecorded request in replay, and names the difference", async () => {
    await using provider = await startProvider();
    await provider.ask(prompt("Where is my order?"));

    const missed = await provider.ask(prompt("Where is my order?", { temperature: 1 }), {
      mode: "replay",
    });

    assert.equal(missed.status, 404);
    assert.match(missed.text, /where-is-my-order-\w{8}\.json, differs at \\"temperature\\"/u);
    assert.equal(provider.calls(), 1);
  });

  it("compares what changes the answer, not metadata, key order or generated ids", async () => {
    await using provider = await startProvider();

    const reordered = Object.entries(conversation("call_b", "A-1", { run: 2 })).toReversed();
    await provider.ask(conversation("call_a", "A-1", { run: 1 }));
    await provider.ask(Object.fromEntries(reordered));
    assert.equal(provider.calls(), 1);
    await provider.ask(conversation("call_a", "A-2", {}));
    assert.equal(provider.calls(), 2);

    const { names } = await provider.saved();
    assert.equal(names.length, 1);
  });

  it("doesn't confuse ids inside a tool's own input", async () => {
    await using provider = await startProvider();

    await provider.ask(call("A-1"));
    await provider.ask(call("A-2"));
    assert.equal(provider.calls(), 2);
  });

  it("ignores the paths and text it is told to", async () => {
    await using provider = await startProvider();
    const match = { ignore: ["options.requestId", /\d{4}-\d\d-\d\dT[\d:.]+Z/u] };

    await provider.ask(at("2026-01-01T10:00:00Z", "a"), { match });
    await provider.ask(at("2026-01-02T11:30:00Z", "b"), { match });
    assert.equal(provider.calls(), 1);
  });

  it("replays repeats in the order they were recorded", async () => {
    await using provider = await startProvider();
    const recording = provider.open({ mode: "record" });
    await provider.ask(prompt("Roll"), {}, recording);
    await provider.ask(prompt("Roll"), {}, recording);
    const replaying = provider.open({ mode: "replay" });

    const rolls = [
      await provider.ask(prompt("Roll"), {}, replaying),
      await provider.ask(prompt("Roll"), {}, replaying),
      await provider.ask(prompt("Roll"), {}, replaying),
    ];

    assert.deepEqual(
      rolls.map((roll) => roll.text),
      ['{"answer":1}', '{"answer":2}', '{"answer":2}'],
    );

    await provider.ask(prompt("Roll"), { mode: "record" });
    const again = await provider.ask(prompt("Roll"), { mode: "replay" });
    assert.equal(again.text, '{"answer":3}');
  });

  it("keeps every exchange of requests made at once", async () => {
    await using provider = await startProvider();
    const send = provider.open();

    await Promise.all(
      Array.from(
        { length: 10 },
        async (_, index) => await provider.ask(prompt("Hi", { seed: index }), {}, send),
      ),
    );

    const [exchanges = []] = await readRecordings(path.join(provider.dir, "bot"));
    assert.equal(exchanges.length, 10);
  });

  it("saves no credentials", async () => {
    await using provider = await startProvider((outgoing, _count, body) => {
      outgoing.writeHead(200, { "content-type": "application/json" });
      outgoing.end(body);
    });

    const secret = `sk-${"a1".repeat(20)}`;

    const body = prompt(`My key is ${secret}, card 4242`, {
      account: { email: "dana@example.com" },
    });

    const redact = ["account.email", /card \d+/u];
    const live = await provider.ask(body, { redact });
    assert.match(live.text, /dana@example\.com/u);
    const replayed = await provider.ask(body, { mode: "replay", redact });
    assert.equal(replayed.status, 200);

    const { text } = await provider.saved();
    assert.doesNotMatch(text, /header-secret|url-secret|a1a1|dana@|4242/u);
    assert.match(text, /\[redacted\]/u);
  });

  it("doesn't save a failure that would pass on another try", async () => {
    await using provider = await startProvider((outgoing, count) => {
      outgoing.writeHead([429, 401, 503][count - 1] ?? 400, { "content-type": "application/json" });
      outgoing.end(JSON.stringify({ count }));
    });

    const statuses = [
      await provider.ask(prompt("Hi")),
      await provider.ask(prompt("Hi")),
      await provider.ask(prompt("Hi")),
      await provider.ask(prompt("Hi")),
      await provider.ask(prompt("Hi")),
    ].map(({ status }) => status);

    assert.deepEqual(statuses, [429, 401, 503, 400, 400]);
    assert.equal(provider.calls(), 4);
  });

  it("replays a stream event by event, at its pace", async () => {
    await using provider = await startProvider((outgoing) => {
      outgoing.writeHead(200, { "content-type": "text/event-stream" });
      outgoing.write('data: {"text":"caf');
      setTimeout(() => {
        outgoing.end('é"}\n\ndata: [DONE]\n\n');
      }, 60);
    });

    const live = await provider.ask(prompt("Hi"));
    const startedAt = performance.now();
    const replayed = await provider.ask(prompt("Hi"), { latency: "real", mode: "replay" });
    assert.equal(replayed.text, live.text);
    assert.ok(performance.now() - startedAt >= 50);

    const [[exchange] = []] = await readRecordings(path.join(provider.dir, "bot"));
    const content = exchange?.response.content;

    assert.deepEqual(content?.type === "events" && content.events.map(({ data }) => data), [
      'data: {"text":"café"}\n\n',
      "data: [DONE]\n\n",
    ]);
  });

  it("doesn't save a stream that breaks off", async () => {
    await using provider = await startProvider((outgoing, count) => {
      outgoing.writeHead(200, { "content-type": "text/event-stream" });
      outgoing.write("data: 1\n\n");

      if (count === 1) {
        setTimeout(() => {
          outgoing.destroy();
        }, 20);
      } else {
        outgoing.end("data: [DONE]\n\n");
      }
    });

    await assert.rejects(provider.ask(prompt("Hi")));
    const whole = await provider.ask(prompt("Hi"));
    assert.equal(whole.text, "data: 1\n\ndata: [DONE]\n\n");
  });

  it("refuses a mock name that isn't one", () => {
    assert.throws(() => recordFetch({ mock: "../bot" }), /isn't a mock name/u);
  });
});

describe("startRecordingProxy", () => {
  it("stands in for each provider, and prunes what nothing asked for", async () => {
    await using provider = await startProvider();
    const options = { dir: provider.dir, latency: "none", mock: "bot" } as const;
    const upstreams = { anthropic: `${provider.origin}/v1`, openai: `${provider.origin}/v1/` };

    {
      await using proxy = await startRecordingProxy({ ...options, upstreams });
      await post(`${proxy.baseUrls.openai}/chat/completions`, "one");
      await post(`${proxy.baseUrls.openai}/chat/completions`, "two");
      await post(`${proxy.baseUrls.anthropic}/v1/messages`, "three");
      assert.equal(proxy.stats.recorded, 3);
    }

    await using proxy = await startRecordingProxy({ ...options, mode: "replay" });

    assert.equal(await post(`${proxy.baseUrls.openai}/chat/completions`, "two"), '{"answer":2}');
    assert.equal(await post(`${proxy.baseUrls.anthropic}/messages`, "three"), '{"answer":3}');
    assert.equal(await proxy.prune(), 1);
    const { names } = await provider.saved();
    assert.equal(names.length, 2);
    await post(`${proxy.baseUrls.openai}/chat/completions`, "one");
    assert.equal(proxy.stats.missed.length, 1);
  });
});
