import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { describe, it } from "node:test";

const require = createRequire(import.meta.url);

const FIXTURES = path.join(import.meta.dirname, "test-support");

const run = (runner: string, args: string[] = []) => {
  const [name = ""] = runner.split("/", 1);
  const home = path.dirname(require.resolve(`${name}/package.json`));

  const { status, stderr, stdout } = spawnSync(
    process.execPath,
    ["--experimental-vm-modules", path.join(home, path.relative(name, runner)), ...args],
    { cwd: FIXTURES, encoding: "utf-8" },
  );

  return status === 0 ? "passed" : `${stdout}${stderr}`;
};

const vitestRun = run("vitest/vitest.mjs", ["run"]);

const jestRun = run("jest/bin/jest.js");

describe("the matchers", () => {
  it("work in Vitest", () => {
    assert.equal(vitestRun, "passed");
  });

  it("work in Jest", () => {
    assert.equal(jestRun, "passed");
  });
});
