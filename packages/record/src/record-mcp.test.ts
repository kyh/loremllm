/* oxlint-disable landmines/no-cold-start-in-test -- node:test sets no timeout, and a spawned server is what is under test */
import assert from "node:assert/strict";
import { readFile, rm } from "node:fs/promises";
import path from "node:path";
import { describe, it } from "node:test";

import { createMcpProject } from "./test-support/mcp-project.test-utils.ts";
import type { JsonObject } from "./json.ts";

const hello: JsonObject[] = [
  { id: 0, method: "initialize", params: { clientInfo: { name: "test" } } },
  { method: "notifications/initialized" },
];

const call = (id: number, order: string) => ({
  id,
  method: "tools/call",
  params: { _meta: { progressToken: id }, arguments: { id: order }, name: "lookupOrder" },
});

const found = (id: number, order: string) => ({
  id,
  jsonrpc: "2.0",
  result: { content: [{ text: `found ${order}`, type: "text" }] },
});

describe("recordMcp", () => {
  it("records a server, then answers without it", async () => {
    await using project = await createMcpProject();
    const live = await project.talk([...hello, call(1, "A-1")]);
    assert.partialDeepStrictEqual(live.answers.at(-1) ?? {}, found(1, "A-1"));
    assert.equal(live.answers.length, 3);
    assert.equal(live.stats.recorded, 2);
    await rm(path.join(project.dir, "started"));

    const replayed = await project.talk([...hello, call(7, "A-1"), call(8, "A-2")], {
      mode: "replay",
    });

    assert.deepEqual(replayed.answers[1], found(7, "A-1"));
    assert.match(JSON.stringify(replayed.answers[2]), /No recording of bot answers tools\/call/u);
    assert.equal(replayed.stats.missed.length, 1);
    assert.equal(project.wasStarted(), false);
    assert.match(await readFile(path.join(project.dir, "bot/mcp.json"), "utf-8"), /lookupOrder/u);
  });

  it("starts the server for a new call, and introduces itself first", async () => {
    await using project = await createMcpProject();
    await project.talk([...hello, call(1, "A-1")]);
    const { answers, stats } = await project.talk([...hello, call(1, "A-1"), call(2, "A-2")]);
    assert.partialDeepStrictEqual(answers.at(-1) ?? {}, found(2, "A-2"));
    assert.deepEqual([stats.replayed, stats.recorded], [2, 1]);
  });

  it("answers with an error when the server exits, and saves nothing", async () => {
    await using project = await createMcpProject();
    const { answers, stats } = await project.talk([...hello, { id: 1, method: "crash" }]);
    assert.match(JSON.stringify(answers.at(-1)), /exited with 3/u);
    assert.equal(stats.recorded, 1);

    const missing = await project.talk([{ id: 1, method: "tools/list" }], {
      command: "loremllm-no-such-command",
    });

    assert.match(JSON.stringify(missing.answers), /didn't start/u);
  });
});
