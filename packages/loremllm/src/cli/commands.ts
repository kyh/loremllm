import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { z } from "zod";

import type { RequestLog } from "../engine.ts";
import { createMockEngine } from "../engine.ts";
import { startMockServer } from "../node/server.ts";
import type { EvalRunOptions } from "../eval.ts";
import type { Mock } from "../types.ts";
import type { CliContext } from "./context.ts";
import { findEvals, formatReport, loadEval } from "./eval.ts";
import { keys, logs, pull, push } from "./hosted.ts";
import { CliError, DEFAULT_CONFIG, findMock, loadProject } from "./load.ts";
import { login } from "./login.ts";
import { promote, record } from "./record.ts";

const DEFAULT_PORT = 4010;

const STARTER = `import { defineConfig, defineMock, lorem, text, toolCall } from "loremllm";

export default defineConfig({
  mocks: [
    defineMock("support-bot", {
      model: "gpt-4.1",
      scenarios: [
        {
          name: "refund",
          when: { prompt: /refund/i },
          reply: toolCall("lookupOrder", { id: "A-1042" }),
        },
        {
          name: "refunded",
          when: { toolResult: "lookupOrder" },
          reply: text("Done. $48 is on its way back to your card."),
        },
        { name: "fallback", reply: lorem({ sentences: 2 }) },
      ],
    }),
  ],
});
`;

const init = async (args: string[], { cwd, write }: CliContext) => {
  parseArgs({ args });
  const file = path.join(cwd, DEFAULT_CONFIG);

  if (existsSync(file)) {
    throw new CliError(`${DEFAULT_CONFIG} is already here.`);
  }

  await writeFile(file, STARTER);
  write(`Wrote ${DEFAULT_CONFIG}. Run \`npx loremllm dev\` to serve it.\n`);

  return 0;
};

const describeRequest = (log: RequestLog, slug: string) => {
  const answeredBy =
    log.scenario === undefined
      ? "no match"
      : [log.scenario, log.result].filter((name) => name !== undefined).join("/");

  const last = log.request.toolResults.map((result) => `[${result.toolName} result]`).join(" ");
  const asked = last === "" ? JSON.stringify(log.request.lastUserMessage) : last;

  const what =
    log.mcp === undefined
      ? asked
      : `${log.mcp.method} ${log.mcp.name} ${JSON.stringify(log.mcp.arguments)}`;

  return `${String(log.status)}  ${slug}  ${answeredBy}  ${what}\n`;
};

const untilAborted = async (signal: AbortSignal) => {
  const { promise, resolve } = Promise.withResolvers<undefined>();

  if (signal.aborted) {
    return;
  }

  signal.addEventListener(
    "abort",
    () => {
      resolve(undefined);
    },
    { once: true },
  );
  await promise;
};

const watchDev = async (args: string[], { cwd, signal }: CliContext) => {
  const main = fileURLToPath(import.meta.resolve("./main.js"));

  const child = spawn(
    process.execPath,
    ["--watch", "--watch-preserve-output", main, "dev", "--no-watch", ...args],
    { cwd, stdio: "inherit" },
  );

  const { promise, resolve } = Promise.withResolvers<number>();

  child.once("exit", (code) => {
    resolve(code ?? 0);
  });
  signal.addEventListener("abort", () => {
    child.kill("SIGTERM");
  });

  return await promise;
};

const latency = z.enum(["fast", "none", "real"], "--latency must be none, fast or real.");

const port = z.coerce
  .number("--port must be a number.")
  .int()
  .min(0)
  .max(65_535, "--port must be at most 65535.");

