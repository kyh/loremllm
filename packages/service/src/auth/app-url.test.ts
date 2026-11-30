import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { parseEnv } from "../env.ts";
import { appUrlOf, vercelProductionUrlOf } from "./app-url.ts";

const VERCEL = {
  VERCEL_PROJECT_PRODUCTION_URL: "loremllm.example.com",
  VERCEL_URL: "loremllm-git-branch.vercel.app",
};

describe("appUrlOf", () => {
  test("is localhost on PORT, 3000 by default, off Vercel", () => {
    assert.equal(appUrlOf(parseEnv({})), "http://localhost:3000");
    assert.equal(appUrlOf(parseEnv({ PORT: "3300" })), "http://localhost:3300");
  });

  test("is the project's production URL on a production deployment", () => {
    assert.equal(
      appUrlOf(parseEnv({ ...VERCEL, VERCEL_ENV: "production" })),
      "https://loremllm.example.com",
    );
  });

  test("is the deployment's own URL on a preview", () => {
    assert.equal(
      appUrlOf(parseEnv({ ...VERCEL, VERCEL_ENV: "preview" })),
      "https://loremllm-git-branch.vercel.app",
    );
  });

  test("never builds a URL from a blank Vercel variable", () => {
    const blank = { VERCEL_PROJECT_PRODUCTION_URL: "", VERCEL_URL: "" };
    assert.equal(
      appUrlOf(parseEnv({ ...blank, VERCEL_ENV: "production" })),
      "http://localhost:3000",
    );
    assert.equal(appUrlOf(parseEnv({ ...blank, VERCEL_ENV: "preview" })), "http://localhost:3000");
  });

  test("BETTER_AUTH_URL wins everywhere", () => {
    const override = { BETTER_AUTH_URL: "https://auth.example.com/" };
    assert.equal(appUrlOf(parseEnv(override)), "https://auth.example.com");
    assert.equal(
      appUrlOf(parseEnv({ ...VERCEL, ...override, VERCEL_ENV: "production" })),
      "https://auth.example.com",
    );
  });
});

describe("vercelProductionUrlOf", () => {
  test("is known on any Vercel deployment and null elsewhere", () => {
    assert.equal(vercelProductionUrlOf(parseEnv(VERCEL)), "https://loremllm.example.com");
    assert.equal(vercelProductionUrlOf(parseEnv({})), null);
  });
});
