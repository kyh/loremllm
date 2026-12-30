import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";

import { defineMock, error, json, reasoning, text, toolCall, usage } from "../builders.ts";
import { startMockServer } from "../node/server.ts";
import { runCli } from "./commands.ts";
import { choosePush } from "./hosted.ts";
import { loadProject, writtenSlugs } from "./load.ts";

const AGENT = `
import { writeFileSync } from "node:fs";
import OpenAI from ${JSON.stringify(import.meta.resolve("openai"))};
import Anthropic from ${JSON.stringify(import.meta.resolve("@anthropic-ai/sdk"))};

const order = process.argv[3] ?? "A-1042";
const openai = new OpenAI({ maxRetries: 0 });
const anthropic = new Anthropic({ maxRetries: 0 });
const model = "gpt-4.1";
const ask = { content: "Refund order " + order, role: "user" };
const tools = [{ function: { name: "lookupOrder", parameters: { type: "object" } }, type: "function" }];

const first = await openai.chat.completions.stream({ messages: [ask], model, tools }).finalMessage();
const call = first.tool_calls[0];
const refund = await openai.chat.completions.create({
  messages: [ask, first, { content: '{"total":48}', role: "tool", tool_call_id: call.id }],
  model,
  tools,
});

const lookup = await openai.responses.create({ input: "Track " + order, model });
const tracked = await openai.responses.create({
  input: [{ call_id: lookup.output[0].call_id, output: '"shipped"', type: "function_call_output" }],
  model,
  previous_response_id: lookup.id,
});

const summary = await openai.chat.completions.create({
  messages: [{ content: "Summarize", role: "user" }],
  model,
  response_format: { json_schema: { name: "summary", schema: { type: "object" } }, type: "json_schema" },
});

const message = await anthropic.messages
  .stream({ max_tokens: 2000, messages: [{ content: "Cancel it", role: "user" }], model: "claude", thinking: { budget_tokens: 1024, type: "enabled" } })
  .finalMessage();

const refused = await openai.chat.completions
  .create({ messages: [{ content: "Forbidden topic", role: "user" }], model })
  .catch((error) => [error.status, error.message]);

writeFileSync(process.argv[2], JSON.stringify({
  call: call.function,
  message: message.content.map((block) => block.text ?? block.thinking ?? block.input),
  refund: refund.choices[0].message.content,
  refused,
  summary: summary.choices[0].message.content,
  tokens: [refund.usage.prompt_tokens, message.usage.output_tokens],
  tracked: tracked.output_text,
}));
`;

const ANSWERS = {
  call: { arguments: '{"id":"A-1042"}', name: "lookupOrder" },
  message: ["They want out.", "It's cancelled.", { id: "A-1042" }],
  refund: "Done. $48 is on its way back.",
  refused: [422, "422 Not this."],
  summary: '{"mood":"calm"}',
  tokens: [321, 45],
  tracked: "It has shipped.",
};

const provider = defineMock("provider", {
  scenarios: [
    {
      reply: toolCall("lookupOrder", { id: "{{match.groups.order}}" }),
      when: { prompt: /refund order (?<order>\S+)/iu },
    },
    { reply: toolCall("track", { id: "A-1042" }), when: { prompt: "track" } },
    {
      reply: [text("Done. $48 is on its way back."), usage({ inputTokens: 321 })],
      when: { toolResult: "lookupOrder" },
    },
    { reply: text("It has shipped."), when: { toolResult: "track" } },
    { reply: json({ mood: "calm" }), when: { prompt: "summarize" } },
    {
      reply: [
        reasoning("They want out."),
        text("It's cancelled."),
        toolCall("notify", { id: "A-1042" }),
        usage({ outputTokens: 45 }),
      ],
      when: { prompt: "cancel" },
    },
    { reply: error(422, { message: "Not this." }), when: { prompt: "forbidden" } },
  ],
});