const dev = async (args: string[], context: CliContext) => {
  const { values } = parseArgs({
    allowNegative: true,
    args,
    options: {
      config: { type: "string" },
      latency: { type: "string" },
      port: { type: "string" },
      strict: { default: false, type: "boolean" },
      watch: { default: true, type: "boolean" },
    },
  });

  const asked = {
    latency: latency.optional().parse(values.latency),
    port: port.optional().parse(values.port),
  };

  if (values.watch && !values.strict) {
    return await watchDev(args, context);
  }

  const { signal, write } = context;
  const { config, mocks } = await loadProject(context.cwd, values.config);
  const unmatched = Promise.withResolvers<"unmatched">();

  await using server = await startMockServer(mocks, {
    latency: asked.latency ?? config.server?.latency ?? "real",
    onRequest: (log, slug) => {
      write(describeRequest(log, slug));

      if (log.scenario === undefined && values.strict) {
        unmatched.resolve("unmatched");
      }
    },
    port: asked.port ?? config.server?.port ?? DEFAULT_PORT,
  });

  const width = Math.max(...mocks.map((mock) => mock.slug.length), "inspector".length);
  write("LoremLLM dev server\n");

  for (const mock of mocks) {
    write(`  ${mock.slug.padEnd(width)}  ${server.url}/m/${mock.slug}\n`);

    if (mock.mcp !== undefined) {
      write(`  ${"".padEnd(width)}  ${server.url}/m/${mock.slug}/mcp\n`);
    }
  }

  write(`  ${"inspector".padEnd(width)}  ${server.url}/_inspect\n`);
  const ended = await Promise.race([untilAborted(signal), unmatched.promise]);

  if (ended === "unmatched") {
    // WARNING: the caller still has the 404 to read, and it says which prompt was missed.
    await sleep(100);
    write("Stopped: a request matched no scenario, and --strict is on.\n");

    return 1;
  }

  return 0;
};

const promptArguments = (positionals: string[], command: string) => {
  const [slug, prompt] = positionals;

  if (slug === undefined || prompt === undefined) {
    throw new CliError(`Usage: loremllm ${command} <mock> "<prompt>"`);
  }

  return { prompt, slug };
};

const sendPrompt = async (mock: Mock, prompt: string, seed: string | undefined) => {
  const engine = createMockEngine(mock, { latency: "none" });
  const headers = new Headers({ "content-type": "application/json" });

  if (seed !== undefined) {
    headers.set("loremllm-seed", seed);
  }

  const response = await engine.fetch("http://localhost/v1/chat/completions", {
    body: JSON.stringify({
      messages: [{ content: prompt, role: "user" }],
      model: mock.model ?? "loremllm-1",
    }),
    headers,
    method: "POST",
  });

  await response.body?.cancel();
  const [log] = engine.requests;

  if (log === undefined) {
    throw new CliError(`${mock.slug} didn't take the request.`);
  }

  return log;
};

const test = async (args: string[], { cwd, write }: CliContext) => {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    args,
    options: { config: { type: "string" }, seed: { type: "string" } },
  });

  const { prompt, slug } = promptArguments(positionals, "test");
  const { mocks } = await loadProject(cwd, values.config);
  const log = await sendPrompt(findMock(mocks, slug), prompt, values.seed);

  for (const item of log.trace) {
    const similarity = item.similarity === undefined ? "" : `  ${item.similarity.toFixed(2)}`;
    write(`${item.passed ? "✓" : "✗"} ${item.scenario}${similarity}\n`);
  }

  if (log.scenario === undefined) {
    write(`\n${log.error ?? "Nothing matched."}\n`);

    return 1;
  }

  const result = log.result === undefined ? "" : `, result ${log.result}`;
  write(`\nAnswered by ${log.scenario}${result}\n`);

  for (const part of log.parts) {
    write(`${JSON.stringify(part)}\n`);
  }

  return 0;
};

const samples = z.coerce
  .number("--samples must be a number.")
  .int()
  .min(1, "--samples must be at least 1.")
  .max(100_000, "--samples must be at most 100,000.");

const route = async (args: string[], { cwd, write }: CliContext) => {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    args,
    options: {
      config: { type: "string" },
      samples: { default: "1000", type: "string" },
      seed: { default: "route", type: "string" },
    },
  });

  const { prompt, slug } = promptArguments(positionals, "route");
  const { mocks } = await loadProject(cwd, values.config);
  const mock = findMock(mocks, slug);
  const total = samples.parse(values.samples);
  const engine = createMockEngine(mock, { latency: "none", maxRequests: total });

  await Promise.all(
    Array.from({ length: total }, async (_item, index) => {
      const response = await engine.fetch("http://localhost/v1/chat/completions", {
        body: JSON.stringify({ messages: [{ content: prompt, role: "user" }], model: "m" }),
        headers: { "loremllm-seed": `${values.seed}:${index}` },
        method: "POST",
      });

      await response.body?.cancel();
    }),
  );

  const counts = new Map<string, number>();

  for (const log of engine.requests) {
    const landed =
      log.scenario === undefined
        ? "no match"
        : [log.scenario, log.result].filter((name) => name !== undefined).join("  ");

    counts.set(landed, (counts.get(landed) ?? 0) + 1);
  }

  const width = Math.max(...[...counts.keys()].map((name) => name.length));

  for (const [name, count] of [...counts].toSorted((left, right) => right[1] - left[1])) {
    write(`${name.padEnd(width)}  ${((count / total) * 100).toFixed(1).padStart(5)}%\n`);
  }

  return 0;
};

