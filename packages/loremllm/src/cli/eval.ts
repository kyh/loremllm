import { existsSync } from "node:fs";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { z } from "zod";

import type { Eval, EvalReport } from "../eval.ts";
import { CliError } from "./load.ts";

const EVAL_FILE = /\.eval\.[cm]?[jt]s$/u;

const evalModule = z.object({
  default: z.custom<Eval>(
    (value) => z.object({ name: z.string(), run: z.instanceof(Function) }).safeParse(value).success,
  ),
});

const findIn: (directory: string) => Promise<string[]> = async (directory) => {
  const entries = await readdir(directory, { withFileTypes: true });

  const found = await Promise.all(
    entries.map(async (entry) => {
      const file = path.join(directory, entry.name);

      if (entry.isDirectory()) {
        return entry.name === "node_modules" || entry.name.startsWith(".")
          ? []
          : await findIn(file);
      }

      return EVAL_FILE.test(entry.name) ? [file] : [];
    }),
  );

  return found.flat();
};

/** The eval files to run: the ones named, or every `*.eval.ts` under `cwd`. */
export const findEvals = async (cwd: string, names: string[]) => {
  const found = names.length === 0 ? await findIn(cwd) : names;
  const files = found.map((name) => path.resolve(cwd, name)).toSorted();

  const missing = files.find((file) => !existsSync(file));

  if (missing !== undefined) {
    throw new CliError(`There's no eval at ${missing}.`);
  }

  if (files.length === 0) {
    throw new CliError("No evals found. Write one in a file that ends in .eval.ts.");
  }

  return files;
};

const LOADER_ERRORS = new Set([
  "ERR_MODULE_NOT_FOUND",
  "ERR_UNKNOWN_FILE_EXTENSION",
  "ERR_UNSUPPORTED_DIR_IMPORT",
  "ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX",
]);

const loaderError = z.object({
  code: z.string().refine((code) => LOADER_ERRORS.has(code)),
  message: z.string(),
});

const importEval = async (file: string) => {
  try {
    const loaded: unknown = await import(pathToFileURL(file).href);

    return loaded;
  } catch (error) {
    const known = loaderError.safeParse(error);

    if (known.success) {
      throw new CliError(
        `Node couldn't load ${file}. ${known.data.message}\nIf your code relies on a bundler's imports, install tsx and run with NODE_OPTIONS="--import tsx".`,
        { cause: error },
      );
    }

    throw error;
  }
};

export const loadEval = async (file: string) => {
  const parsed = evalModule.safeParse(await importEval(file));

  if (!parsed.success) {
    throw new CliError(`${file} must \`export default defineEval({ … })\` from @loremllm/test.`);
  }

  return parsed.data.default;
};

const percent = (share: number) => {
  const rounded = (share * 100).toFixed(1);

  return `${rounded === "100.0" && share < 1 ? "99.9" : rounded}%`;
};

const table = (rows: string[][]) => {
  const widths = (rows[0] ?? []).map((_cell, column) =>
    Math.max(...rows.map((row) => (row[column] ?? "").length)),
  );

  return rows
    .map((row) =>
      row
        .map((cell, column) =>
          column === 0 ? cell.padEnd(widths[column] ?? 0) : cell.padStart(widths[column] ?? 0),
        )
        .join("  ")
        .trimEnd(),
    )
    .join("\n");
};

const scorerTable = (report: EvalReport) => {
  const scorers = Object.entries(report.scorers);
  const hasPartMarks = scorers.some(([, { mean, passRate }]) => mean !== passRate);

  return table([
    ["scorer", "pass", "failed", ...(hasPartMarks ? ["mean"] : [])],
    ...scorers.map(([name, { failures, mean, passRate }]) => [
      name,
      percent(passRate),
      String(failures),
      ...(hasPartMarks ? [mean.toFixed(2)] : []),
    ]),
  ]);
};

/** A report as the command prints it. `file` is how to name the eval in the command that replays it. */
export const formatReport = (report: EvalReport, file: string) => {
  const sections = [
    `${report.name}  ${report.samples} ${report.samples === 1 ? "sample" : "samples"}  ${(report.durationMs / 1000).toFixed(1)}s  ${percent(report.passRate)} passed`,
    scorerTable(report),
  ];

  const results = Object.entries(report.byResult);

  if (results.length > 0) {
    sections.push(
      table([
        ["by result", "samples", "pass"],
        ...results.map(([name, { passRate, samples }]) => [
          name,
          String(samples),
          percent(passRate),
        ]),
      ]),
    );
  }

  const threw = report.failures.filter((failure) => failure.error !== undefined);
  const [first] = threw;

  if (first?.error !== undefined) {
    sections.push(
      `The task threw in ${threw.length} of ${report.samples}. The first: ${first.error}`,
    );
  }

  const [failure] = report.failures;

  if (failure !== undefined) {
    sections.push(`replay a failure: npx loremllm eval ${file} --seed ${failure.seed} --samples 1`);
  }

  if (!report.passed) {
    sections.push(`Failed: it needs ${percent(report.minPassRate)} to pass.`);
  }

  return `${sections.join("\n\n")}\n`;
};
