import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  Client,
  InMemoryTransport,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { Client as OlderClient } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport as OlderTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { z } from "zod";

import {
  defineMock,
  delay,
  error,
  fault,
  json,
  lorem,
  markdown,
  oneOf,
  sequence,
  text,
} from "../builders.ts";
import type { MockEngineOptions } from "../engine.ts";
import { createMockEngine } from "../engine.ts";
import { parseMock, serializeMock } from "../mock-schema.ts";
import { startMockServer } from "../node/server.ts";
import { image, resourceLink, toolError } from "./builders.ts";
import "./server.ts";
import type { JsonObject } from "../types.ts";
import type { McpDefinition, McpScenario } from "./types.ts";

const URL_BASE = "http://mock.test/m/orders/mcp";

const definition: McpDefinition = {
  instructions: "Look up orders before refunding.",
  prompts: [
    {
      arguments: [{ name: "ticket", required: true }],
      messages: [{ content: { text: "Triage: {{arguments.ticket}}", type: "text" }, role: "user" }],
      name: "triage",
    },
  ],
  resources: [
    { mimeType: "text/markdown", name: "policy", text: "30 days.", uri: "docs://policy" },
    { name: "order", text: "Order {{params.id}}", uriTemplate: "orders://{id}" },
  ],
  tools: {
    lookupOrder: {
      description: "Find an order by id",
      inputSchema: z.object({ id: z.string() }),
      outputSchema: z.object({ id: z.string(), total: z.number() }),
      scenarios: [
        {
          name: "found",
          reply: json({ id: "{{input.id}}", total: 48 }),
          when: { input: { id: /^A-/u } },
        },
        { name: "missing", reply: toolError("Order not found") },
      ],
    },
  },
};

const versions = ["2026-07-28", "older"] as const;

type Version = (typeof versions)[number];

const connectCurrent = async (
  fetch: typeof globalThis.fetch,
  headers: Record<string, string> = {},
  url = URL_BASE,
) => {
  const client = new Client(
    { name: "test", version: "1.0.0" },
    { versionNegotiation: { mode: { pin: "2026-07-28" } } },
  );

  await client.connect(
    new StreamableHTTPClientTransport(new URL(url), { fetch, requestInit: { headers } }),
  );

  return client;
};

const connect = async (
  version: Version,
  fetch: typeof globalThis.fetch,
  headers: Record<string, string> = {},
  url = URL_BASE,
) => {
  if (version === "older") {
    const client = new OlderClient({ name: "test", version: "1.0.0" });
    await client.connect(new OlderTransport(new URL(url), { fetch, requestInit: { headers } }));

    return client;
  }

  return await connectCurrent(fetch, headers, url);
};

const engineFor = (mcp: McpDefinition, options: MockEngineOptions = {}) =>
  createMockEngine(defineMock("orders", { mcp }), { latency: "none", ...options });

const toolEngine = (scenarios: McpScenario[], options: MockEngineOptions = {}) =>
  engineFor({ tools: { act: { scenarios } } }, options);