const evaluate = async (args: string[], { cwd, write }: CliContext) => {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    args,
    options: { samples: { type: "string" }, seed: { type: "string" } },
  });

  const options: EvalRunOptions = {};

  if (values.samples !== undefined) {
    options.samples = samples.parse(values.samples);
  }

  if (values.seed !== undefined) {
    options.seed = values.seed;
  }

  const files = await findEvals(cwd, positionals);
  let failed = 0;

  // WARNING: one at a time, since the agents under test can share state between files.
  const runNext: (place: number) => Promise<void> = async (place) => {
    const file = files[place];

    if (file === undefined) {
      return;
    }

    const loaded = await loadEval(file);
    const report = await loaded.run(options);
    write(`${place === 0 ? "" : "\n"}${formatReport(report, path.relative(cwd, file))}`);
    failed += report.passed ? 0 : 1;
    await runNext(place + 1);
  };

  await runNext(0);

  return failed === 0 ? 0 : 1;
};

const HELP = `Mock LLM responses.

  loremllm init                     Write a starter loremllm.config.ts
  loremllm dev                      Serve your mocks on this machine
    --port <n>                        Port to listen on (4010)
    --config <file>                   Config to load (loremllm.config.ts)
    --latency <none|fast|real>        Stream timing (real)
    --strict                          Exit with 1 when a request matches no scenario
    --no-watch                        Don't restart when a file changes
  loremllm test <mock> "<prompt>"   Show which scenario answers a prompt, and its reply
    --seed <seed>                     Draw with another seed
  loremllm route <mock> "<prompt>"  Send a prompt many times and show where it lands
    --samples <n>                     How many times (1000)
  loremllm record --mock <mock> -- <command>
                                    Run a command, save what its model answers, replay it later
    --provider <name>                 openai, anthropic or mcp (openai). Repeat it for both
    --mode <auto|record|replay>       Replay what's recorded, record the rest (auto)
    --latency <none|fast|real>        Replay timing (real)
    --prune                           Delete recordings the command didn't use
  loremllm promote <mock>           Write a mock's recordings as scenarios to edit
    --force                           Overwrite the mock that's there
  loremllm eval [file...]           Run evals and print their pass rates (every *.eval.ts)
    --samples <n>                     How many times to run each task (the eval's own)
    --seed <seed>                     Draw the same samples again

On loremllm.com:

  loremllm login                    Get a key for this machine, approved in your browser
    --no-browser                      Only print the link
  loremllm push [mock...]           Upload your mocks
    --force                           Replace a mock made or changed in the dashboard
  loremllm pull [mock...]           Save hosted mocks to loremllm/mocks
  loremllm logs <mock>              Print a mock's requests as they come in
    --limit <n>                       How many past ones to start with (20)
    --no-follow                       Stop after those
  loremllm keys create              Print a new project key
    --scope <scope>                   What it can do. Repeat for more
    --name <name>                     What to call it
`;

const COMMANDS = new Map([
  ["dev", dev],
  ["eval", evaluate],
  ["init", init],
  ["keys", keys],
  ["login", login],
  ["logs", logs],
  ["promote", promote],
  ["pull", pull],
  ["push", push],
  ["record", record],
  ["route", route],
  ["test", test],
]);

const asksForHelp = (args: string[]) => {
  const command = args.indexOf("--");

  return (command === -1 ? args : args.slice(0, command)).includes("--help");
};

/** Runs one command and resolves its exit code. */
export const runCli = async ([name, ...args]: string[], context: CliContext) => {
  if (name === undefined || name === "help" || name === "--help" || asksForHelp(args)) {
    context.write(HELP);

    return 0;
  }

  const command = COMMANDS.get(name);

  try {
    if (command === undefined) {
      throw new CliError(`There's no command "${name}". Run \`loremllm --help\` for the list.`);
    }

    return await command(args, context);
  } catch (error) {
    if (context.signal.aborted) {
      return 0;
    }

    if (error instanceof z.ZodError) {
      context.write(`${error.issues[0]?.message ?? "Invalid option."}\n`);
    } else if (error instanceof CliError || error instanceof TypeError) {
      context.write(`${error.message}\n`);
    } else {
      throw error;
    }

    return 1;
  }
};
