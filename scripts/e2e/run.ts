import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { chromium } from "playwright-core";
import type { Browser } from "playwright-core";

import { signIn } from "../app-session.ts";
import { appUrl, chromiumPath, databaseUrl } from "../env.ts";
import { FLOWS } from "./flows.ts";
import type { Flow, FlowName } from "./flows.ts";

const EVIDENCE_DIR = path.resolve(import.meta.dirname, "../../.evidence");

const BASE_URL = appUrl().replace(/\/$/u, "");

const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost"]);

const USAGE = `pnpm e2e --list            the feature map: every flow, its route and its files
pnpm e2e <flow> [flow...]  drive those flows in Chromium
pnpm e2e --all             drive every flow

Evidence lands in .evidence/<flow>/: before.png, after.png, a11y.txt, result.json.
Needs the dev server (pnpm dev:web) and a seeded database (pnpm db:seed).`;

const COLD_COMPILE_MS = 90_000;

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

const launch = async () => {
  try {
    return await chromium.launch({ executablePath: chromiumPath() });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);

    throw new Error(
      `could not launch Chromium (${reason}). ` +
        "Run `pnpm exec playwright-core install chromium-headless-shell`, " +
        "or point E2E_CHROMIUM at a Chromium you have.",
      { cause: error },
    );
  }
};

const cookiesFor = (cookie: string) => {
  const { hostname } = new URL(BASE_URL);

  return cookie.split("; ").map((pair) => {
    const [name = "", ...rest] = pair.split("=");

    return { domain: hostname, name, path: "/", value: rest.join("=") };
  });
};

const runOne = async (browser: Browser, name: FlowName, flow: Flow, cookie: string | null) => {
  const dir = path.join(EVIDENCE_DIR, name);
  const consoleErrors: string[] = [];
  const startedAt = performance.now();

  await rm(dir, { force: true, recursive: true });
  await mkdir(dir, { recursive: true });

  const context = await browser.newContext({ viewport: { height: 900, width: 1280 } });

  if (!flow.signsInItself && cookie !== null) {
    await context.addCookies(cookiesFor(cookie));
  }

  context.setDefaultNavigationTimeout(COLD_COMPILE_MS);

  const page = await context.newPage();

  page.on("console", (message) => {
    if (message.type() === "error") {
      consoleErrors.push(message.text());
    }
  });
  page.on("pageerror", (error) => consoleErrors.push(error.message));

  const settle = async () => {
    try {
      await page.goto(`${BASE_URL}${flow.route}`);
      await page.screenshot({ caret: "initial", path: path.join(dir, "before.png") });

      const seen = await flow.run({ baseUrl: BASE_URL, page, stamp: Date.now().toString(36) });

      return { error: null, seen };
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error), seen: [] };
    }
  };

  const capture = async () => {
    try {
      await page.screenshot({
        caret: "initial",
        fullPage: true,
        path: path.join(dir, "after.png"),
      });
      await writeFile(path.join(dir, "a11y.txt"), await page.locator("body").ariaSnapshot());

      return null;
    } catch (error) {
      return `could not capture the page: ${error instanceof Error ? error.message : String(error)}`;
    }
  };

  const outcome = await settle();
  const captureError = await capture();
  const error = outcome.error ?? captureError;

  const result = {
    consoleErrors,
    durationMs: Math.round(performance.now() - startedAt),
    error,
    flow: name,
    passed: error === null,
    seen: outcome.seen,
    url: page.url(),
  };

  await writeFile(path.join(dir, "result.json"), `${JSON.stringify(result, null, 2)}\n`);
  await context.close();

  return result;
};

type Result = Awaited<ReturnType<typeof runOne>>;

const runAll: (
  browser: Browser,
  names: readonly FlowName[],
  cookie: string | null,
  done?: readonly Result[],
) => Promise<readonly Result[]> = async (browser, names, cookie, done = []) => {
  const [name, ...rest] = names;

  if (name === undefined) {
    return done;
  }

  const result = await runOne(browser, name, FLOWS[name], cookie);
  const mark = result.passed ? "✓" : "✗";

  process.stdout.write(`${mark} ${name} (${result.durationMs} ms) → .evidence/${name}/\n`);

  if (!result.passed) {
    process.stdout.write(`  ${String(result.error)}\n`);
  }

  if (result.consoleErrors.length > 0) {
    process.stdout.write(`  console errors: ${result.consoleErrors.length} (see result.json)\n`);
  }

  return await runAll(browser, rest, cookie, [...done, result]);
};

const refusalOfTarget = () => {
  if (!LOCAL_HOSTS.has(new URL(BASE_URL).hostname)) {
    return `${BASE_URL} is not this machine: flows write to the app they drive, so e2e drives only a local one`;
  }

  if (databaseUrl()?.startsWith("file:") !== true) {
    return "TURSO_DATABASE_URL is not a local file: flows write to the database, so e2e uses only a local one";
  }

  return null;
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

  const requested = values.all === true ? Object.keys(FLOWS) : positionals;
  const names = requested.filter(isFlowName);
  const unknown = requested.filter((name) => !isFlowName(name));

  if (values.help === true || requested.length === 0 || unknown.length > 0) {
    const problem = unknown.length > 0 ? `unknown flow: ${unknown.join(", ")}\n\n` : "";

    process.stderr.write(`${problem}${USAGE}\n`);

    return values.help === true ? 0 : 2;
  }

  const refusal = refusalOfTarget();

  if (refusal !== null) {
    process.stderr.write(`${refusal}\n`);

    return 2;
  }

  const needsSession = names.some((name) => !FLOWS[name].signsInItself);
  const cookie = needsSession ? await signIn(BASE_URL) : null;
  const browser = await launch();

  try {
    const results = await runAll(browser, names, cookie);

    return results.every((result) => result.passed) ? 0 : 1;
  } finally {
    await browser.close();
  }
};

process.exitCode = await main();