for (const version of versions) {
  describe(`an MCP client, protocol ${version}`, () => {
    it("lists and calls tools", async () => {
      const engine = engineFor(definition);
      const client = await connect(version, engine.fetch);
      assert.equal(client.getInstructions(), "Look up orders before refunding.");
      const { tools } = await client.listTools();
      assert.equal(tools.length, 1);
      assert.partialDeepStrictEqual(tools[0], {
        description: "Find an order by id",
        inputSchema: { properties: { id: { type: "string" } }, required: ["id"], type: "object" },
        name: "lookupOrder",
      });

      const found = await client.callTool({ arguments: { id: "A-1" }, name: "lookupOrder" });
      assert.deepEqual(found.structuredContent, { id: "A-1", total: 48 });
      assert.deepEqual(found.content, [{ text: '{"id":"A-1","total":48}', type: "text" }]);

      const missing = await client.callTool({ arguments: { id: "B-1" }, name: "lookupOrder" });
      assert.equal(missing.isError, true);
      assert.deepEqual(missing.content, [{ text: "Order not found", type: "text" }]);

      const refused = await client.callTool({ arguments: {}, name: "lookupOrder" });
      assert.equal(refused.isError, true);
      assert.match(JSON.stringify(refused.content), /Invalid arguments/u);

      assert.deepEqual(
        engine.requests.map((log) => [log.scenario, log.status]),
        [
          ["lookupOrder/found", 200],
          ["lookupOrder/missing", 200],
          [undefined, 400],
        ],
      );
      await client.close();
    });

    it("reads resources and gets prompts", async () => {
      const engine = engineFor(definition);
      const client = await connect(version, engine.fetch);
      const { resources } = await client.listResources();
      const { resourceTemplates } = await client.listResourceTemplates();
      assert.deepEqual(
        [resources.map((item) => item.uri), resourceTemplates.map((item) => item.uriTemplate)],
        [["docs://policy"], ["orders://{id}"]],
      );

      const fixed = await client.readResource({ uri: "docs://policy" });
      const templated = await client.readResource({ uri: "orders://A-1" });
      assert.deepEqual(
        [...fixed.contents, ...templated.contents],
        [
          { mimeType: "text/markdown", text: "30 days.", uri: "docs://policy" },
          { text: "Order A-1", uri: "orders://A-1" },
        ],
      );
      await assert.rejects(client.readResource({ uri: "nope://x" }), /not found/iu);

      const { prompts } = await client.listPrompts();
      assert.deepEqual(prompts[0]?.arguments, [{ name: "ticket", required: true }]);
      const prompt = await client.getPrompt({ arguments: { ticket: "T-9" }, name: "triage" });
      assert.deepEqual(prompt.messages[0]?.content, { text: "Triage: T-9", type: "text" });
      await assert.rejects(client.getPrompt({ name: "triage" }), /needs the argument "ticket"/u);
      await client.close();
    });

    it("returns every kind of content", async () => {
      const engine = toolEngine([
        {
          reply: [
            text("one"),
            markdown("# two"),
            lorem({ words: 3 }),
            image("aGk=", "image/png"),
            resourceLink("docs://policy"),
            json([1, 2]),
          ],
        },
      ]);

      const client = await connect(version, engine.fetch);
      const result = await client.callTool({ arguments: {}, name: "act" });
      const { content } = z.object({ content: z.array(z.looseObject({})) }).parse(result);

      assert.deepEqual(
        content.map((block) => block.type),
        ["text", "text", "text", "image", "resource_link", "text"],
      );
      assert.partialDeepStrictEqual(content[4], { name: "docs://policy", uri: "docs://policy" });
      assert.deepEqual(result.structuredContent, version === "older" ? { result: [1, 2] } : [1, 2]);
      await client.close();
    });

    it("sends protocol errors, and names what no scenario matched", async () => {
      const engine = toolEngine([
        { reply: error(-32_050, { message: "Quota" }), when: { input: { kind: "error" } } },
        { reply: error(503), when: { input: { kind: "http" } } },
      ]);

      const client = await connect(version, engine.fetch);

      const call = async (kind: string, name = "act") =>
        await client.callTool({ arguments: { kind }, name });

      await assert.rejects(call("error"), { code: -32_050, message: /Quota/u });
      await assert.rejects(call("http"), /takes a JSON-RPC code/u);
      await assert.rejects(call("other"), /No scenario of the tool act matched/u);
      await assert.rejects(call("error", "nope"), { code: -32_602, message: /nope not found/u });
      assert.deepEqual(
        engine.requests.map((log) => [log.scenario, log.status, log.error === undefined]),
        [
          ["act/0", -32_050, true],
          ["act/1", 500, false],
          [undefined, 404, false],
          [undefined, -32_602, false],
        ],
      );
      await client.close();
    });

    it("reports progress over a reply's delays", async () => {
      const engine = toolEngine([{ reply: [delay(5), delay(5), text("done")] }], {
        latency: "real",
      });

      const client = await connect(version, engine.fetch);
      const seen: string[] = [];

      await client.callTool(
        { arguments: {}, name: "act" },
        ...(version === "older" ? [undefined] : []),
        {
          onprogress: ({ progress, total }: { progress: number; total?: number }) => {
            seen.push(`${progress}/${total ?? 0}`);
          },
        },
      );
      assert.deepEqual(seen, ["1/2", "2/2"]);
      await client.close();
    });

    it("drops the connection on a fault, over a real socket", async () => {
      await using server = await startMockServer(
        [
          defineMock("orders", {
            mcp: {
              tools: {
                act: {
                  scenarios: [
                    {
                      reply: sequence(
                        fault("abort"),
                        [delay(5), fault("timeout", { afterMs: 5 })],
                        text("back"),
                      ),
                    },
                  ],
                },
              },
            },
          }),
        ],
        { latency: "real" },
      );

      const call = async () => {
        const response = await fetch(`${server.url}/m/orders/mcp`, {
          body: JSON.stringify({
            id: 1,
            jsonrpc: "2.0",
            method: "tools/call",
            params: { arguments: {}, name: "act" },
          }),
          headers: {
            accept: "application/json, text/event-stream",
            "content-type": "application/json",
          },
          method: "POST",
        });

        return await response.text();
      };

      await assert.rejects(call());
      await assert.rejects(call());
      assert.match(await call(), /back/u);

      const client = await connect(version, fetch, {}, `${server.url}/m/orders/mcp`);
      const result = await client.callTool({ arguments: {}, name: "act" });
      assert.deepEqual(result.content, [{ text: "back", type: "text" }]);
      await client.close();
    });
  });
}

