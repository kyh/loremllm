import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";

import { recordMcp, startRecordingProxy } from "@loremllm/record";
import type { RecorderOptions } from "@loremllm/record";
import { z } from "zod";

import { serializeMock } from "../mock-schema.ts";
import type { CliContext } from "./context.ts";
import { processEnv, recordedEnv, upstreamsOf } from "./env.ts";
import { CliError, findConfig, loadRecordedMock, mocksDirOf, recordingsDirOf } from "./load.ts";

const USAGE = "Usage: loremllm record --mock <mock> [options] -- <command>";

const options = z.object({
  latency: z.enum(["fast", "none", "real"], "--latency must be none, fast or real.").optional(),
  mock: z
    .string(USAGE)
    .regex(/^[a-z0-9][a-z0-9-]*$/u, "--mock takes lowercase letters, numbers and hyphens."),
  mode: z.enum(["auto", "record", "replay"], "--mode must be auto, record or replay."),
  provider: z
    .array(z.enum(["anthropic", "mcp", "openai"], "--provider must be openai, anthropic or mcp."))
    .refine(
      (names) => names.length === 1 || !names.includes("mcp"),
      "--provider mcp can't be combined with another.",
    ),
});

const runCommand = async (
  command: string[],
  env: NodeJS.ProcessEnv,
  { cwd, signal }: CliContext,
) => {
  const [file = "", ...args] = command;
  const { promise, reject, resolve } = Promise.withResolvers<number>();

  const child = spawn(file, args, {
    cwd,
    env,
    shell: process.platform === "win32",
    stdio: "inherit",
  });

  const stop = () => {
    child.kill("SIGTERM");
  };

  signal.addEventListener("abort", stop, { once: true });

  child.once("error", (error) => {
    reject(new CliError(`${file} didn't start: ${error.message}`));
  });

  child.once("close", (code) => {
    resolve(code ?? 1);
  });

  try {
    return await promise;
  } finally {
    signal.removeEventListener("abort", stop);
  }
};

const serveMcp = async (
  recorder: RecorderOptions,
  [command = "", ...args]: string[],
  { signal }: CliContext,
) => {
  const stats = await recordMcp({ ...recorder, args, command, signal });

  return stats.missed.length === 0 ? 0 : 1;
};

/** Runs a command with its model calls going through the recorder. */
export const record = async (args: string[], context: CliContext) => {
  const { positionals: command, values } = parseArgs({
    allowPositionals: true,
    args,
    options: {
      config: { type: "string" },
      latency: { type: "string" },
      mock: { type: "string" },
      mode: { default: "auto", type: "string" },
      provider: { default: ["openai"], multiple: true, type: "string" },
      prune: { default: false, type: "boolean" },
    },
  });

  const { latency, mock, mode, provider } = options.parse(values);

  if (command.length === 0) {
    throw new CliError(USAGE);
  }

  const config = await findConfig(context.cwd, values.config);

  const recorder: RecorderOptions = {
    dir: recordingsDirOf(context.cwd, config),
    latency: latency ?? "real",
    match: { ignore: config.record?.ignore ?? [] },
    mock,
    mode,
    redact: config.record?.redact ?? [],
  };

  if (provider.includes("mcp")) {
    if (values.prune) {
      throw new CliError(
        "--prune doesn't work with --provider mcp. Record again with --mode record.",
      );
    }

    return await serveMcp(recorder, command, context);
  }

  const { env = processEnv, write } = context;
  await using proxy = await startRecordingProxy({ ...recorder, upstreams: upstreamsOf(env) });
  const { anthropic, openai } = proxy.baseUrls;

  const commandEnv = recordedEnv(env, {
    ...(provider.includes("anthropic") && { anthropic }),
    ...(provider.includes("openai") && { openai }),
  });

  const code = await runCommand(command, commandEnv, context);
  const { missed, recorded, replayed, unsaved } = proxy.stats;
  write(`\n${mock}: ${String(replayed)} replayed, ${String(recorded)} recorded\n`);

  for (const message of new Set(unsaved)) {
    write(`Not saved: ${message}\n`);
  }

  for (const message of new Set(missed)) {
    write(`${message}\n`);
  }

  const passed = code === 0 && missed.length === 0;

  if (values.prune) {
    write(
      passed
        ? `Pruned ${String(await proxy.prune())} unused\n`
        : "Kept every recording: a run that fails may not have reached them all.\n",
    );
  }

  return code === 0 && !passed ? 1 : code;
};

/** Writes a mock's recordings as scenarios to edit. */
export const promote = async (args: string[], { cwd, write }: CliContext) => {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    args,
    options: { config: { type: "string" }, force: { default: false, type: "boolean" } },
  });

  const [slug] = positionals;

  if (slug === undefined) {
    throw new CliError("Usage: loremllm promote <mock>");
  }

  const config = await findConfig(cwd, values.config);

  if (config.mocks.some((mock) => mock.slug === slug)) {
    throw new CliError(`${slug} is already in your config, which wins over a saved mock.`);
  }

  const mock = await loadRecordedMock(recordingsDirOf(cwd, config), slug);

  if (mock === undefined) {
    throw new CliError(`Nothing is recorded for ${slug}. Record it with \`loremllm record\`.`);
  }

  const directory = mocksDirOf(cwd, config);
  const file = path.join(directory, `${slug}.json`);

  if (existsSync(file) && !values.force) {
    throw new CliError(`${path.relative(cwd, file)} is already here. Overwrite it with --force.`);
  }

  await mkdir(directory, { recursive: true });
  await writeFile(file, `${JSON.stringify(serializeMock(mock), null, 2)}\n`);
  const tools = Object.keys(mock.mcp?.tools ?? {}).length;

  write(
    `Wrote ${path.relative(cwd, file)}, scenarios: ${String(mock.scenarios.length)}${tools === 0 ? "" : `, MCP tools: ${String(tools)}`}.\n`,
  );

  return 0;
};
