import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "node:test";

import {
  Client,
  InMemoryTransport,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import type { Transport } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { z } from "zod";

import { createMockMcpServer, json, sequence, text, toolError } from "./index.ts";

const createOrders = () =>
  createMockMcpServer({
    name: "Order desk",
    tools: {
      lookupOrder: {
        description: "Find an order by id",
        inputSchema: z.object({ id: z.string() }),
        scenarios: [
          { reply: json({ status: "delivered", total: 48 }), when: { input: { id: "A-1042" } } },
          { reply: toolError("Order not found") },
        ],
      },
      poll: { scenarios: [{ reply: sequence(text("pending"), text("done")) }] },
    },
    version: "2.0.0",
  });

const poll = async (client: Client) => {
  const result = await client.callTool({ arguments: {}, name: "poll" });

  return result.content;
};

const modes = { current: { pin: "2026-07-28" }, older: "legacy" } as const;

for (const [name, mode] of Object.entries(modes)) {
  const connect = async (transport: Transport) => {
    const client = new Client({ name: "test", version: "1.0.0" }, { versionNegotiation: { mode } });

    await client.connect(transport);

    return client;
  };

  describe(`createMockMcpServer, with a client of the ${name} protocol`, () => {
    it("answers in memory, and keeps its calls", async () => {
      const server = createOrders();
      const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
      server.connect(serverSide);
      const client = await connect(clientSide);
      assert.partialDeepStrictEqual(client.getServerVersion(), {
        name: "Order desk",
        version: "2.0.0",
      });

      const found = await client.callTool({ arguments: { id: "A-1042" }, name: "lookupOrder" });
      assert.deepEqual(found.structuredContent, { status: "delivered", total: 48 });
      await client.callTool({ arguments: { id: "?" }, name: "lookupOrder" });

      assert.partialDeepStrictEqual(server.calls, [
        {
          arguments: { id: "A-1042" },
          method: "tools/call",
          name: "lookupOrder",
          result: { structuredContent: { status: "delivered", total: 48 } },
        },
        { arguments: { id: "?" }, name: "lookupOrder", result: { isError: true } },
      ]);

      await server.reset();
      assert.deepEqual(server.calls, []);
      await client.close();
    });

    it("answers over HTTP, with one memory across its transports", async () => {
      const server = createOrders();
      await using listening = await server.listen();
      const client = await connect(new StreamableHTTPClientTransport(new URL(listening.url)));
      assert.deepEqual(await poll(client), [{ text: "pending", type: "text" }]);

      const inProcess = await connect(
        new StreamableHTTPClientTransport(new URL("http://mock.test/anything"), {
          fetch: server.fetch,
        }),
      );

      assert.deepEqual(await poll(inProcess), [{ text: "done", type: "text" }]);
      assert.equal(server.calls.length, 2);
      await client.close();
      await inProcess.close();
    });

    it("answers over stdio, and exits on a fault", async () => {
      const transport = new StdioClientTransport({
        args: [path.join(import.meta.dirname, "test-support/stdio-server.ts")],
        command: process.execPath,
      });

      const client = await connect(transport);
      const found = await client.callTool({ arguments: {}, name: "lookupOrder" });
      assert.deepEqual(found.structuredContent, { total: 48 });
      assert.deepEqual(await poll(client), [{ text: "pending", type: "text" }]);
      await assert.rejects(poll(client), /closed/iu);
    });
  });
}