const callAct = async (
  engine: ReturnType<typeof toolEngine>,
  input: JsonObject,
  headers: Record<string, string> = {},
) => {
  const client = await connect("2026-07-28", engine.fetch, headers);
  const result = await client.callTool({ arguments: input, name: "act" });
  await client.close();

  return z.object({ content: z.array(z.object({ text: z.string() })) }).parse(result).content[0]
    ?.text;
};

describe("a tool's scenarios", () => {
  it("match arguments in part, by header, and with anyOf and not", async () => {
    const engine = toolEngine([
      { reply: text("nested"), when: { input: { filter: { tags: ["a", /^b/u] } } } },
      { reply: text("header"), when: { header: { "X-Case": "vip" } } },
      { reply: text("any"), when: { anyOf: [{ input: { n: 1 } }, { input: { n: 2 } }] } },
      { reply: text("not"), when: { not: { input: { n: 3 } } } },
      { reply: ({ input }) => text(`fallback ${JSON.stringify(input)}`) },
    ]);

    assert.equal(await callAct(engine, { filter: { limit: 5, tags: ["a", "bc"] } }), "nested");
    assert.equal(await callAct(engine, { filter: { tags: ["a"] }, n: 2 }), "any");
    assert.equal(await callAct(engine, { n: 3 }, { "x-case": "vip" }), "header");
    assert.equal(await callAct(engine, { n: 4 }), "not");
    assert.equal(await callAct(engine, { n: 3 }), 'fallback {"n":3}');
  });

  it("draw the same result for the same call, and take a pin or a forced scenario", async () => {
    const scenarios: McpScenario[] = [
      {
        name: "draw",
        reply: oneOf([
          { name: "a", reply: text("a") },
          { name: "b", reply: text("b") },
        ]),
      },
      { name: "never", reply: text("forced") },
    ];

    const engine = toolEngine(scenarios);
    const first = await callAct(engine, { n: 1 });
    assert.equal(await callAct(toolEngine(scenarios), { n: 1 }), first);

    const drawn = await Promise.all(
      Array.from({ length: 30 }, async (_item, n) => await callAct(engine, { n })),
    );

    assert.deepEqual(new Set(drawn), new Set(["a", "b"]));
    assert.equal(await callAct(engine, { n: 1 }, { "loremllm-result": "b" }), "b");
    assert.equal(await callAct(engine, { n: 1 }, { "loremllm-scenario": "never" }), "forced");
    await assert.rejects(
      callAct(engine, {}, { "loremllm-scenario": "nope" }),
      /No tool has a scenario named "nope"/u,
    );
  });

  it("hold json to the outputSchema, or build it from there", async () => {
    const outputSchema = {
      properties: { total: { maximum: 9, minimum: 5, type: "integer" } },
      required: ["total"],
      type: "object",
    };

    const engineWith = (scenario: McpScenario) =>
      engineFor({ tools: { act: { outputSchema, scenarios: [scenario] } } });

    const built = await callAct(engineWith({ reply: json({ schema: true }) }), {});
    const { total } = z.object({ total: z.int() }).parse(JSON.parse(built ?? ""));
    assert.ok(total >= 5 && total <= 9);
    await assert.rejects(callAct(engineWith({ reply: json({ total: "x" }) }), {}), /doesn't fit/u);
    await assert.rejects(callAct(engineWith({ reply: text("x") }), {}), /needs a json part/u);
  });
});

for (const version of versions) {
  describe(`a caller that leaves, protocol ${version}`, () => {
    it("ends a tool's delay", { timeout: 5000 }, async () => {
      const recorded = Promise.withResolvers<number>();

      const engine = toolEngine([{ reply: [delay(60_000), text("late")] }], {
        latency: "real",
        onRequest: ({ status }) => {
          recorded.resolve(status);
        },
      });

      const leaving = new AbortController();

      const client = await connect(version, async (input, init) => {
        const request = new Request(input, init);
        const sent = await request.clone().text();
        const isCall = sent.includes("tools/call");

        if (isCall) {
          setTimeout(() => {
            leaving.abort();
          }, 50);
        }

        return await engine.handle(isCall ? new Request(request, leaving) : request);
      });

      const call = client.callTool({ arguments: {}, name: "act" });
      const left = assert.rejects(call);
      assert.equal(await recorded.promise, 500);
      await client.close();
      await left;
    });
  });
}

describe("an engine with limits", () => {
  it("runs matching and rendering through the guard, and caps placeholders", async () => {
    let guarded = 0;

    const engine = engineFor(
      {
        ...definition,
        tools: { act: { scenarios: [{ reply: text("{{input.id}}") }] } },
      },
      {
        guard: (run) => {
          guarded += 1;

          return run();
        },
        maxPlaceholderChars: 10,
      },
    );

    const client = await connectCurrent(engine.fetch);
    await client.callTool({ arguments: { id: "short" }, name: "act" });
    assert.equal(guarded, 3);
    await client.readResource({ uri: "orders://7" });
    assert.equal(guarded, 5);
    await client.getPrompt({ arguments: { ticket: "7" }, name: "triage" });
    assert.equal(guarded, 6);
    const long = "x".repeat(11);
    const tooLong = /grow it past 10/u;
    await assert.rejects(client.callTool({ arguments: { id: long }, name: "act" }), tooLong);
    await assert.rejects(client.readResource({ uri: `orders://${long}` }), tooLong);

    await assert.rejects(
      client.getPrompt({ arguments: { ticket: long }, name: "triage" }),
      tooLong,
    );

    await client.close();
  });
});

describe("watchMcp", () => {
  it("tells clients that listen, until they stop", async () => {
    const changes = new Set<() => void>();

    const engine = engineFor(definition, {
      watchMcp: (changed) => {
        changes.add(changed);

        return () => {
          changes.delete(changed);
        };
      },
    });

    const client = await connectCurrent(engine.fetch);
    const heard = Promise.withResolvers<string>();

    client.setNotificationHandler("notifications/tools/list_changed", () => {
      heard.resolve("changed");
    });

    const subscription = await client.listen({ toolsListChanged: true });
    assert.equal(changes.size, 1);

    for (const changed of changes) {
      changed();
    }

    await heard.promise;
    await subscription.close();
    assert.equal(changes.size, 0);
    await client.close();
  });

  it("is what makes the server offer it", async () => {
    const client = await connectCurrent(engineFor(definition).fetch);
    assert.deepEqual(client.getServerCapabilities()?.tools, { listChanged: false });
    const { honoredFilter } = await client.listen({ toolsListChanged: true });
    assert.deepEqual(honoredFilter, {});
    await client.close();
  });
});

describe("createMcpServer", () => {
  it("connects to any transport", async () => {
    const engine = engineFor({
      tools: {
        act: { scenarios: [{ reply: sequence(text("first"), fault("abort")) }] },
      },
    });

    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const server = await engine.createMcpServer();
    await server.connect(serverSide);
    const client = new Client({ name: "test", version: "1.0.0" });
    await client.connect(clientSide);
    const first = await client.callTool({ arguments: {}, name: "act" });
    assert.deepEqual(first.content, [{ text: "first", type: "text" }]);
    await assert.rejects(client.callTool({ arguments: {}, name: "act" }), /closed/iu);
  });

  it("says so when the mock has no mcp block", async () => {
    const engine = createMockEngine(defineMock("orders", { scenarios: [] }));
    await assert.rejects(engine.createMcpServer(), /orders has no mcp block/u);
    const response = await engine.fetch(URL_BASE, { body: "{}", method: "POST" });
    assert.equal(response.status, 400);
  });
});

describe("an mcp block as JSON", () => {
  it("reads back what it wrote, with schemas as JSON Schema", async () => {
    const written = serializeMock(defineMock("orders", { mcp: definition }));
    const read = parseMock(written);
    assert.deepEqual(serializeMock(read), written);

    const engine = createMockEngine(read);
    const client = await connect("2026-07-28", engine.fetch);
    const found = await client.callTool({ arguments: { id: "A-1" }, name: "lookupOrder" });
    assert.deepEqual(found.structuredContent, { id: "A-1", total: 48 });
    await client.close();
  });

  it("refuses an HTTP status as a tool's error", () => {
    assert.throws(
      () =>
        parseMock({
          mcp: { tools: { act: { scenarios: [{ reply: { status: 503, type: "error" } }] } } },
          slug: "orders",
        }),
      /isn't a mock/u,
    );
  });
});
