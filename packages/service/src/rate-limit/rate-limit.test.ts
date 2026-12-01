import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { db } from "@repo/db/drizzle-client";
import { rateLimit } from "@repo/db/drizzle-schema-auth";
import { createRouterClient } from "@orpc/server";

import { appRouter } from "../root-router.ts";
import { dbSuiteSkip, resetDatabaseBeforeEach } from "../test-support/db-suite.test-utils.ts";
import { consumeRateLimit, rateLimitKeyOf } from "./rate-limit.ts";

const RULE = { max: 3, windowSeconds: 60 };
const NOW = 1_800_000_000_000;

const consumeTimes = async (key: string, times: number, now = NOW) =>
  await Promise.all(
    Array.from({ length: times }, async () => await consumeRateLimit(db, key, RULE, now)),
  );

describe("rateLimitKeyOf", () => {
  test("keys each client per operation, and every untrusted client into one shared bucket", () => {
    assert.equal(
      rateLimitKeyOf("interaction.query", "198.51.100.7"),
      "interaction.query:198.51.100.7",
    );
    assert.equal(rateLimitKeyOf("interaction.query", undefined), "interaction.query:no-trusted-ip");
  });
});

describe("consumeRateLimit", { skip: dbSuiteSkip }, () => {
  resetDatabaseBeforeEach();

  test("allows `max` requests in a window, however many arrive at once, and refuses the rest", async () => {
    const decisions = await consumeTimes("a", 5);

    assert.equal(decisions.filter((decision) => decision.allowed).length, RULE.max);
    assert.deepEqual(
      decisions.filter((decision) => !decision.allowed),
      [
        { allowed: false, retryAfterSeconds: 60 },
        { allowed: false, retryAfterSeconds: 60 },
      ],
    );
  });

  test("tells a refused client when its window ends", async () => {
    await consumeTimes("a", RULE.max);

    assert.deepEqual(await consumeRateLimit(db, "a", RULE, NOW + 45_000), {
      allowed: false,
      retryAfterSeconds: 15,
    });
  });

  test("starts a new window once the last allowed request is a window old", async () => {
    await consumeTimes("a", RULE.max + 2);

    assert.deepEqual(await consumeRateLimit(db, "a", RULE, NOW + 60_000), { allowed: true });
    assert.deepEqual(
      await db
        .select({ count: rateLimit.count, key: rateLimit.key, lastRequest: rateLimit.lastRequest })
        .from(rateLimit),
      [{ count: 1, key: "a", lastRequest: NOW + 60_000 }],
    );
  });

  test("counts each key on its own", async () => {
    await consumeTimes("a", RULE.max);

    assert.deepEqual(await consumeRateLimit(db, "b", RULE), { allowed: true });
  });
});

describe("interaction.query rate limit", { skip: dbSuiteSkip }, () => {
  resetDatabaseBeforeEach();

  test("refuses a client over its cap with TOO_MANY_REQUESTS, before any lookup", async () => {
    const client = createRouterClient(appRouter, {
      context: { clientIp: "198.51.100.7", db, session: null },
    });

    const query = async () => await client.interaction.query({ publicId: "missing", query: "hi" });

    const outcomes = await Promise.allSettled(Array.from({ length: 21 }, query));

    const codes = outcomes.map((outcome) =>
      outcome.status === "rejected" && outcome.reason instanceof Error && "code" in outcome.reason
        ? outcome.reason.code
        : outcome.status,
    );

    assert.equal(codes.filter((code) => code === "NOT_FOUND").length, 20);
    assert.deepEqual(
      codes.filter((code) => code !== "NOT_FOUND"),
      ["TOO_MANY_REQUESTS"],
    );
  });
});
