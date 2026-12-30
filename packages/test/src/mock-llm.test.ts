import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";

import { generateText, stepCountIs, tool } from "ai";
import { loadMock } from "loremllm/node";
import { z } from "zod";

import { defineMock, mockLLM, oneOf, reasoning, sequence, text, toolCall } from "./index.ts";
import { createAgent } from "./test-support/agent.test-utils.ts";

const supportBot = defineMock("support-bot", {
  scenarios: [
    {
      name: "cancel",
      reply: oneOf([
        { name: "steps", reply: text("Go to Settings."), weight: 99 },
        { name: "escalate", reply: text("Asking a person."), weight: 1 },
      ]),
      when: { prompt: "cancel" },
    },
    { reply: sequence(text("first"), text("second")), when: { prompt: "step" } },
  ],
});

describe("mockLLM", () => {
  it("runs an agent's real tools over HTTP", async () => {
    await using llm = await mockLLM();
    llm.on(/refund/iu).replyOnce(toolCall("lookupOrder", { id: "A-1042" }));
    llm
      .on({ toolResult: "lookupOrder" })
      .replyOnce(toolCall("refund", { amount: 48, id: "A-1042" }));
    llm.on({ toolResult: "refund" }).reply(text("Done."));

    const agent = createAgent(`${llm.url}/v1`);
    assert.equal(await agent.run("Refund order A-1042"), "Done.");
    assert.deepEqual(agent.refunds, [{ amount: 48, id: "A-1042" }]);
    assert.ok(llm.prompted("refund ORDER"));
    assert.ok(llm.requested("refund", { amount: 48 }));
    assert.ok(!llm.requested("refund", { amount: 1 }));
    assert.ok(llm.received("lookupOrder", { status: "delivered" }));
    assert.equal(llm.requests.length, 3);
  });

  it("uses up replyOnce in order, then reply, then the mock's own", async () => {
    await using llm = await mockLLM(supportBot);
    const { run } = createAgent(`${llm.url}/v1`);
    llm.on("cancel").replyOnce(text("a")).replyOnce(text("b"));
    assert.equal(await run("cancel"), "a");
    assert.equal(await run("cancel"), "b");
    assert.match(await run("cancel"), /Settings|person/u);
    llm.on("cancel").reply(text("c")).replyOnce(text("d"));
    assert.deepEqual(
      [await run("cancel"), await run("cancel"), await run("cancel")],
      ["d", "c", "c"],
    );
  });

  it("gives each replyOnce to one of several requests at the same time", async () => {
    await using llm = await mockLLM();
    const { run } = createAgent(`${llm.url}/v1`);
    llm.on("hi").replyOnce(text("a")).replyOnce(text("b")).replyOnce(text("c"));
    const answers = await Promise.all([run("hi"), run("hi"), run("hi")]);
    assert.deepEqual(answers.toSorted(), ["a", "b", "c"]);
    await assert.rejects(run("hi"), /No scenario in mock matched the prompt/u);
  });

  it("keeps an unnamed scenario's place while others are added ahead of it", async () => {
    await using llm = await mockLLM(supportBot);
    const { run } = createAgent(`${llm.url}/v1`);
    assert.equal(await run("step"), "first");
    llm.on("other").reply(text("x"));
    assert.equal(await run("step"), "second");
    assert.ok(llm.matched("1"));
  });

  it("pins a result, and names the ones there are", async () => {
    await using llm = await mockLLM(supportBot);
    const { run } = createAgent(`${llm.url}/v1`);
    llm.pin("cancel", "escalate");
    assert.equal(await run("cancel"), "Asking a person.");
    assert.ok(llm.matched("cancel", "escalate"));
    assert.throws(() => {
      llm.pin("cancel", "nope");
    }, /It has steps, escalate/u);
    assert.throws(() => {
      llm.pin("nope", "steps");
    }, /It has cancel, 1/u);
  });

  it("forgets everything on reset, and refuses requests once closed", async () => {
    const llm = await mockLLM(supportBot);
    const { run } = createAgent(`${llm.url}/v1`);
    llm.on("step").reply(text("x"));
    await run("step");
    await llm.reset();
    assert.equal(llm.requests.length, 0);
    assert.equal(await run("step"), "first");
    await llm.close();
    await llm.close();
    await assert.rejects(run("step"));
  });

  it("is an AI SDK model", async () => {
    await using llm = await mockLLM();
    llm.on("weather").reply(toolCall("getWeather", { city: "Lisbon" }));
    llm
      .on({ toolResult: { name: "getWeather", output: { tempC: 21 } } })
      .reply(reasoning("Warm."), text("21°C."));

    const result = await generateText({
      model: llm.model,
      prompt: "What's the weather?",
      stopWhen: stepCountIs(3),
      tools: {
        getWeather: tool({
          execute: () => ({ tempC: 21 }),
          inputSchema: z.object({ city: z.string() }),
        }),
      },
    });

    assert.equal(result.text, "21°C.");
    assert.equal(result.finalStep.reasoningText, "Warm.");
  });

  it("finds a project's mock by its slug", async () => {
    const cwd = await mkdtemp(path.join(tmpdir(), "loremllm-"));

    try {
      await mkdir(path.join(cwd, "loremllm/mocks"), { recursive: true });
      await writeFile(
        path.join(cwd, "loremllm/mocks/saved.json"),
        JSON.stringify({ scenarios: [{ reply: { text: "Hi", type: "text" } }], slug: "saved" }),
      );
      await using llm = await mockLLM(await loadMock("saved", { cwd }));
      assert.equal(await createAgent(`${llm.url}/v1`).run("Hello"), "Hi");
      await assert.rejects(loadMock("other", { cwd }), /no mock named "other"/u);
    } finally {
      await rm(cwd, { force: true, recursive: true });
    }
  });
});
