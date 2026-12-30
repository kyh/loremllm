import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { createRouterClient } from "@orpc/server";
import type { McpDefinition, McpScenario } from "loremllm";
import { defineMock, error, fault, json, sequence, serializeMock, text, toolError } from "loremllm";

import { appRouter } from "../root-router.ts";
import { dbSuiteSkip, resetDatabaseBeforeEach } from "../test-support/db-suite.test-utils.ts";
import { createOwner } from "../test-support/organization.test-utils.ts";
import { answerMockRequest } from "./mock-host.ts";

type Owner = Awaited<ReturnType<typeof createOwner>>;

const clientFor = (owner: Owner) => createRouterClient(appRouter, { context: owner.context });

const definitionOf = (mcp: McpDefinition, visibility: "private" | "public" = "public") =>
  serializeMock(defineMock("bot", { mcp, visibility }));

const actOf = (scenarios: McpScenario[]) => ({ tools: { act: { scenarios } } });

const deferred: Promise<void>[] = [];

const settle = async () => {
  await Promise.all(deferred.splice(0));
};

const hostedFetch: typeof fetch = async (input, init) => {
  const request = new Request(input, init);
  const [project = "", mock = "", ...path] = new URL(request.url).pathname.split("/").slice(2);

  return await answerMockRequest(request, { mock, path: `/${path.join("/")}`, project }, (task) => {
    deferred.push(task());
  });
};

const connect = async ({
  headers = {},
  mock = "bot",
  mode = "2026-07-28",
  onChanged,
}: {
  headers?: Record<string, string>;
  mock?: string;
  mode?: "2026-07-28" | "legacy";
  onChanged?: () => void;
} = {}) => {
  const client = new Client(
    { name: "test", version: "1.0.0" },
    {
      versionNegotiation: { mode: mode === "legacy" ? mode : { pin: mode } },
      ...(onChanged && { listChanged: { tools: { autoRefresh: false, onChanged } } }),
    },
  );

  await client.connect(
    new StreamableHTTPClientTransport(new URL(`https://loremllm.test/m/acme/${mock}/mcp`), {
      fetch: hostedFetch,
      requestInit: { headers },
    }),
  );

  return client;
};