const createProject = async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), "loremllm-record-"));
  const agent = path.join(cwd, "agent.mjs");
  const answers = path.join(cwd, "answers.json");
  await writeFile(agent, AGENT);
  const output: string[] = [];

  const run = async (args: string[], mockUrl = "http://127.0.0.1:9") =>
    await runCli(args, {
      cwd,
      env: {
        ANTHROPIC_BASE_URL: mockUrl,
        OPENAI_BASE_URL: `${mockUrl}/v1`,
      },
      signal: new AbortController().signal,
      write: (line) => {
        output.push(line);
      },
    });

  return {
    [Symbol.asyncDispose]: async () => {
      await rm(cwd, { force: true, recursive: true });
    },
    answers: async () => {
      const parsed: unknown = JSON.parse(await readFile(answers, "utf-8"));

      return parsed;
    },
    cwd,
    output: () => output.join(""),
    record: async (flags: string[], mockUrl?: string, order = "A-1042") =>
      await run(
        [
          "record",
          "--mock=bot",
          "--provider=openai",
          "--provider=anthropic",
          "--latency=none",
          ...flags,
          "--",
          process.execPath,
          agent,
          answers,
          order,
        ],
        mockUrl,
      ),
    recordings: async () => await readdir(path.join(cwd, "loremllm/recordings/bot")),
    run,
  };
};

const recordOnce = async (project: Awaited<ReturnType<typeof createProject>>) => {
  await using server = await startMockServer([provider], { latency: "none" });
  assert.equal(await project.record([], `${server.url}/m/provider`), 0, project.output());
};

describe("loremllm record", () => {
  it("records a command's model calls, then replays them without the provider", async () => {
    await using project = await createProject();
    await recordOnce(project);
    assert.deepEqual(await project.answers(), ANSWERS);
    assert.match(project.output(), /bot: 0 replayed, 7 recorded/u);
    const recordings = await project.recordings();
    assert.equal(recordings.length, 5);

    assert.equal(await project.record(["--mode", "replay", "--prune"]), 0);
    assert.deepEqual(await project.answers(), ANSWERS);
    assert.match(project.output(), /bot: 7 replayed, 0 recorded\nPruned 0 unused/u);
  });

  it("fails when a replayed command asks something new, and prunes nothing", async () => {
    await using project = await createProject();
    await recordOnce(project);
    assert.equal(await project.record(["--mode", "replay", "--prune"], undefined, "B-7"), 1);
    assert.match(project.output(), /No recording of bot answers POST \/v1\/chat\/completions/u);
    assert.match(project.output(), /differs at "messages\.0\.content"/u);
    assert.match(project.output(), /Kept every recording/u);
    const recordings = await project.recordings();
    assert.equal(recordings.length, 5);
  });

  it("serves recordings as scenarios, to the same agent", async () => {
    await using project = await createProject();
    await recordOnce(project);
    const { config, mocks } = await loadProject(project.cwd, undefined);
    const bare = choosePush(mocks, await writtenSlugs(project.cwd, config), []);
    assert.deepEqual(bare, { chosen: [], skipped: ["bot"] });
    await using server = await startMockServer(mocks, { latency: "none" });

    assert.equal(await project.record(["--mode", "record"], `${server.url}/m/bot`), 0);
    assert.deepEqual(await project.answers(), ANSWERS);
  });

  it("promotes recordings to a mock that can be edited", async () => {
    await using project = await createProject();
    await recordOnce(project);
    assert.equal(await project.run(["promote", "bot"]), 0);
    assert.equal(await project.run(["promote", "bot"]), 1);
    const { config, mocks } = await loadProject(project.cwd, undefined);
    const bare = choosePush(mocks, await writtenSlugs(project.cwd, config), []);
    assert.deepEqual(bare.skipped, []);
    assert.equal(await project.run(["promote", "nobody"]), 1);
    assert.match(project.output(), /Nothing is recorded for nobody/u);

    const saved = await readFile(path.join(project.cwd, "loremllm/mocks/bot.json"), "utf-8");
    assert.match(saved, /"name": "Refund order A-1042 after lookupOrder"/u);
    assert.doesNotMatch(saved, /call_/u);
  });

  it("refuses options it can't use", async () => {
    await using project = await createProject();
    assert.equal(await project.run(["record", "--", "true"]), 1);
    assert.equal(await project.run(["record", "--mock", "bot"]), 1);
    assert.equal(await project.run(["record", "--mock", "Bot!", "--", "true"]), 1);
    assert.equal(await project.run(["record", "--mock", "bot", "--mode", "x", "--", "true"]), 1);
    assert.equal(await project.run(["record", "--mock", "bot", "--", "loremllm-nothing"]), 1);
    assert.match(project.output(), /loremllm-nothing didn't start/u);
  });
});
