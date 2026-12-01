import { execSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { styleText } from "node:util";

const ROOT_DIR = path.resolve(import.meta.dirname, "..");
const DRY_RUN = process.argv.includes("--dry-run");
const ENV_PATH = path.join(ROOT_DIR, ".env");

const dim = (text: string) => styleText("dim", text);

const ok = (text: string) => {
  console.log(`  ${styleText("green", "✓")} ${text}`);
};

const exec = (command: string) => {
  if (DRY_RUN) {
    console.log(`  ${dim("[dry-run]")} ${command}`);

    return;
  }

  execSync(command, { cwd: ROOT_DIR, stdio: "inherit" });
};

const commandExists = (command: string) => {
  try {
    execSync(`command -v ${command}`, { stdio: "ignore" });

    return true;
  } catch {
    return false;
  }
};

const readEnvValue = (name: string) => {
  const line = fs
    .readFileSync(ENV_PATH, "utf-8")
    .split("\n")
    .find((row) => row.startsWith(`${name}=`));

  return line?.slice(name.length + 1).replaceAll(/^"|"$/gu, "") ?? "";
};

const createEnv = () => {
  if (fs.existsSync(ENV_PATH)) {
    ok(".env already exists, keeping it");

    return;
  }

  const env = fs
    .readFileSync(path.join(ROOT_DIR, ".env.example"), "utf-8")
    .replace(
      /^BETTER_AUTH_SECRET=.*$/mu,
      `BETTER_AUTH_SECRET="${randomBytes(32).toString("base64")}"`,
    );

  if (DRY_RUN) {
    console.log(
      `  ${dim("[dry-run]")} write .env from .env.example with a fresh BETTER_AUTH_SECRET`,
    );

    return;
  }

  fs.writeFileSync(ENV_PATH, env);
  ok(".env created from .env.example, with a fresh BETTER_AUTH_SECRET");
};

const checkDatabaseUrl = () => {
  if (!fs.existsSync(ENV_PATH)) {
    return;
  }

  const url = readEnvValue("TURSO_DATABASE_URL");

  if (url.startsWith("file:")) {
    ok("TURSO_DATABASE_URL is a local file: pnpm db:push creates it");

    return;
  }

  if (url.startsWith("http://127.0.0.1") || url.startsWith("http://localhost")) {
    throw new Error(
      "TURSO_DATABASE_URL in .env points at a local libSQL server, but local development uses " +
        "a file. Set it to the file URL in .env.example, then re-run pnpm bootstrap.",
    );
  }

  ok("TURSO_DATABASE_URL is not a local file: using it as is");
};

const checkAgentTooling = () => {
  if (commandExists("agent-browser")) {
    ok("agent-browser found");

    return;
  }

  console.log(
    `  ${dim("○ agent-browser not found (optional): npm i -g agent-browser && agent-browser install")}`,
  );
};

const main = () => {
  console.log("\n  Bootstrapping loremllm\n");

  createEnv();
  checkDatabaseUrl();
  exec("pnpm db:push");
  ok("schema pushed");
  exec("pnpm db:seed");
  ok("seeded dev@loremllm.local (sign in with a code: pnpm sign-in-code)");
  checkAgentTooling();

  console.log(`\n  ${styleText("green", "Ready.")} pnpm dev:web, then pnpm smoke\n`);
};

const run = () => {
  try {
    main();
  } catch (error) {
    console.error(
      `\n  ${styleText("red", "✗ Bootstrap failed:")} ${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exit(1);
  }
};

run();
