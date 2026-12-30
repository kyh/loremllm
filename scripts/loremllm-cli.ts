import { execFileSync } from "node:child_process";
import path from "node:path";

import { inheritedEnv } from "./env.ts";

/** The built `loremllm` command, as npm would install it. */
export const LOREMLLM_CLI = path.join(import.meta.dirname, "../packages/loremllm/dist/cli/main.js");

/** Runs `loremllm` in `cwd` to its end, and resolves what it printed. */
export const runLoremllm = (
  args: readonly string[],
  { cwd, env }: { cwd: string; env: Record<string, string> },
) =>
  execFileSync(process.execPath, [LOREMLLM_CLI, ...args], {
    cwd,
    encoding: "utf-8",
    env: { ...inheritedEnv(), ...env },
    timeout: 15_000,
  });
