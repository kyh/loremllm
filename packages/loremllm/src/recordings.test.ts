import assert from "node:assert/strict";
import { test } from "node:test";

import { createMockEngine } from "./engine.ts";
import "./mcp/server.ts";
import { parseMock } from "./mock-schema.ts";
import { mockFromFiles } from "./recordings.ts";
import type { JsonObject } from "./types.ts";

const recordingOf = (prompt: string, reply: string) =>
  JSON.stringify({
    exchanges: [
      {
        request: {
          body: { messages: [{ content: prompt, role: "user" }], model: "gpt-5" },
          method: "POST",
          path: "/v1/chat/completions",
        },
        response: {
          atMs: 5,
          content: {
            type: "json",
            value: {
              choices: [
                {
                  finish_reason: "stop",
                  index: 0,
                  message: { content: reply, role: "assistant" },
                },
              ],
              id: "chatcmpl-1",
            },
          },
          headers: { "content-type": "application/json" },
          status: 200,
        },
      },
    ],
    version: 1,
  });

test("recording files become a mock that answers as the model did", async () => {
  const definition = await mockFromFiles("recorded", [
    { name: "track.json", text: recordingOf("Where is it?", "On its way.") },
    { name: "refund.json", text: recordingOf("Refund me", "Done.") },
  ]);

  const engine = createMockEngine(parseMock(definition), { latency: "none" });

  const response = await engine.fetch("http://mock.internal/v1/chat/completions", {
    body: JSON.stringify({ messages: [{ content: "Refund me", role: "user" }], model: "gpt-5" }),
    headers: { "content-type": "application/json" },
    method: "POST",
  });

  assert.match(await response.text(), /Done\./u);
});

const exchangeOf = (method: string, body: JsonObject, result: JsonObject) => ({
  request: { body, method, path: "mcp" },
  response: { atMs: 0, content: { type: "json", value: { result } }, headers: {}, status: 200 },
});

test("a recorded server keeps the order it listed its tools in", async () => {
  const answer = { content: [{ text: "ok", type: "text" }] };
  const inputSchema = { type: "object" };

  const recording = JSON.stringify({
    exchanges: [
      exchangeOf("tools/call", { arguments: {}, name: "unlisted" }, answer),
      exchangeOf("tools/call", { arguments: {}, name: "second" }, answer),
      exchangeOf(
        "tools/list",
        {},
        {
          tools: [
            { inputSchema, name: "first" },
            { inputSchema, name: "second" },
          ],
        },
      ),
    ],
    version: 1,
  });

  const { mcp } = parseMock(await mockFromFiles("server", [{ name: "a.json", text: recording }]));

  assert.deepEqual(Object.keys(mcp?.tools ?? {}), ["first", "second", "unlisted"]);
});

test("a file that isn't a recording is named", async () => {
  await assert.rejects(
    mockFromFiles("recorded", [{ name: "package.json", text: "{}" }]),
    /^Error: package\.json isn't a recording\.$/u,
  );
  await assert.rejects(
    mockFromFiles("recorded", [{ name: "empty.json", text: '{"exchanges":[],"version":1}' }]),
    /no reply in these recordings/u,
  );
});
