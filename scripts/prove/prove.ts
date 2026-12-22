import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import type { Browser } from "playwright-core";

import { signIn } from "../app-session.ts";
import { appUrl } from "../env.ts";
import { FLOWS } from "./flows.ts";
import type { Flow, FlowName } from "./flows.ts";
import { launchChromium, openPage } from "./browser.ts";

const EVIDENCE_DIR = path.resolve(import.meta.dirname, "../../.evidence");

const BASE_URL = appUrl().replace(/\/$/u, "");

const USAGE = `pnpm prove --list          the feature map: every flow, its route and its files
pnpm prove <flow> [flow...]  drive those flows
pnpm prove --all            drive every flow

Evidence lands in .evidence/<flow>/: before.png, after.png, a11y.txt, result.json.
Needs the dev server (pnpm dev:web) and a seeded database (pnpm db:seed).`;

const isFlowName = (name: string): name is FlowName => Object.hasOwn(FLOWS, name);

const printMap = () => {
  const rows = Object.entries(FLOWS).map(([name, flow]) =>
    [
      `${name} — ${flow.summary}`,
      `  route: ${flow.route}`,
      ...flow.files.map((file) => `  file:  ${file}`),
    ].join("\n"),
  );

  process.stdout.write(`${rows.join("\n\n")}\n`);
};

const cookiesFor = (cookie: string) => {
  const { hostname } = new URL(BASE_URL);

  return cookie.split("; ").map((pair) => {
    const [name = "", ...rest] = pair.split("=");

    return { domain: hostname, name, path: "/", value: rest.join("=") };
  });
};

interface Result {
  readonly consoleErrors: readonly string[];
  readonly durationMs: number;
  readonly error: string | null;
  readonly flow: FlowName;
  readonly passed: boolean;
  readonly seen: readonly string[];
  readonly url: string | null;
}

const proveOne = async (browser: Browser, name: FlowName, flow: Flow, cookie: string) => {
  const dir = path.join(EVIDENCE_DIR, name);
  const consoleErrors: string[] = [];
  const startedAt = performance.now();

  await rm(dir, { force: true, recursive: true });
  await mkdir(dir, { recursive: true });

  const record = async (result: Result) => {
    await writeFile(path.join(dir, "result.json"), `${JSON.stringify(result, null, 2)}\n`);

    return result;
  };

  const opening = async () => {
    try {
      const page = await openPage(
        browser,
        `${BASE_URL}${flow.route}`,
        flow.signsInItself ? null : cookiesFor(cookie),
      );

      return { error: null, page };
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error), page: null };
    }
  };

  const { error: openError, page } = await opening();

  if (page === null) {
    return await record({
      consoleErrors,
      durationMs: Math.round(performance.now() - startedAt),
      error: `could not open ${flow.route}: ${openError}`,
      flow: name,
      passed: false,
      seen: [],
      url: null,
    });
  }

  page.on("console", (message) => {
    if (message.type() === "error") {
      consoleErrors.push(message.text());
    }
  });
  page.on("pageerror", (error) => consoleErrors.push(error.message));

  const settle = async () => {
    try {
      const seen = await flow.run({
        baseUrl: BASE_URL,
        page,
        stamp: Date.now().toString(36),
      });

      return { error: null, seen };
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error), seen: [] };
    }
  };

  await page.screenshot({ caret: "initial", path: path.join(dir, "before.png") });

  const outcome = await settle();

  await page.screenshot({ caret: "initial", fullPage: true, path: path.join(dir, "after.png") });
  await writeFile(path.join(dir, "a11y.txt"), await page.locator("body").ariaSnapshot());

  const result = await record({
    consoleErrors,
    durationMs: Math.round(performance.now() - startedAt),
    error: outcome.error,
    flow: name,
    passed: outcome.error === null,
    seen: outcome.seen,
    url: page.url(),
  });

  await page.context().close();

  return result;
};

const proveAll = async (
  browser: Browser,
  names: readonly FlowName[],
  cookie: string,
  done: readonly Result[] = [],
) => {
  const [name, ...rest] = names;

  if (name === undefined) {
    return done;
  }

  const result = await proveOne(browser, name, FLOWS[name], cookie);

  const mark = result.passed ? "✓" : "✗";

  process.stdout.write(`${mark} ${name} (${result.durationMs} ms) → .evidence/${name}/\n`);

  if (!result.passed) {
    process.stdout.write(`  ${String(result.error)}\n`);
  }

  if (result.consoleErrors.length > 0) {
    process.stdout.write(`  console errors: ${result.consoleErrors.length} (see result.json)\n`);
  }

  return await proveAll(browser, rest, cookie, [...done, result]);
};

const main = async () => {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { all: { type: "boolean" }, help: { type: "boolean" }, list: { type: "boolean" } },
  });

  if (values.list === true) {
    printMap();

    return 0;
  }

  const names = values.all === true ? Object.keys(FLOWS) : positionals;
  const unknown = names.filter((name) => !isFlowName(name));

  if (values.help === true || names.length === 0 || unknown.length > 0) {
    const problem = unknown.length > 0 ? `unknown flow: ${unknown.join(", ")}\n\n` : "";

    process.stderr.write(`${problem}${USAGE}\n`);

    return values.help === true ? 0 : 2;
  }

  const flows = names.filter(isFlowName);
  const cookie = flows.every((name) => FLOWS[name].signsInItself) ? "" : await signIn(BASE_URL);
  const browser = await launchChromium();

  try {
    const results = await proveAll(browser, flows, cookie);

    return results.every((result) => result.passed) ? 0 : 1;
  } finally {
    await browser.close();
  }
};

process.exitCode = await main();
