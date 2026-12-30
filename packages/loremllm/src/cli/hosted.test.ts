import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import { defineMock, text } from "../index.ts";
import { serializeMock } from "../mock-schema.ts";
import { choosePush } from "./hosted.ts";
import { writtenSlugs } from "./load.ts";

const mockOf = (slug: string) => defineMock(slug, { scenarios: [{ reply: text("Hi.") }] });

const mocks = [mockOf("support-bot"), mockOf("recorded")];

test("a bare push uploads the written mocks and skips the rest", () => {
  const { chosen, skipped } = choosePush(mocks, new Set(["support-bot"]), []);

  assert.deepEqual(
    chosen.map((mock) => mock.slug),
    ["support-bot"],
  );
  assert.deepEqual(skipped, ["recorded"]);
});

test("naming a mock uploads it, written or not", () => {
  const { chosen, skipped } = choosePush(mocks, new Set(["support-bot"]), ["recorded"]);

  assert.deepEqual(
    chosen.map((mock) => mock.slug),
    ["recorded"],
  );
  assert.deepEqual(skipped, []);
});

test("a mock counts as written in the config or as JSON", async (context) => {
  const cwd = await mkdtemp(path.join(tmpdir(), "loremllm-"));
  context.after(async () => {
    await rm(cwd, { recursive: true });
  });
  await mkdir(path.join(cwd, "loremllm/mocks"), { recursive: true });
  await writeFile(
    path.join(cwd, "loremllm/mocks/saved.json"),
    JSON.stringify(serializeMock(mockOf("saved"))),
  );

  const written = await writtenSlugs(cwd, { mocks: [mockOf("in-code")] });

  assert.deepEqual([...written].toSorted(), ["in-code", "saved"]);
});
