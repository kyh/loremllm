#!/usr/bin/env node
import { runCli } from "./commands.ts";

const stopping = new AbortController();

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    stopping.abort();
  });
}

process.exitCode = await runCli(process.argv.slice(2), {
  cwd: process.cwd(),
  signal: stopping.signal,
  write: (text) => {
    process.stdout.write(text);
  },
});
