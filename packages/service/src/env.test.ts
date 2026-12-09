import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { z } from "zod";

import { ENV_KEYS, PLATFORM_ENV_KEYS, parseEnv } from "./env.ts";

const READ_BY_DB = ["TURSO_AUTH_TOKEN", "TURSO_DATABASE_URL"];

const turboSchema = z.object({
  globalEnv: z.array(z.string()),
  globalPassThroughEnv: z.array(z.string()),
});

const repoFile = (name: string) =>
  readFileSync(new URL(`../../../${name}`, import.meta.url), "utf-8");

const exampleKeys = (text: string) =>
  text.split("\n").flatMap((line) => {
    const key = /^(?:# )?(?<key>[A-Z][A-Z\d_]*)=/u.exec(line)?.groups?.key;

    return key === undefined ? [] : [key];
  });

const emulatorUrl = (value: string) =>
  parseEnv({ NEXT_PUBLIC_GITHUB_EMULATOR_URL: value }).NEXT_PUBLIC_GITHUB_EMULATOR_URL;

const authUrl = (value: string) => parseEnv({ BETTER_AUTH_URL: value }).BETTER_AUTH_URL;

describe("env", () => {
  test("a blank value reads as unset, so its feature stays off or its default applies", () => {
    const blank = parseEnv({
      AI_GATEWAY_API_KEY: "",
      BETTER_AUTH_SECRET: "",
      EMAIL_FROM: " ",
      RESEND_API_KEY: "  ",
      VERCEL_URL: "",
    });

    assert.equal(blank.AI_GATEWAY_API_KEY, undefined);
    assert.equal(blank.BETTER_AUTH_SECRET, undefined);
    assert.equal(blank.RESEND_API_KEY, undefined);
    assert.equal(blank.VERCEL_URL, undefined);
    assert.equal(blank.EMAIL_FROM, "LoremLLM <noreply@notifications.loremllm.com>");
    assert.deepEqual({ ...blank }, { ...blank, ...parseEnv({}) });
  });

  test("a set value is kept, trimmed", () => {
    const set = parseEnv({
      EMAIL_FROM: " LoremLLM <hello@loremllm.example> ",
      RESEND_API_KEY: "re_test",
    });

    assert.equal(set.EMAIL_FROM, "LoremLLM <hello@loremllm.example>");
    assert.equal(set.RESEND_API_KEY, "re_test");
  });

  test("NEXT_PUBLIC_GITHUB_EMULATOR_URL: a URL is its origin, anything else is refused", () => {
    assert.equal(emulatorUrl(""), undefined);
    assert.equal(emulatorUrl("http://localhost:4000/"), "http://localhost:4000");
    assert.throws(() => emulatorUrl("localhost:4000"));
  });

  test("BETTER_AUTH_URL: blank is unset, a URL is its origin, anything else is refused", () => {
    assert.equal(parseEnv({}).BETTER_AUTH_URL, undefined);
    assert.equal(authUrl("  "), undefined);
    assert.equal(authUrl("http://localhost:3300/"), "http://localhost:3300");
    assert.equal(authUrl(" https://App.example.com:443/api/auth "), "https://app.example.com");
    assert.throws(() => authUrl("ftp://app.example.com"));
    assert.throws(() => authUrl("app.example.com"));
  });

  test("PORT: digits only", () => {
    assert.equal(parseEnv({}).PORT, undefined);
    assert.equal(parseEnv({ PORT: " 3001 " }).PORT, "3001");
    assert.throws(() => parseEnv({ PORT: "http" }), /port number/u);
  });

  test("turbo.json's globalEnv and .env.example name every key the schema reads, and nothing else", () => {
    const { globalEnv } = turboSchema.parse(JSON.parse(repoFile("turbo.json")));
    const expected = [...ENV_KEYS, ...READ_BY_DB].toSorted();

    assert.deepEqual(globalEnv.toSorted(), expected);
    assert.deepEqual(exampleKeys(repoFile(".env.example")).toSorted(), expected);
  });

  test("turbo.json lets every platform key through to a task", () => {
    const turbo = turboSchema.parse(JSON.parse(repoFile("turbo.json")));
    const declared = new Set([...turbo.globalEnv, ...turbo.globalPassThroughEnv]);

    assert.deepEqual(
      PLATFORM_ENV_KEYS.filter((key) => !declared.has(key)),
      [],
    );
  });
});
