import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

import { runCli } from "../cli/commands.ts";
import { choosePush } from "../cli/hosted.ts";
import { loadProject, writtenSlugs } from "../cli/load.ts";
import { parseJson } from "../json.ts";
import { startMockServer } from "../node/server.ts";
import type { JsonValue } from "../types.ts";

const SERVER = `
import { McpServer, ResourceTemplate } from ${JSON.stringify(import.meta.resolve("@modelcontextprotocol/server"))};
import { StdioServerTransport } from ${JSON.stringify(import.meta.resolve("@modelcontextprotocol/server/stdio"))};
import { z } from ${JSON.stringify(import.meta.resolve("zod"))};

const server = new McpServer({ name: "orders", version: "3.1.0" }, { instructions: "Look up first." });
const text = (value) => ({ content: [{ text: value, type: "text" }] });

server.registerTool(
  "lookupOrder",
  { description: "Find an order", inputSchema: z.object({ id: z.string() }), outputSchema: z.object({ total: z.number() }) },
  ({ id }) =>
    id === "A-1"
      ? { ...text('{"total":48}'), structuredContent: { total: 48 } }
      : { ...text("No such order"), isError: true },
);
server.registerTool("ping", { annotations: { readOnlyHint: true } }, () => ({
  content: [
    { text: "pong", type: "text" },
    { data: "aGk=", mimeType: "image/png", type: "image" },
    { name: "policy", type: "resource_link", uri: "docs://policy" },
  ],
}));
server.registerTool("unused", {}, () => text("never"));
server.registerResource("policy", "docs://policy", { mimeType: "text/markdown" }, () => ({
  contents: [{ mimeType: "text/markdown", text: "30 days.", uri: "docs://policy" }],
}));
server.registerResource("order", new ResourceTemplate("orders://{id}", { list: undefined }), {}, (uri) => ({
  contents: [{ text: "Order " + uri.host, uri: uri.href }],
}));
server.registerPrompt("triage", { argsSchema: z.object({ ticket: z.string() }) }, ({ ticket }) => ({
  messages: [{ content: { text: "Triage " + ticket, type: "text" }, role: "user" }],
}));
await server.connect(new StdioServerTransport());
`;

const createClient = () => new Client({ name: "test", version: "1.0.0" });

const explore = async (client: Client) => {
  const { resourceTemplates } = await client.listResourceTemplates();
  const { tools } = await client.listTools();

  return {
    about: [client.getServerVersion(), client.getInstructions()],
    calls: await Promise.all([
      client.callTool({ arguments: { id: "A-1" }, name: "lookupOrder" }),
      client.callTool({ arguments: { id: "A-2" }, name: "lookupOrder" }),
      client.callTool({ arguments: {}, name: "ping" }),
    ]),
    prompt: await client.getPrompt({ arguments: { ticket: "T-1" }, name: "triage" }),
    prompts: await client.listPrompts(),
    reads: await Promise.all([
      client.readResource({ uri: "docs://policy" }),
      client.readResource({ uri: "orders://a-1" }),
    ]),
    templates: resourceTemplates.map(({ uriTemplate }) => uriTemplate),
    tools: tools.map(({ annotations, description, inputSchema, name }) => ({
      annotations,
      description,
      name,
      properties: inputSchema.properties,
    })),
  };
};

const createProject = async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), "loremllm-mcp-"));
  const script = path.join(cwd, "server.mjs");
  await writeFile(script, SERVER);

  return {
    [Symbol.asyncDispose]: async () => {
      await rm(cwd, { force: true, recursive: true });
    },
    cwd,
    record: async () => {
      const client = createClient();

      const recorder = ["record", "--mock", "orders", "--provider", "mcp", "--"];

      await client.connect(
        new StdioClientTransport({
          args: [
            fileURLToPath(new URL("../cli/main.ts", import.meta.url)),
            ...recorder,
            process.execPath,
            script,
          ],
          command: process.execPath,
          cwd,
        }),
      );

      const seen = await explore(client);
      await client.close();

      return seen;
    },
    serve: async () => {
      const { config, mocks } = await loadProject(cwd, undefined);
      const { skipped } = choosePush(mocks, await writtenSlugs(cwd, config), []);
      const server = await startMockServer(mocks, { latency: "none" });
      const client = createClient();

      await client.connect(
        new StreamableHTTPClientTransport(new URL(`${server.url}/m/orders/mcp`)),
      );

      return {
        [Symbol.asyncDispose]: async () => {
          await client.close();
          await server[Symbol.asyncDispose]();
        },
        client,
        skippedByPush: skipped,
      };
    },
  };
};

const meaning = ({ ...seen }: Awaited<ReturnType<typeof explore>>) =>
  parseJson(
    JSON.stringify(seen, (key, value: JsonValue) =>
      ["_meta", "cacheScope", "resultType", "ttlMs"].includes(key) ? undefined : value,
    ),
  );

describe("a recorded MCP server", () => {
  it("answers a client as the real one did, from recordings and once promoted", async () => {
    await using project = await createProject();
    const real = await project.record();
    assert.deepEqual(real.about, [{ name: "orders", version: "3.1.0" }, "Look up first."]);

    {
      await using served = await project.serve();
      assert.deepEqual(served.skippedByPush, ["orders"]);
      assert.deepEqual(meaning(await explore(served.client)), meaning(real));
    }

    const output: string[] = [];

    const code = await runCli(["promote", "orders"], {
      cwd: project.cwd,
      signal: new AbortController().signal,
      write: (line) => {
        output.push(line);
      },
    });

    assert.equal(code, 0, output.join(""));
    assert.match(output.join(""), /MCP tools: 3/u);
    assert.match(
      await readFile(path.join(project.cwd, "loremllm/mocks/orders.json"), "utf-8"),
      /"Triage T-1"/u,
    );

    await using promoted = await project.serve();
    assert.deepEqual(promoted.skippedByPush, []);
    assert.deepEqual(meaning(await explore(promoted.client)), meaning(real));
  });

  it("says so when it's asked for something that wasn't recorded", async () => {
    await using project = await createProject();
    await project.record();
    await using served = await project.serve();

    await assert.rejects(
      served.client.callTool({ arguments: { id: "B-9" }, name: "lookupOrder" }),
      /No scenario of the tool lookupOrder matched/u,
    );

    const { contents } = await served.client.readResource({ uri: "orders://b-9" });
    assert.match(JSON.stringify(contents), /This wasn't recorded/u);
  });
});