describe("a hosted mock as an MCP server", { skip: dbSuiteSkip }, () => {
  resetDatabaseBeforeEach();

  for (const mode of ["2026-07-28", "legacy"] as const) {
    test(`answers its project's key and logs the call, protocol ${mode}`, async () => {
      const acme = await createOwner("acme");

      const definition = definitionOf(
        {
          prompts: [
            {
              messages: [{ content: { text: "Go {{arguments.to}}", type: "text" }, role: "user" }],
              name: "go",
            },
          ],
          resources: [{ name: "order", text: "Order {{params.id}}", uriTemplate: "orders://{id}" }],
          tools: {
            lookupOrder: {
              inputSchema: { properties: { id: { type: "string" } }, required: ["id"] },
              scenarios: [
                {
                  name: "found",
                  reply: json({ id: "{{input.id}}" }),
                  when: { input: { id: /^A-/u } },
                },
                { reply: toolError("Order not found") },
              ],
            },
          },
        },
        "private",
      );

      await clientFor(acme).mock.create({ definition });
      await assert.rejects(connect({ mode }), /private/u);

      const { key } = await clientFor(acme).apiKey.create({ name: "a", scopes: ["mocks:call"] });
      const client = await connect({ headers: { authorization: `Bearer ${key}` }, mode });
      const { tools } = await client.listTools();

      assert.deepEqual(
        tools.map(({ name }) => name),
        ["lookupOrder"],
      );

      const found = await client.callTool({ arguments: { id: "A-1" }, name: "lookupOrder" });
      assert.deepEqual(found.structuredContent, { id: "A-1" });
      const missing = await client.callTool({ arguments: { id: "B-1" }, name: "lookupOrder" });
      assert.equal(missing.isError, true);
      const read = await client.readResource({ uri: "orders://7" });
      assert.partialDeepStrictEqual(read.contents, [{ text: "Order 7" }]);
      const prompt = await client.getPrompt({ arguments: { to: "on" }, name: "go" });
      assert.partialDeepStrictEqual(prompt.messages, [{ content: { text: "Go on" } }]);
      await client.close();
      await settle();

      const { requests } = await clientFor(acme).mock.requests({ mock: "bot", prompt: "a-1" });
      assert.equal(requests.length, 1);

      assert.partialDeepStrictEqual(requests[0], {
        endpoint: "mcp",
        prompt: 'lookupOrder {"id":"A-1"}',
        scenario: "lookupOrder/found",
        status: 200,
      });

      const { log } = await clientFor(acme).mock.request({
        id: requests[0]?.id ?? "",
        mock: "bot",
      });

      assert.partialDeepStrictEqual(log.mcp, { result: { structuredContent: { id: "A-1" } } });
      assert.ok(!JSON.stringify(log).includes(key));
    });
  }

  test("tells a client that listens about a new version, unless it pins one", async () => {
    const acme = await createOwner("acme");
    await clientFor(acme).mock.create({ definition: definitionOf(actOf([{ reply: text("1") }])) });
    const changed = Promise.withResolvers<string>();

    const client = await connect({
      onChanged: () => {
        changed.resolve("changed");
      },
    });

    const pinned = await connect({ mock: "bot@1", onChanged: () => assert.fail("bot@1 changed") });
    assert.deepEqual(client.getServerCapabilities()?.tools, { listChanged: true });
    assert.deepEqual(pinned.getServerCapabilities()?.tools, { listChanged: false });

    await clientFor(acme).mock.replace({
      definition: definitionOf({ tools: { added: { scenarios: [{ reply: text("2") }] } } }),
      mock: "bot",
    });

    await changed.promise;
    const { tools } = await client.listTools();
    assert.equal(tools[0]?.name, "added");
    const old = await pinned.listTools();
    assert.equal(old.tools[0]?.name, "act");
    await Promise.all([client.close(), pinned.close()]);
    await settle();
  });

  test("keeps a sequence going across calls, and plays errors and faults", async () => {
    const acme = await createOwner("acme");

    await clientFor(acme).mock.create({
      definition: definitionOf(
        actOf([
          {
            reply: sequence(
              text("first"),
              error(-32_602, { message: "Bad id" }),
              fault("abort"),
              text("last"),
            ),
          },
        ]),
      ),
    });

    const client = await connect();
    const call = async () => await client.callTool({ name: "act" });
    assert.partialDeepStrictEqual(await call(), { content: [{ text: "first" }] });
    await assert.rejects(call(), { code: -32_602 });
    await assert.rejects(call());
    assert.partialDeepStrictEqual(await call(), { content: [{ text: "last" }] });
    await client.close();
    await settle();
    const { requests } = await clientFor(acme).mock.requests({ mock: "bot" });

    assert.deepEqual(
      requests.map(({ status }) => status).toSorted((a, b) => a - b),
      [-32_602, -32_000, 200, 200],
    );
  });

  test("stops a RegExp that never ends, in a condition or a schema", async () => {
    const acme = await createOwner("acme");
    const slow = "^(?:a+)+$";

    await clientFor(acme).mock.create({
      definition: definitionOf({
        tools: {
          condition: {
            scenarios: [{ reply: text("x"), when: { input: { id: new RegExp(slow, "u") } } }],
          },
          schema: {
            inputSchema: { properties: { id: { pattern: slow, type: "string" } } },
            scenarios: [{ reply: text("x") }],
          },
        },
      }),
    });

    const client = await connect();
    const id = `${"a".repeat(60)}!`;
    const startedAt = performance.now();

    for (const name of ["condition", "schema"]) {
      // oxlint-disable-next-line no-await-in-loop -- each call has the machine to itself, so the time says what the guard allows
      await assert.rejects(client.callTool({ arguments: { id }, name }), /too long/u);
    }

    assert.ok(performance.now() - startedAt < 3000);
    await client.close();
    await settle();
  });

  test("counts tools' scenarios, and refuses a RegExp in one that doesn't compile", async () => {
    const acme = await createOwner("acme");
    const reply = text("x");

    await assert.rejects(
      clientFor(acme).mock.create({
        definition: serializeMock(
          defineMock("bot", {
            mcp: actOf(Array.from({ length: 60 }, () => ({ reply }))),
            scenarios: Array.from({ length: 41 }, () => ({ reply })),
          }),
        ),
      }),
      /at most 100 scenarios/u,
    );

    await assert.rejects(
      clientFor(acme).mock.create({
        definition: {
          mcp: {
            tools: { act: { scenarios: [{ reply, when: { input: { id: { regex: "(" } } } }] } },
          },
          slug: "bot",
        },
      }),
      /isn't a valid RegExp/u,
    );
  });

  test("says so when the mock has no mcp block", async () => {
    const acme = await createOwner("acme");

    await clientFor(acme).mock.create({
      definition: { scenarios: [{ reply: text("x") }], slug: "bot", visibility: "public" },
    });

    await assert.rejects(connect({ mode: "legacy" }), /no mcp block/u);
  });
});
