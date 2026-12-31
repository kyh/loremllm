import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";

import { defineMock, error, oneOf, sequence, text, toolCall } from "../builders.ts";
import { parseMock, serializeMock } from "../mock-schema.ts";
import { runCli } from "./commands.ts";
import { findKey, saveLogin } from "./credentials.ts";

const supportBot = defineMock("support-bot", {
  scenarios: [
    {
      name: "cancel",
      reply: oneOf([
        { name: "steps", reply: text("Go to Settings."), weight: 3 },
        { name: "escalate", reply: toolCall("escalate", { why: "{{lastUserMessage}}" }) },
      ]),
      when: { prompt: /cancel/iu },
    },
    { name: "flaky", reply: sequence(error(429), text("OK")), when: { anyOf: [{ turn: 2 }] } },
  ],
});

const createProject = async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), "loremllm-"));
  await mkdir(path.join(cwd, "loremllm/mocks"), { recursive: true });
  await writeFile(
    path.join(cwd, "loremllm/mocks/support-bot.json"),
    JSON.stringify(serializeMock(supportBot)),
  );
  const output: string[] = [];
  const printed = Promise.withResolvers<string>();
  const stopping = new AbortController();

  return {
    [Symbol.asyncDispose]: async () => {
      await rm(cwd, { force: true, recursive: true });
    },
    cwd,
    output: () => output.join(""),
    run: async (...args: string[]) =>
      await runCli(args, {
        cwd,
        signal: stopping.signal,
        write: (line) => {
          output.push(line);
          const url = /http:\/\/localhost:\d+(?=\/_inspect)/u.exec(line)?.[0];

          if (url !== undefined) {
            printed.resolve(url);
          }
        },
      }),
    stop: () => {
      stopping.abort();
    },
    url: printed.promise,
  };
};

describe("mocks as JSON", () => {
  it("reads back what it wrote", () => {
    const written = serializeMock(supportBot);
    assert.deepEqual(serializeMock(parseMock(written)), written);
  });

  it("refuses a function, and names what's wrong in a file", () => {
    assert.throws(
      () => serializeMock(defineMock("a", { scenarios: [{ reply: () => text("x") }] })),
      /function at "reply"/u,
    );
    assert.throws(
      () => parseMock({ scenarios: [{ reply: { text: "x", type: "text" }, wen: {} }], slug: "a" }),
      /scenarios\[0\]/u,
    );
  });
});

