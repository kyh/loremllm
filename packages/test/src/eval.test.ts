import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { defineEval, runEval } from "./eval.ts";
import { defineMock, oneOf, text } from "./index.ts";
import refundEval from "./test-support/cancel.eval.ts";

const coin = defineMock("coin", {
  scenarios: [
    {
      name: "flip",
      reply: oneOf([
        { name: "heads", reply: text("heads") },
        { name: "tails", reply: text("tails") },
      ]),
    },
  ],
});

const flip = async (fetch: typeof globalThis.fetch) => {
  const response = await fetch("http://mock.test/v1/chat/completions", {
    body: JSON.stringify({ messages: [{ content: "Flip", role: "user" }], model: "m" }),
    method: "POST",
  });

  return await response.text();
};

const entry = fileURLToPath(import.meta.resolve("loremllm"));

const commandRun = spawnSync(
  process.execPath,
  [
    path.join(path.dirname(entry), "cli/main.js"),
    "eval",
    "src/test-support/cancel.eval.ts",
    "--seed",
    "ci",
  ],
  { cwd: path.resolve(import.meta.dirname, ".."), encoding: "utf-8" },
);

describe("evals", () => {
  it("reports pass rates by scorer and by result", async () => {
    const report = await runEval(refundEval, { seed: "ci" });

    const { acts, asks } = {
      acts: report.byResult["refund/acts"],
      asks: report.byResult["refund/asks"],
    };

    assert.equal(report.samples, 200);
    assert.equal((acts?.samples ?? 0) + (asks?.samples ?? 0), 200);
    assert.ok(report.passRate > 0.7 && report.passRate < 0.9, `${report.passRate}`);
    assert.deepEqual([acts?.passRate, asks?.passRate], [0, 1]);
    assert.equal(report.scorers["always answers"]?.passRate, 1);
    assert.equal(report.scorers["asks first"]?.failures, acts?.samples);
    assert.equal(report.scorers["half marks"]?.mean, (1 + report.passRate) / 2);
    assert.equal(report.passed, false);
    assert.equal(report.failures[0]?.requests.length, 2);
  });

  it("draws the same samples from the same seed, and replays one failure", async () => {
    const options = { samples: 40, seed: "ci" };

    const [first, second] = [
      await runEval(refundEval, options),
      await runEval(refundEval, options),
    ];

    assert.deepEqual(first.byResult, second.byResult);
    const failure = first.failures.at(-1);
    assert.ok(failure !== undefined);
    const replay = await runEval(refundEval, { samples: 1, seed: failure.seed });
    assert.deepEqual(replay.failures[0]?.routes, failure.routes);
  });

  it("fails a sample whose task throws or never ends, and leaves it out of the scorers", async () => {
    const report = await runEval(
      defineEval({
        minPassRate: 0.2,
        mock: coin,
        name: "coin",
        samples: 30,
        task: async ({ llm }) => {
          await flip(llm.fetch);

          if (llm.matched("flip", "tails")) {
            throw new Error("tails");
          }
        },
        scorers: { ran: () => true },
      }),
      { seed: "ci" },
    );

    const tails = report.byResult["flip/tails"];
    assert.equal(report.failures.length, tails?.samples);
    assert.equal(report.failures[0]?.error, "tails");
    assert.equal(report.scorers.ran?.passRate, 1);
    assert.equal(tails?.passRate, 0);
    assert.equal(report.passed, true);

    const stuck = await runEval(
      defineEval({
        mock: coin,
        name: "stuck",
        samples: 1,
        scorers: {},
        task: async () => {
          await Promise.withResolvers<undefined>().promise;
        },
        timeoutMs: 20,
      }),
    );

    assert.match(stuck.failures[0]?.error ?? "", /within 20 ms/u);
  });

  it("refuses a score out of range, and says which scorer", async () => {
    const broken = defineEval({
      mock: coin,
      name: "coin",
      scorers: { high: () => 5 },
      task: () => "",
    });

    await assert.rejects(runEval(broken), /scorer "high" must return/u);
    await assert.rejects(runEval(broken, { samples: 0 }), /samples must be/u);
  });

  it("runs from the command, which exits 1 below the pass rate", () => {
    const { status, stdout } = commandRun;
    assert.equal(status, 1);
    assert.match(stdout, /refund flow {2}200 samples/u);
    assert.match(stdout, /refund\/acts\s+\d+\s+0\.0%/u);
    assert.match(stdout, /--seed ci(?::\d+)? --samples 1/u);
  });
});