describe("loremllm", () => {
  it("writes a config once", async () => {
    await using project = await createProject();
    assert.equal(await project.run("init"), 0);
    assert.match(
      await readFile(path.join(project.cwd, "loremllm.config.ts"), "utf-8"),
      /defineConfig/u,
    );
    assert.equal(await project.run("init"), 1);
  });

  it("says what to install when the config's package is missing", async () => {
    await using project = await createProject();
    assert.equal(await project.run("init"), 0);
    assert.equal(await project.run("login", "--no-browser"), 1);
    assert.match(project.output(), /needs loremllm.*npm install -D loremllm/u);
  });

  it("tests a prompt", async () => {
    await using project = await createProject();
    assert.equal(await project.run("test", "support-bot", "cancel it"), 0);
    assert.match(project.output(), /Answered by cancel, result (?:steps|escalate)/u);
    assert.equal(await project.run("test", "support-bot", "hello"), 1);
    assert.match(project.output(), /No scenario in support-bot matched the prompt "hello"/u);
    assert.equal(await project.run("test", "other", "hello"), 1);
    assert.match(project.output(), /no mock named "other"/u);
  });

  it("samples where a prompt lands", async () => {
    await using project = await createProject();
    assert.equal(await project.run("route", "support-bot", "cancel it", "--samples", "400"), 0);

    const share = Number(
      /cancel {2}steps\s+(?<share>[\d.]+)%/u.exec(project.output())?.groups?.share,
    );

    assert.ok(share > 66 && share < 84, `steps ${share}`);
  });

  it("runs every eval, one after the other, and fails when one does", async () => {
    await using project = await createProject();

    const writeEval = async (name: string, passRate: number) => {
      await writeFile(
        path.join(project.cwd, `${name}.eval.js`),
        `export default {
          name: "${name}",
          run: async ({ samples, seed }) => ({
            byResult: {}, durationMs: 1, failures: [], minPassRate: 1, name: "${name}",
            passed: ${passRate} === 1, passRate: ${passRate}, samples, scorers: {}, seed,
          }),
        };`,
      );
    };

    assert.equal(await project.run("eval"), 1);
    assert.match(project.output(), /No evals found/u);
    await writeEval("good", 1);
    assert.equal(await project.run("eval", "--samples", "3"), 0);
    await writeEval("bad", 0.9999);
    assert.equal(await project.run("eval", "--samples", "3"), 1);
    assert.match(project.output(), /bad {2}3 samples .+ 99\.9% passed[\s\S]+good {2}3 samples/u);
    assert.equal(await project.run("eval", "good.eval.js", "--samples", "3"), 0);
    assert.equal(await project.run("eval", "none.eval.js"), 1);
    await writeFile(path.join(project.cwd, "broken.eval.js"), 'import "./agent";');
    assert.equal(await project.run("eval", "broken.eval.js"), 1);
    assert.match(project.output(), /NODE_OPTIONS="--import tsx"/u);
    await writeFile(path.join(project.cwd, "empty.eval.js"), "export default {};");
    assert.equal(await project.run("eval", "empty.eval.js"), 1);
    assert.match(project.output(), /must `export default defineEval/u);
  });

  it("serves mocks, and stops on an unmatched request when strict", async () => {
    await using project = await createProject();
    const exit = project.run("dev", "--port", "0", "--strict", "--latency", "none");
    const url = `${await project.url}/m/support-bot/v1/chat/completions`;

    const ask = async (content: string) =>
      await fetch(url, {
        body: JSON.stringify({ messages: [{ content, role: "user" }], model: "m" }),
        method: "POST",
      });

    const matched = await ask("cancel");
    const unmatched = await ask("hello");
    assert.deepEqual([matched.status, unmatched.status], [200, 404]);
    assert.equal(await exit, 1);
  });

  it("refuses options it can't use", async () => {
    await using project = await createProject();
    assert.equal(await project.run("dev", "--port", "99999"), 1);
    assert.equal(await project.run("dev", "--latency", "slow"), 1);
    assert.equal(await project.run("dev", "--prot", "1"), 1);
    assert.equal(await project.run("nope"), 1);
  });
});

const contextFor = (cwd: string, env: Record<string, string> = {}) => ({
  cwd,
  env: { XDG_CONFIG_HOME: cwd, ...env },
  signal: new AbortController().signal,
  write: (line: string) => {
    assert.fail(line);
  },
});

describe("logins", () => {
  it("keeps a key for each project and address, for this user alone", async () => {
    await using project = await createProject();
    const hosted = contextFor(project.cwd);
    const own = contextFor(project.cwd, { LOREMLLM_API_URL: "http://localhost:3000/" });
    await saveLogin(hosted, "acme", "lm_live_acme");
    const file = await saveLogin(hosted, "globex", "lm_live_globex");
    await saveLogin(own, "acme", "lm_live_own");
    const { mode } = await stat(file);

    assert.equal(mode % 0o1000, 0o600);
    assert.equal(await findKey(hosted, "acme"), "lm_live_acme");
    assert.equal(await findKey(hosted, undefined), "lm_live_globex");
    assert.equal(await findKey(own, undefined), "lm_live_own");
    assert.equal(
      await findKey(contextFor(project.cwd, { LOREMLLM_KEY: "lm_live_ci" }), "acme"),
      "lm_live_ci",
    );
    await assert.rejects(findKey(hosted, "initech"), /not logged in to initech/u);
  });
});
